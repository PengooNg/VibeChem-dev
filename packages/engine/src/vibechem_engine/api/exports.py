# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/exports.py
"""Project export routes (DATA_MODEL.md §2.9, §3; TASKS.md T4.09b).

Implements ``POST /projects/{project_id}/exports`` and
``GET /projects/{project_id}/exports/{export_id}`` for ``kind="project"`` /
``format="vcz"`` (zipped project archive; ``options.include_cache`` defaults to
``False``). Other export kinds (``report``, ``model``, ``python``, ``figure``)
return ``422 EXPORT_FORMAT_UNAVAILABLE`` until their Phase 6 steps land.
"""

from __future__ import annotations

import logging
import os
import tempfile
import threading
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from vibechem_engine.api.errors import ENGINE_INTERNAL_ERROR, REQUEST_INVALID
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.models import ExportStatus, documented
from vibechem_engine.api.projects import Session, absolute
from vibechem_engine.errors import ApiError
from vibechem_engine.ids import new_id

__all__ = ["EXPORT_FORMAT_UNAVAILABLE", "Exports", "make_exports_router"]

_log = logging.getLogger(__name__)

EXPORT_FORMAT_UNAVAILABLE = "EXPORT_FORMAT_UNAVAILABLE"
PROJECT_PATH_NOT_WRITABLE = "PROJECT_PATH_NOT_WRITABLE"


class ExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["project", "report", "model", "python", "figure"]
    pipeline_id: str | None = None
    node_id: str | None = None
    format: str
    output_path: str
    options: dict[str, Any] = Field(default_factory=dict)


@dataclass
class _ExportJob:
    export_id: str
    project_id: str
    output_path: str
    status: Literal["queued", "running", "succeeded", "failed"] = "queued"
    error: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "export_id": self.export_id,
            "status": self.status,
            "output_path": self.output_path,
            "error": self.error,
        }


def _write_project_vcz(project_dir: Path, output_path: Path, *, include_cache: bool) -> None:
    """Archive ``project_dir`` into ``output_path`` atomically, never following symlinks."""
    project_root = project_dir.resolve()
    target = output_path.resolve()
    parent = target.parent
    if not parent.exists():
        parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.is_dir():
        raise IsADirectoryError(f"Output path is a directory: {target}")

    fd, tmp_name = tempfile.mkstemp(prefix=".vcz-", suffix=".tmp", dir=parent)
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for dirpath, dirnames, filenames in os.walk(project_root, followlinks=False):
                current = Path(dirpath)
                rel_dir = current.relative_to(project_root)
                # Exclude cache/ at project root unless include_cache=True; skip symlinks.
                kept_dirs: list[str] = []
                for dname in sorted(dirnames):
                    child = current / dname
                    if child.is_symlink():
                        continue
                    if not include_cache and rel_dir == Path() and dname == "cache":
                        continue
                    kept_dirs.append(dname)
                dirnames[:] = kept_dirs

                for fname in sorted(filenames):
                    fpath = current / fname
                    if fpath.is_symlink():
                        continue
                    resolved = fpath.resolve()
                    if resolved == target or resolved == tmp_path.resolve():
                        continue
                    arcname = fpath.relative_to(project_root).as_posix()
                    zf.write(fpath, arcname)
        tmp_path.replace(target)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


