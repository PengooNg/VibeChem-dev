# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/events.py
"""Live events (DATA_MODEL.md §3): the hub that numbers them and the ``/events`` WebSocket.

:class:`EventHub` gives every event the next ``seq`` of this engine session and hands the
envelope to each connected client's queue. Run threads publish; each WebSocket reads its
queue on the server's event loop. Delivery is at-most-once: a client whose queue is full
loses events (it sees the ``seq`` gap and resyncs with ``GET …/runs/{run_id}``).
"""

from __future__ import annotations

import asyncio
import contextlib
import threading
from datetime import UTC, datetime
from typing import Any

__all__ = ["QUEUE_SIZE", "EventHub"]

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
