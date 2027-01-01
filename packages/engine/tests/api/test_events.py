# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_events.py
"""The ``/events`` WebSocket (DATA_MODEL.md §3, T4.02b): auth within 2 s, ``ping``, and the
recorded event sequence of one run."""

from __future__ import annotations

import asyncio
import importlib
import json
import socket
import threading
import time
from collections.abc import Callable, Coroutine
from typing import Any

import pytest
import uvicorn
from fastapi.testclient import TestClient
from pydantic import TypeAdapter
from starlette.websockets import WebSocketDisconnect
from wsproto import ConnectionType, WSConnection
from wsproto.events import AcceptConnection, CloseConnection, Request, TextMessage

import vibechem_engine.api.events as events_module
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


@pytest.mark.parametrize(
    "first",
    [
        {"type": "auth", "token": "wrong"},
        {"type": "auth", "token": "\ud800"},
        {"type": "ping"},
        [1],
    ],
)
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
    for e in received:
        assert set(e) == {"seq", "ts", "type", "project_id", "run_id", "data"}
        EVENT.validate_python(e, strict=True)  # the envelope as sent (T4.03a)
    run_events = [e for e in received if e["type"] != "system.usage"]
    assert snap["last_seq"] == run_events[-1]["seq"]
    for e in run_events:
        assert (e["project_id"], e["run_id"]) == (project.id, run_id)
    progress = [e["data"] for e in run_events if e["type"] == "run.progress"]
    assert (
        progress[-1]["done_tasks"] == progress[-1]["total_tasks"] == snap["progress"]["total_tasks"]
    )
    assert {e["type"] for e in run_events} <= {"run.started", "node.state", "node.progress", "run.progress", "run.finished"}  # fmt: skip
    recorded = [
        (e["type"], e["data"].get("node_id"), e["data"].get("state"))
        for e in run_events
        if e["type"] not in ("run.progress", "node.progress")
    ]
    assert recorded == RECORDED
    assert run_events[0]["data"] == {"pipeline_id": pipeline["pipeline_id"], "revision": pipeline["revision"],
                                     "planned_tasks": 5, "cached_tasks": None}  # fmt: skip
    end = run_events[-1]["data"]
    assert end["status"] == "succeeded"
    assert end["failed_nodes"] == []
    assert end["cached_tasks"] == 0
    assert end["duration_s"] >= 0


def test_the_hub_numbers_events_without_clients() -> None:
    hub = EventHub()
    event = {"level": "info", "message": "m"}  # a real shape: the conftest checks every event
    assert [hub.publish("log", event) for _ in range(3)] == [1, 2, 3]


