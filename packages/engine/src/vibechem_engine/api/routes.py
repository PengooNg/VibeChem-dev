# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/routes.py
"""System, settings, blocks and port-type routes (DATA_MODEL.md §2.2, §2.3).

Settings live in engine memory for the process lifetime (the app keeps the user's
choices and sends them after every start, R79), on the ``Session`` so the run route
reads them: the §2.2 example values are the defaults (:func:`default_settings`), except ``language`` (``en``)
``cores_to_use`` (:func:`default_cores`) and ``auto_run_limit``
(:func:`default_auto_run_limit`).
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
from pydantic import BaseModel, ConfigDict, Field, field_validator

from vibechem_core.registry import Registry
from vibechem_engine import __version__
from vibechem_engine.api.limits import Preset
from vibechem_engine.api.models import BlockList, Health, PortTypes, SystemInfo, documented
from vibechem_engine.api.schemas import BlockDetail
from vibechem_engine.errors import ApiError
from vibechem_engine.ports import port_types_payload

if TYPE_CHECKING:
    from vibechem_engine.api.projects import Session

logger = logging.getLogger(__name__)

__all__ = [
    "BLOCK_NOT_FOUND",
    "Settings",
    "default_auto_run_limit",
    "default_cores",
    "default_settings",
    "limit_preset",
    "make_router",
]

BLOCK_NOT_FOUND = "BLOCK_NOT_FOUND"

_ARCH = {"amd64": "x86_64", "x86_64": "x86_64", "arm64": "arm64", "aarch64": "arm64"}
_GIB = 1024**3

# the four themes there were, onto the two kept (plan_phase7.md §4)
_LEGACY_THEMES = {"golden-hour": "daylight", "campfire": "moonlight"}

type AutoRunLimit = Literal["low", "medium", "high", "unlimited"]


def default_auto_run_limit(memory_total: int) -> AutoRunLimit:
    """Auto-run limit preset for this much memory (plan_phase7.md §6.6): low up to 8 GiB,
    medium up to 24 GiB, else high (a "32 GB" machine reports a little under 32 GiB)."""
    if memory_total <= 8 * _GIB:
        return "low"
    return "medium" if memory_total <= 24 * _GIB else "high"


def default_cores(
    physical: int, memory_total: int | None = None, memory_available: int | None = None
) -> int:
    """Default ``cores_to_use`` (A10): a third of the physical cores, 1 to 8 (P = 4 → 1,
    P = 12 → 4). Fewer when memory is short: at most 2 on a machine with 8 GiB or less,
    and at most one per 512 MiB available now."""
    cores = min(physical // 3, 8)
    if memory_total is not None and memory_total <= 8 * _GIB:
        cores = min(cores, 2)
    if memory_available is not None:
        cores = min(cores, memory_available // (_GIB // 2))
    return max(1, cores)


def _cores() -> tuple[int, int]:
    """(logical, physical) cores; psutil gives ``None`` when it cannot tell."""
    logical = psutil.cpu_count(logical=True) or 1
    return logical, psutil.cpu_count(logical=False) or logical


class Settings(BaseModel):
    """``GET``/``PUT /settings`` body (DATA_MODEL.md §2.2); ``PUT`` sends the full object."""

    model_config = ConfigDict(extra="forbid", strict=True)

    language: Literal["en", "ja", "vi", "zh"]
    theme: Literal["daylight", "moonlight"] = "daylight"
    show_student_tips: bool
    cores_to_use: Annotated[int, Field(ge=1)]  # upper bound (logical cores) checked by PUT
    memory_budget_fraction: Annotated[float, Field(ge=0.2, le=0.9)]
    cache_cap_bytes: Annotated[int, Field(ge=0)]
    default_seed: Annotated[int, Field(ge=0)]
    auto_run_limit: AutoRunLimit

    @field_validator("theme", mode="before")
    @classmethod
    def _legacy_theme(cls, value: object) -> object:
        return _LEGACY_THEMES.get(value, value) if isinstance(value, str) else value


def limit_preset(settings: Settings) -> Preset:
    """The ``pipeline_limits`` preset of the chosen Auto-run limit."""
    return "none" if settings.auto_run_limit == "unlimited" else settings.auto_run_limit


def default_settings() -> Settings:
    """The settings of a new engine process."""
    memory = psutil.virtual_memory()
    return Settings(
        language="en",
        theme="daylight",
        show_student_tips=True,
        cores_to_use=default_cores(_cores()[1], memory.total, memory.available),
        memory_budget_fraction=0.7,
        cache_cap_bytes=5 * _GIB,
        default_seed=69,
        auto_run_limit=default_auto_run_limit(memory.total),
    )


def _native_status() -> dict[str, Any]:
    try:
        version: str | None = importlib.metadata.version("vibechem-native")
    except importlib.metadata.PackageNotFoundError:
        version = None
    try:  # here, not at engine start: nothing else in the API needs the kernels
        import vibechem_native  # noqa: PLC0415
    except ImportError as exc:  # optional
        logger.warning("vibechem_native not importable: %r", exc)
        available = False
    else:
        available = vibechem_native.BACKEND == "native"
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
