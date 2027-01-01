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
import importlib
import logging
import secrets
import threading
from datetime import UTC, datetime
from typing import Any

import psutil
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

__all__ = [
    "AUTH_TIMEOUT_S",
    "IDLE_INTERVALS",
    "QUEUE_SIZE",
    "USAGE_INTERVAL_S",
    "EventHub",
    "make_events_router",
    "sample_system_usage",
]

logger = logging.getLogger(__name__)

AUTH_TIMEOUT_S = 2.0
"""Time a client has to send its ``auth`` message (DATA_MODEL.md §3)."""
USAGE_INTERVAL_S = 1.0
"""Interval between ``system.usage`` events while a client is connected and a run, import or
export works (DATA_MODEL.md §8.6)."""
IDLE_INTERVALS = 3
"""While nothing works, only every this many intervals is sampled."""
_UNAUTHORIZED = 4401
_UNSUPPORTED = 1003

QUEUE_SIZE = 10_000
"""Events held per client before new ones are dropped."""

type _Client = tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]

# Optional NVIDIA GPU sampler state: None = untested, False = unavailable, module = initialised.
_nvml_state: Any = None


def _get_nvml() -> Any | None:
    """Import and initialise ``pynvml`` (from ``nvidia-ml-py``) once; ``None`` if unavailable."""
    global _nvml_state  # noqa: PLW0603
    if _nvml_state is False:
        return None
    if _nvml_state is not None:
        return _nvml_state
    try:
        nvml = importlib.import_module("pynvml")
        nvml.nvmlInit()
    except Exception as exc:  # noqa: BLE001 — optional hardware driver may raise NVMLError or OSError
        logger.debug("NVIDIA GPU telemetry unavailable: %r", exc)
        _nvml_state = False
        return None
    _nvml_state = nvml
    return nvml


def _sample_gpus() -> list[dict[str, Any]]:
    """Sample NVIDIA GPU utilisation and memory via ``nvidia-ml-py``; empty list when unavailable."""
    nvml = _get_nvml()
    if nvml is None:
        return []
    gpus: list[dict[str, Any]] = []
    try:
        count = int(nvml.nvmlDeviceGetCount())
        for idx in range(count):
            handle = nvml.nvmlDeviceGetHandleByIndex(idx)
            raw_name = nvml.nvmlDeviceGetName(handle)
            name = (
                raw_name.decode("utf-8", errors="replace")
                if isinstance(raw_name, bytes)
                else str(raw_name)
            )
            util = nvml.nvmlDeviceGetUtilizationRates(handle)
            mem = nvml.nvmlDeviceGetMemoryInfo(handle)
            gpus.append(
                {
                    "name": name,
                    "util_percent": round(max(0.0, min(100.0, float(util.gpu))), 1),
                    "mem_used_bytes": max(0, int(mem.used)),
                    "mem_total_bytes": max(0, int(mem.total)),
                }
            )
    except Exception as exc:  # noqa: BLE001 — driver reset or transient NVML failure
        logger.debug("Failed to sample NVIDIA GPUs: %r", exc)
        return []
    return gpus


def sample_system_usage() -> dict[str, Any]:
    """Whole-machine CPU, RAM and optional NVIDIA GPU usage (DATA_MODEL.md §8.6)."""
    cpu_percent = max(0.0, min(100.0, float(psutil.cpu_percent(interval=None))))
    cores_total = psutil.cpu_count(logical=True) or 1
    cores_used = max(0, min(cores_total, round(cpu_percent / 100.0 * cores_total)))
    vm = psutil.virtual_memory()
    return {
        "cpu_percent": round(cpu_percent, 1),
        "cores_used": cores_used,
        "cores_total": cores_total,
        "ram_used_bytes": max(0, int(vm.used)),
        "ram_total_bytes": max(1, int(vm.total)),
        "gpus": _sample_gpus(),
    }


def _put(queue: asyncio.Queue[dict[str, Any]], envelope: dict[str, Any]) -> None:
    if queue.full():
        with contextlib.suppress(asyncio.QueueEmpty):
            dropped = queue.get_nowait()
            logger.warning(
                "event queue full; dropped seq %s (%s)",
                dropped.get("seq"),
                dropped.get("type"),
            )
    with contextlib.suppress(asyncio.QueueFull):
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
        and secrets.compare_digest(given.encode("utf-8", "replace"), token.encode())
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


def _busy() -> bool:
    """Whether a run, import or export works: each has its own thread, named ``vibechem-<id>``."""
    return any(t.name.startswith("vibechem-") for t in threading.enumerate())


async def _usage_loop(hub: EventHub) -> None:
    """Publish ``system.usage`` while clients are connected: every :data:`USAGE_INTERVAL_S` while
    the engine works, every :data:`IDLE_INTERVALS` of them while it is idle."""
    psutil.cpu_percent(interval=None)  # prime non-blocking delta window
    waited = IDLE_INTERVALS  # a new client gets its first numbers after one interval
    while True:
        await asyncio.sleep(USAGE_INTERVAL_S)
        waited += 1
        if waited >= IDLE_INTERVALS or _busy():
            hub.publish("system.usage", sample_system_usage())
            waited = 0


def make_events_router(hub: EventHub, token: str) -> APIRouter:
    """Router for the ``/events`` WebSocket (DATA_MODEL.md §3) of ``hub``."""
    router = APIRouter()
    connected = 0
    sampler: asyncio.Task[None] | None = None

    @router.websocket("/events")
    async def events(ws: WebSocket) -> None:  # pyright: ignore[reportUnusedFunction]
        nonlocal connected, sampler
        await ws.accept()
        try:
            if not await _authenticated(ws, token):
                await ws.close(_UNAUTHORIZED)
                return
        except WebSocketDisconnect:
            return
        queue = hub.subscribe()
        connected += 1
        if sampler is None or sampler.done():
            sampler = asyncio.create_task(_usage_loop(hub))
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
            connected -= 1
            if connected == 0:
                # cleared before the await: a client connecting meanwhile starts a new one (R103 f)
                stopping, sampler = sampler, None
                stopping.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await stopping
            if getter is not None:
                getter.cancel()
            reader.cancel()
            with contextlib.suppress(
                asyncio.CancelledError, WebSocketDisconnect, ValueError, KeyError
            ):
                await reader  # retrieve its exception (a disconnect) so it is not logged

    return router