def test_system_usage_event_emitted_over_websocket(
    client: TestClient, token: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Connected clients receive ``system.usage`` events matching DATA_MODEL.md §8.6."""
    monkeypatch.setattr(events_module, "USAGE_INTERVAL_S", 0.02)
    with client.websocket_connect(URL) as ws:
        ws.send_json({"type": "auth", "token": token})
        msg = ws.receive_json()
    EVENT.validate_python(msg, strict=True)
    assert msg["type"] == "system.usage"
    assert msg["project_id"] is None
    assert msg["run_id"] is None
    data = msg["data"]
    assert 0.0 <= data["cpu_percent"] <= 100.0
    assert data["cores_total"] >= 1
    assert 0 <= data["cores_used"] <= data["cores_total"]
    assert data["ram_total_bytes"] >= 1
    assert 0 <= data["ram_used_bytes"] <= data["ram_total_bytes"]
    assert isinstance(data["gpus"], list)


def test_usage_is_sampled_less_often_while_the_engine_is_idle(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Every interval while a run, import or export works, else every third; a new client gets
    its first numbers after one interval."""
    working = threading.Event()
    ticks: list[bool] = []  # per interval: whether it was sampled

    async def sleep(_: float) -> None:
        ticks.append(False)
        if len(ticks) == 8:
            working.set()
        if len(ticks) == 12:
            raise asyncio.CancelledError

    def sample() -> dict[str, Any]:
        ticks[-1] = True
        return sample_now

    sample_now = events_module.sample_system_usage()
    monkeypatch.setattr(events_module, "sample_system_usage", sample)
    monkeypatch.setattr(events_module, "_busy", working.is_set)
    monkeypatch.setattr(asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(events_module._usage_loop(EventHub()))  # pyright: ignore[reportPrivateUsage]
    assert ticks == [True, False, False, True, False, False, True, True, True, True, True, False]


@pytest.mark.parametrize("name", ["vibechem-run_1", "vibechem-imp_1", "vibechem-export-exp_1"])
def test_a_worker_thread_makes_the_engine_busy(name: str) -> None:
    done = threading.Event()
    thread = threading.Thread(target=done.wait, name=name, daemon=True)
    assert not events_module._busy()  # pyright: ignore[reportPrivateUsage]
    thread.start()
    assert events_module._busy()  # pyright: ignore[reportPrivateUsage]
    done.set()
    thread.join(5)
    assert not events_module._busy()  # pyright: ignore[reportPrivateUsage]


def test_sample_system_usage_no_gpu(monkeypatch: pytest.MonkeyPatch) -> None:
    """When ``nvidia-ml-py`` is absent, ``gpus`` is empty without error."""
    monkeypatch.setattr(events_module, "_nvml_state", None)

    def _missing(name: str) -> Any:
        raise ModuleNotFoundError(name)

    monkeypatch.setattr(importlib, "import_module", _missing)
    sample = events_module.sample_system_usage()
    assert sample["gpus"] == []
    # Second call uses cached unavailable state without re-importing.
    assert events_module.sample_system_usage()["gpus"] == []


def test_sample_system_usage_with_mock_nvidia_gpu(monkeypatch: pytest.MonkeyPatch) -> None:
    """Mocked ``pynvml`` populates ``gpus[]`` with name, utilisation and memory."""

    class _FakeUtil:
        gpu = 41

    class _FakeMem:
        used = 3_435_973_836
        total = 12_884_901_888

    class _FakeNvml:
        def nvmlInit(self) -> None:
            pass

        def nvmlDeviceGetCount(self) -> int:
            return 1

        def nvmlDeviceGetHandleByIndex(self, idx: int) -> int:
            assert idx == 0
            return 42

        def nvmlDeviceGetName(self, handle: int) -> bytes:
            assert handle == 42
            return b"RTX 4070"

        def nvmlDeviceGetUtilizationRates(self, handle: int) -> _FakeUtil:
            assert handle == 42
            return _FakeUtil()

        def nvmlDeviceGetMemoryInfo(self, handle: int) -> _FakeMem:
            assert handle == 42
            return _FakeMem()

    def _load_fake(_name: str) -> Any:
        return _FakeNvml()

    monkeypatch.setattr(events_module, "_nvml_state", None)
    monkeypatch.setattr(importlib, "import_module", _load_fake)
    sample = events_module.sample_system_usage()
    assert sample["gpus"] == [
        {
            "name": "RTX 4070",
            "util_percent": 41.0,
            "mem_used_bytes": 3_435_973_836,
            "mem_total_bytes": 12_884_901_888,
        }
    ]


def test_sample_system_usage_handles_nvml_runtime_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """A transient NVML failure returns ``gpus: []`` instead of crashing the sampler."""

    class _BrokenNvml:
        def nvmlDeviceGetCount(self) -> int:
            raise RuntimeError("NVML driver reset")

    monkeypatch.setattr(events_module, "_nvml_state", _BrokenNvml())
    sample = events_module.sample_system_usage()
    assert sample["gpus"] == []


def test_live_uvicorn_upgrades_events_websocket_with_wsproto(token: str) -> None:
    """Real uvicorn (not TestClient) must upgrade /events via wsproto rather than 401 (BUG #128)."""
    app = create_app(token, dev=False)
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


class _FakeSocket:
    """A connected, authenticated client that leaves when ``leave`` is set."""

    def __init__(self) -> None:
        self.leave = asyncio.Event()
        self.sent: list[dict[str, Any]] = []
        self._authed = False

    async def accept(self) -> None:
        pass

    async def receive_json(self) -> object:
        if not self._authed:
            self._authed = True
            return {"type": "auth", "token": "t"}
        await self.leave.wait()
        raise WebSocketDisconnect(1000)

    async def send_json(self, data: dict[str, Any]) -> None:
        self.sent.append(data)

    async def close(self, code: int = 1000) -> None:
        pass


def test_a_client_connecting_while_the_sampler_stops_still_gets_usage(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # R103 (f): B used to see the stopping sampler as alive; A then set it to None
    async def slow_stop_loop(hub: EventHub) -> None:
        try:
            while True:
                hub.publish("system.usage", events_module.sample_system_usage())
                await asyncio.sleep(0.01)
        except asyncio.CancelledError:
            await asyncio.sleep(0.05)  # widen the window in which B connects
            raise

    monkeypatch.setattr(events_module, "_usage_loop", slow_stop_loop)
    route: Any = events_module.make_events_router(EventHub(), "t").routes[0]
    endpoint: Callable[[_FakeSocket], Coroutine[Any, Any, None]] = route.endpoint

    async def scenario() -> list[dict[str, Any]]:
        a, b = _FakeSocket(), _FakeSocket()
        task_a = asyncio.create_task(endpoint(a))
        await asyncio.sleep(0.03)
        a.leave.set()
        await asyncio.sleep(0.01)  # A is now awaiting the cancelled sampler
        task_b = asyncio.create_task(endpoint(b))
        await task_a
        b.sent.clear()
        await asyncio.sleep(0.1)
        b.leave.set()
        await task_b  # used to raise AttributeError on None.cancel()
        return b.sent

    assert any(e["type"] == "system.usage" for e in asyncio.run(scenario()))


def test_full_queue_keeps_the_last_event_and_leaves_a_seq_gap(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """R83 (a): an overflowing client queue drops the oldest event, never the last one."""
    monkeypatch.setattr(events_module, "QUEUE_SIZE", 3)
    hub = EventHub()

    async def scenario() -> list[dict[str, Any]]:
        queue = hub.subscribe()
        try:
            for i in range(4):
                hub.publish("log", {"level": "info", "message": f"m{i}"})
            hub.publish(
                "run.finished",
                {"status": "succeeded", "duration_s": 0.1, "failed_nodes": [], "cached_tasks": 0},
            )
            await asyncio.sleep(0)  # let call_soon_threadsafe callbacks run
            kept: list[dict[str, Any]] = []
            while not queue.empty():
                kept.append(queue.get_nowait())
            return kept
        finally:
            hub.unsubscribe(queue)

    with caplog.at_level("WARNING", logger=events_module.__name__):
        kept = asyncio.run(scenario())
    assert [e["seq"] for e in kept] == [3, 4, 5]
    assert kept[-1]["type"] == "run.finished"
    assert any("queue full" in rec.message for rec in caplog.records)
