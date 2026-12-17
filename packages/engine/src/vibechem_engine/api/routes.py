# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/routes.py
"""System, settings, blocks and port-type routes (DATA_MODEL.md §2.2, §2.3).

Settings live in engine memory for the process lifetime (no settings file in
DATA_MODEL; Quan 2026-12-02), on the ``Session`` so the run route reads them: the §2.2
example values are the defaults (:func:`default_settings`), except ``language`` (``en``)
and ``cores_to_use`` (:func:`default_cores`).
"""

from __future__ import annotations

import importlib.metadata
import logging
import platform
import sys
import time
from typing import TYPE_CHECKING, Annotated, Any, Literal

import psutil
from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field

from vibechem_core.registry import Registry
from vibechem_engine import __version__
from vibechem_engine.api.models import BlockList, Health, PortTypes, SystemInfo, documented
from vibechem_engine.api.schemas import BlockDetail
from vibechem_engine.errors import ApiError
from vibechem_engine.ports import port_types_payload

if TYPE_CHECKING:
    from vibechem_engine.api.projects import Session

logger = logging.getLogger(__name__)

try:
    import vibechem_native
except ImportError as exc:  # optional; /system reports available: false
    logger.warning("vibechem_native not importable: %r", exc)
    vibechem_native = None

__all__ = ["BLOCK_NOT_FOUND", "Settings", "default_cores", "default_settings", "make_router"]

BLOCK_NOT_FOUND = "BLOCK_NOT_FOUND"

_ARCH = {"amd64": "x86_64", "x86_64": "x86_64", "arm64": "arm64", "aarch64": "arm64"}


def default_cores(physical: int) -> int:
    """Default ``cores_to_use`` (Quan 2026-12-02): ``P - 10`` above 10 physical cores,
    otherwise 3, clamped to ``[1, P]`` (P = 10 → 3, P = 2 → 2)."""
    if physical > 10:
        return physical - 10
    return max(1, min(3, physical))


def _cores() -> tuple[int, int]:
    """(logical, physical) cores; psutil gives ``None`` when it cannot tell."""
    logical = psutil.cpu_count(logical=True) or 1
    return logical, psutil.cpu_count(logical=False) or logical


class Settings(BaseModel):
    """``GET``/``PUT /settings`` body (DATA_MODEL.md §2.2); ``PUT`` sends the full object."""

    model_config = ConfigDict(extra="forbid", strict=True)

    language: Literal["en", "ja", "vi"]
    theme: Literal["daylight", "golden-hour", "moonlight", "campfire"]
    show_student_tips: bool
    cores_to_use: Annotated[int, Field(ge=1)]  # upper bound (logical cores) checked by PUT
    memory_budget_fraction: Annotated[float, Field(ge=0.2, le=0.9)]
    cache_cap_bytes: Annotated[int, Field(ge=0)]
    default_seed: Annotated[int, Field(ge=0)]


def default_settings() -> Settings:
    """The settings of a new engine process."""
    return Settings(
        language="en",
        theme="golden-hour",
        show_student_tips=True,
        cores_to_use=default_cores(_cores()[1]),
        memory_budget_fraction=0.7,
        cache_cap_bytes=5 * 1024**3,
        default_seed=20261117,
    )


def _native_status() -> dict[str, Any]:
    try:
        version: str | None = importlib.metadata.version("vibechem-native")
    except importlib.metadata.PackageNotFoundError:
        version = None
    available = vibechem_native is not None and vibechem_native.BACKEND == "native"
    # fallback_active: filled when runs record native fallbacks (T4.02, R77)
    return {"available": available, "version": version, "fallback_active": []}


def make_router(registry: Registry, session: Session) -> APIRouter:
    """Router for ``/health``, ``/system``, ``/settings``, ``/blocks``, ``/port-types``;
    the settings are ``session.settings``."""
    started = time.monotonic()
    router = APIRouter()

    @router.get("/health", **documented(Health))
    def health() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        return {
            "status": "ready",
            "engine_version": __version__,
            "api_version": "v1",
            "uptime_s": int(time.monotonic() - started),
        }

    @router.get("/system", **documented(SystemInfo))
    def system() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        logical, physical = _cores()
        memory = psutil.virtual_memory()
        machine = platform.machine().lower()
        return {
            "engine_version": __version__,
            "python_version": platform.python_version(),
            "os": {"win32": "windows", "darwin": "macos"}.get(sys.platform, sys.platform),
            "arch": _ARCH.get(machine, machine),
            "cpu_cores_logical": logical,
            "cpu_cores_physical": physical,
            "memory_total_bytes": memory.total,
            "memory_available_bytes": memory.available,
            "native_kernels": _native_status(),
            "block_count": len(registry),
        }

    @router.get("/settings")
    def get_settings() -> Settings:  # pyright: ignore[reportUnusedFunction]
        return session.settings

    @router.put("/settings")
    def put_settings(body: Settings) -> Settings:  # pyright: ignore[reportUnusedFunction]
        logical = _cores()[0]
        if body.cores_to_use > logical:
            raise RequestValidationError(
                [
                    {
                        "type": "less_than_equal",
                        "loc": ("body", "cores_to_use"),
                        "msg": f"Input should be less than or equal to {logical} (logical cores)",
                    }
                ]
            )
        session.settings = body
        return body

    @router.get("/blocks", **documented(BlockList))
    def blocks() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        return {"blocks": [meta.to_dict() for meta in registry.metadata()]}

    @router.get("/blocks/{block_id}", **documented(BlockDetail))
    def block(block_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        if block_id not in registry:
            raise ApiError(404, BLOCK_NOT_FOUND, "Unknown block", {"block_id": block_id})
        return registry.meta(block_id).to_detail_dict()

    @router.get("/port-types", **documented(PortTypes))
    def port_types() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        return port_types_payload()

    return router
