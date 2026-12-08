# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_events.py
"""The ``/events`` WebSocket (DATA_MODEL.md §3, T4.02b): auth within 2 s, ``ping``, and the
recorded event sequence of one run."""

from __future__ import annotations

import json
import socket
import threading
import time
from typing import Any

import pytest
import uvicorn
from fastapi.testclient import TestClient
from pydantic import TypeAdapter
from starlette.websockets import WebSocketDisconnect
from wsproto import ConnectionType, WSConnection
from wsproto.events import AcceptConnection, CloseConnection, Request, TextMessage

import vibechem_engine.api.events as events_module
from vibechem_core.reference_datasets import find_testdata_dir
from vibechem_engine.api.app import create_app
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.models import EngineEvent

from .test_datasets import Project
from .test_runs import executor, finished, pipeline, project, started  # noqa: F401  # pyright: ignore[reportUnusedImport]  (fixtures)

URL = "/api/v1/events"
EVENT: TypeAdapter[Any] = TypeAdapter(EngineEvent)

# One k-fold CV run on one core (jobs one at a time, so the order is fixed), recorded:
# (type, node_id, state). Progress events are throttled by time and checked apart.
RECORDED: list[tuple[str, str | None, str | None]] = [
    ("run.started", None, None),
    ("node.state", "nd_src", "done"),
    ("node.state", "nd_snv", "queued"),
    ("node.state", "nd_kfold", "queued"),
    ("node.state", "nd_pls", "queued"),
    ("node.state", "nd_cv", "queued"),
    ("node.state", "nd_snv", "running"),
    ("node.state", "nd_snv", "done"),
    ("node.state", "nd_kfold", "running"),
    ("node.state", "nd_kfold", "done"),
    ("node.state", "nd_pls", "running"),
    ("node.state", "nd_pls", "done"),
    ("node.state", "nd_pls", "running"),  # its 4 fold fits, one job per fold
    ("node.state", "nd_pls", "done"),
    ("node.state", "nd_cv", "running"),
    ("node.state", "nd_cv", "done"),
    ("run.finished", None, None),
]


def test_no_auth_message_in_time_closes_with_4401(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(events_module, "AUTH_TIMEOUT_S", 0.05)
    with client.websocket_connect(URL) as ws, pytest.raises(WebSocketDisconnect) as closed:
        ws.receive_json()
    assert closed.value.code == 4401


@pytest.mark.parametrize("first", [{"type": "auth", "token": "wrong"}, {"type": "ping"}, [1]])
def test_a_wrong_first_message_closes_with_4401(client: TestClient, first: object) -> None:
    with client.websocket_connect(URL) as ws:
        ws.send_json(first)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4401


def test_ping_gets_pong_and_other_messages_end_the_connection(
    client: TestClient, token: str
) -> None:
    with client.websocket_connect(URL) as ws:
        ws.send_json({"type": "auth", "token": token})
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong"}
        ws.send_json({"type": "run"})  # commands go through REST
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1003


def test_the_event_sequence_of_one_run_matches_the_recording(
    project: Project,  # noqa: F811
    pipeline: dict[str, Any],  # noqa: F811
    token: str,
) -> None:
    with project.client.websocket_connect(URL) as ws:
        ws.send_json({"type": "auth", "token": token})
        ws.send_json({"type": "ping"})  # once answered, the client is subscribed
        assert ws.receive_json() == {"type": "pong"}
        run_id = started(project, pipeline, cores=1)
        received: list[dict[str, Any]] = []
        while not received or received[-1]["type"] != "run.finished":
            received.append(ws.receive_json())
    snap = finished(project, run_id)
    seqs = [e["seq"] for e in received]
    assert seqs == list(range(seqs[0], seqs[0] + len(seqs)))  # +1 per event, no gap
    assert snap["last_seq"] == seqs[-1]
    for e in received:
        assert set(e) == {"seq", "ts", "type", "project_id", "run_id", "data"}
        assert (e["project_id"], e["run_id"]) == (project.id, run_id)
        EVENT.validate_python(e, strict=True)  # the envelope as sent (T4.03a)
    progress = [e["data"] for e in received if e["type"] == "run.progress"]
    assert (
        progress[-1]["done_tasks"] == progress[-1]["total_tasks"] == snap["progress"]["total_tasks"]
    )
    assert {e["type"] for e in received} <= {"run.started", "node.state", "node.progress", "run.progress", "run.finished"}  # fmt: skip
    recorded = [
        (e["type"], e["data"].get("node_id"), e["data"].get("state"))
        for e in received
        if e["type"] not in ("run.progress", "node.progress")
    ]
    assert recorded == RECORDED
    assert received[0]["data"] == {"pipeline_id": pipeline["pipeline_id"], "revision": pipeline["revision"],
                                   "planned_tasks": 5, "cached_tasks": None}  # fmt: skip
    end = received[-1]["data"]
    assert end["status"] == "succeeded"
    assert end["failed_nodes"] == []
    assert end["cached_tasks"] == 0
    assert end["duration_s"] >= 0


def test_the_hub_numbers_events_without_clients() -> None:
    hub = EventHub()
    event = {"level": "info", "message": "m"}  # a real shape: the conftest checks every event
    assert [hub.publish("log", event) for _ in range(3)] == [1, 2, 3]


def test_live_uvicorn_upgrades_events_websocket_with_wsproto(token: str) -> None:
    """Real uvicorn (not TestClient) must upgrade /events via wsproto rather than 401 (BUG #128)."""
    app = create_app(token, testdata_dir=find_testdata_dir(), dev=False)
    listen_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listen_sock.bind(("127.0.0.1", 0))
    listen_sock.listen(5)
    port = int(listen_sock.getsockname()[1])

    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False, ws="wsproto")
    )
    thread = threading.Thread(target=server.run, kwargs={"sockets": [listen_sock]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 5.0
        while not server.started:
            assert time.monotonic() < deadline, "uvicorn server did not start within 5 s"
            time.sleep(0.02)

        with socket.create_connection(("127.0.0.1", port), timeout=5.0) as client_sock:
            ws = WSConnection(ConnectionType.CLIENT)
            client_sock.sendall(ws.send(Request(host=f"127.0.0.1:{port}", target=URL)))

            accepted = False
            while not accepted:
                chunk = client_sock.recv(4096)
                assert chunk, "connection closed before WebSocket AcceptConnection"
                ws.receive_data(chunk)
                for ev in ws.events():
                    if isinstance(ev, AcceptConnection):
                        accepted = True

            client_sock.sendall(
                ws.send(TextMessage(data=json.dumps({"type": "auth", "token": token})))
            )
            client_sock.sendall(ws.send(TextMessage(data=json.dumps({"type": "ping"}))))

            received: list[dict[str, Any]] = []
            while not received:
                chunk = client_sock.recv(4096)
                assert chunk, "connection closed before pong"
                ws.receive_data(chunk)
                for ev in ws.events():
                    if isinstance(ev, TextMessage):
                        received.append(json.loads(ev.data))
            assert received == [{"type": "pong"}]
            client_sock.sendall(ws.send(CloseConnection(code=1000)))
    finally:
        server.should_exit = True
        thread.join(timeout=5.0)
        listen_sock.close()
