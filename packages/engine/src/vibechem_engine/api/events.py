# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/events.py
"""Live events (DATA_MODEL.md §3): the hub that numbers them and the ``/events`` WebSocket.

:class:`EventHub` gives every event the next ``seq`` of this engine session and hands the
envelope to each connected client's queue. Run threads publish; each WebSocket reads its
queue on the server's event loop. Delivery is at-most-once: a client whose queue is full
loses events (it sees the ``seq`` gap and resyncs with ``GET …/runs/{run_id}``).

``/events`` (:func:`make_events_router`): the first client message must be
``{"type": "auth", "token": …}`` within :data:`AUTH_TIMEOUT_S`, else the server closes with
``4401``; then the client gets every event published from then on, and ``ping`` →
``pong``. Any other client message, or one that is not JSON, ends the connection (``1003``).
"""

from __future__ import annotations

import asyncio
import contextlib
import secrets
import threading
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

__all__ = ["AUTH_TIMEOUT_S", "QUEUE_SIZE", "EventHub", "make_events_router"]

AUTH_TIMEOUT_S = 2.0
"""Time a client has to send its ``auth`` message (DATA_MODEL.md §3)."""
_UNAUTHORIZED = 4401
_UNSUPPORTED = 1003

QUEUE_SIZE = 10_000
"""Events held per client before new ones are dropped."""

type _Client = tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]


def _put(queue: asyncio.Queue[dict[str, Any]], envelope: dict[str, Any]) -> None:
    with contextlib.suppress(asyncio.QueueFull):  # at-most-once: the client sees the seq gap
        queue.put_nowait(envelope)


class EventHub:
    """Numbers events and fans them out to the connected clients."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._seq = 0
        self._clients: list[_Client] = []

    def publish(
        self,
        kind: str,
        data: dict[str, Any],
        *,
        project_id: str | None = None,
        run_id: str | None = None,
    ) -> int:
        """Send one event to every client; returns its ``seq``. Thread-safe."""
        stamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self._lock:  # seq order = queue order
            self._seq += 1
            envelope = {"seq": self._seq, "ts": stamp, "type": kind, "project_id": project_id,
                        "run_id": run_id, "data": data}  # fmt: skip
            for client in list(self._clients):
                loop, queue = client
                try:
                    loop.call_soon_threadsafe(_put, queue, envelope)
                except RuntimeError:  # the client's loop is closed
                    self._clients.remove(client)
            return self._seq

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        """A queue of the events published from now on (call on the client's event loop)."""
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(QUEUE_SIZE)
        with self._lock:
            self._clients.append((asyncio.get_running_loop(), queue))
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        with self._lock:
            self._clients = [c for c in self._clients if c[1] is not queue]


async def _authenticated(ws: WebSocket, token: str) -> bool:
    try:
        first: object = await asyncio.wait_for(ws.receive_json(), AUTH_TIMEOUT_S)
    except (TimeoutError, ValueError, KeyError):  # no message in time, not JSON, a bytes frame
        return False
    if not isinstance(first, dict):
        return False
    message: dict[str, object] = first  # pyright: ignore[reportUnknownVariableType]
    given = message.get("token")
    return (
        message.get("type") == "auth"
        and isinstance(given, str)
        and secrets.compare_digest(given.encode(), token.encode())
    )


async def _pings(ws: WebSocket) -> None:
    """Answer ``ping`` until the client goes or sends anything else."""
    while True:
        try:
            message: object = await ws.receive_json()
        except (ValueError, KeyError):  # not JSON, or a bytes frame
            message = None
        if message != {"type": "ping"}:
            await ws.close(_UNSUPPORTED)
            return
        await ws.send_json({"type": "pong"})


def make_events_router(hub: EventHub, token: str) -> APIRouter:
    """Router for the ``/events`` WebSocket (DATA_MODEL.md §3) of ``hub``."""
    router = APIRouter()

    @router.websocket("/events")
    async def events(ws: WebSocket) -> None:  # pyright: ignore[reportUnusedFunction]
        await ws.accept()
        try:
            if not await _authenticated(ws, token):
                await ws.close(_UNAUTHORIZED)
                return
        except WebSocketDisconnect:
            return
        queue = hub.subscribe()
        reader = asyncio.create_task(_pings(ws))
        getter: asyncio.Task[dict[str, Any]] | None = None
        try:
            while True:
                getter = asyncio.create_task(queue.get())
                await asyncio.wait({getter, reader}, return_when=asyncio.FIRST_COMPLETED)
                if reader.done():  # the client left or broke the protocol
                    getter.cancel()
                    return
                await ws.send_json(getter.result())
        except WebSocketDisconnect:
            return
        finally:
            hub.unsubscribe(queue)
            if getter is not None:
                getter.cancel()
            reader.cancel()
            with contextlib.suppress(
                asyncio.CancelledError, WebSocketDisconnect, ValueError, KeyError
            ):
                await reader  # retrieve its exception (a disconnect) so it is not logged

    return router