class Exports:
    """In-memory registry of exports of this engine session."""

    def __init__(self, hub: EventHub) -> None:
        self._hub = hub
        self._lock = threading.Lock()
        self._jobs: dict[str, _ExportJob] = {}

    def start_project_vcz(
        self,
        project_id: str,
        project_dir: Path,
        output_path: Path,
        *,
        include_cache: bool,
    ) -> dict[str, Any]:
        export_id = new_id("exp")
        job = _ExportJob(
            export_id=export_id,
            project_id=project_id,
            output_path=str(output_path),
            status="queued",
        )
        with self._lock:
            self._jobs[export_id] = job
            initial = job.to_dict()

        def worker() -> None:
            with self._lock:
                job.status = "running"
            try:
                _write_project_vcz(project_dir, output_path, include_cache=include_cache)
            except OSError as err:
                _log.warning("project .vcz export %s failed: %s", export_id, err)
                with self._lock:
                    job.status = "failed"
                    job.error = {
                        "type": f"https://vibechem.org/errors/{PROJECT_PATH_NOT_WRITABLE.lower().replace('_', '-')}",
                        "title": "Cannot write export archive",
                        "status": 422,
                        "code": PROJECT_PATH_NOT_WRITABLE,
                        "message_key": "errors.project.path_not_writable",
                        "params": {"path": str(output_path), "detail": str(err)},
                    }
                self._hub.publish(
                    "export.finished",
                    {"export_id": export_id, "status": "failed", "output_path": None},
                    project_id=project_id,
                )
            except Exception as err:  # noqa: BLE001 — worker thread boundary; never leave job stuck running
                _log.exception("project .vcz export %s crashed", export_id)
                with self._lock:
                    job.status = "failed"
                    job.error = {
                        "type": f"https://vibechem.org/errors/{ENGINE_INTERNAL_ERROR.lower().replace('_', '-')}",
                        "title": "Export failed unexpectedly",
                        "status": 500,
                        "code": ENGINE_INTERNAL_ERROR,
                        "message_key": "errors.engine.internal",
                        "params": {"detail": str(err)},
                    }
                self._hub.publish(
                    "export.finished",
                    {"export_id": export_id, "status": "failed", "output_path": None},
                    project_id=project_id,
                )
            else:
                with self._lock:
                    job.status = "succeeded"
                self._hub.publish(
                    "export.finished",
                    {
                        "export_id": export_id,
                        "status": "succeeded",
                        "output_path": str(output_path),
                    },
                    project_id=project_id,
                )

        threading.Thread(target=worker, name=f"vibechem-export-{export_id}", daemon=True).start()
        return initial

    def get(self, project_id: str, export_id: str) -> dict[str, Any]:
        with self._lock:
            job = self._jobs.get(export_id)
            if job is None or job.project_id != project_id:
                raise ApiError(
                    404,
                    REQUEST_INVALID,
                    "Unknown export id",
                    {"detail": f"Export not found: {export_id}"},
                )
            return job.to_dict()


def make_exports_router(session: Session, exports: Exports) -> APIRouter:
    """Create the ``/projects/{project_id}/exports`` router (DATA_MODEL.md §2.9)."""
    router = APIRouter()

    @router.post(
        "/projects/{project_id}/exports",
        status_code=202,
        **documented(ExportStatus, 202),
    )
    def create_export(project_id: str, body: ExportRequest) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            project_dir, _ = session.opened(project_id)
        if body.kind != "project" or body.format != "vcz":
            raise ApiError(
                422,
                EXPORT_FORMAT_UNAVAILABLE,
                "Export format is not available",
                {"kind": body.kind, "format": body.format},
            )
        raw_out = body.output_path.strip()
        if not raw_out:
            raise ApiError(
                422,
                REQUEST_INVALID,
                "Invalid output_path",
                {"detail": "output_path must not be empty"},
            )
        out_path = absolute(raw_out, "output_path")
        if out_path.exists() and out_path.is_dir():
            raise ApiError(
                422,
                PROJECT_PATH_NOT_WRITABLE,
                "Output path is a directory",
                {"path": str(out_path)},
            )
        include_cache = bool(body.options.get("include_cache", False))
        return exports.start_project_vcz(
            project_id, project_dir, out_path, include_cache=include_cache
        )

    @router.get(
        "/projects/{project_id}/exports/{export_id}",
        **documented(ExportStatus),
    )
    def get_export(project_id: str, export_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            session.opened(project_id)
        return exports.get(project_id, export_id)

    return router
