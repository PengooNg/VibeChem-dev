# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/exports.py
"""Export routes (DATA_MODEL.md §2.9, §3; TASKS.md T4.09b, T6.12a).

Implements ``POST /projects/{project_id}/exports`` and
``GET /projects/{project_id}/exports/{export_id}`` for ``kind="project"`` /
``format="vcz"`` (zipped project archive; ``options.include_cache`` defaults to
``False``), ``kind="model"`` / ``format="vcm"`` (model package, T6.13a: the pipeline
is run on the project's dataset up to ``node_id`` and packaged by
:func:`~vibechem_engine.formats.package.build_package`), ``kind="data"`` (CSV/XLSX
tables, T6.03b) and ``kind="figure"`` (SVG, PNG, PDF, EPS or TIFF via
:mod:`vibechem_engine.figures`, T6.12a). The other export kinds (``report``,
``python``) return ``422 EXPORT_FORMAT_UNAVAILABLE`` until their Phase 6 steps land.
"""

from __future__ import annotations

import logging
import os
import tempfile
import threading
import zipfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from vibechem_core.errors import VibeChemError, message_key
from vibechem_core.io import write_table
from vibechem_engine.api import runs as runs_module
from vibechem_engine.api.errors import ENGINE_INTERNAL_ERROR, REQUEST_INVALID
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.models import ExportStatus, documented
from vibechem_engine.api.projects import Session, absolute, invalid
from vibechem_engine.api.records import Producer
from vibechem_engine.api.results import RESULT_NOT_FOUND, data_columns
from vibechem_engine.api.runs import Runs
from vibechem_engine.errors import ApiError
from vibechem_engine.figures import FIGURE_FORMATS, FigureSpec, write_figure
from vibechem_engine.formats import load_pipeline, write_model
from vibechem_engine.formats.package import PackageError, build_package, check_exportable
from vibechem_engine.ids import new_id
from vibechem_engine.project.datasets import DATASET_NOT_FOUND, load_dataset
from vibechem_engine.runners.cached import decode

__all__ = ["EXPORT_FORMAT_UNAVAILABLE", "Exports", "make_exports_router"]

_log = logging.getLogger(__name__)

EXPORT_FORMAT_UNAVAILABLE = "EXPORT_FORMAT_UNAVAILABLE"
PROJECT_PATH_NOT_WRITABLE = "PROJECT_PATH_NOT_WRITABLE"


class ExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["project", "report", "model", "python", "figure", "data"]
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
    preflight: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "export_id": self.export_id,
            "status": self.status,
            "output_path": self.output_path,
            "error": self.error,
            "preflight": self.preflight,
        }


def _raise(err: OSError) -> None:
    raise err


def _problem(status: int, code: str, title: str, params: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": f"https://vibechem.org/errors/{code.lower().replace('_', '-')}",
        "title": title,
        "status": status,
        "code": code,
        "message_key": message_key(code),
        "params": params,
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
            # onerror: a folder that cannot be listed fails the export (R103 a), never skipped
            for dirpath, dirnames, filenames in os.walk(
                project_root, onerror=_raise, followlinks=False
            ):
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
        def write() -> None:
            _write_project_vcz(project_dir, output_path, include_cache=include_cache)

        return self.start(project_id, output_path, write)

    def start(
        self,
        project_id: str,
        output_path: Path,
        write: Callable[[], dict[str, Any] | None],
    ) -> dict[str, Any]:
        """Run ``write`` in a thread as export ``exp_…``; its errors become the job's problem.

        A writer may return a preflight dict (figure exports); it becomes the job's
        ``preflight`` on success. Writers returning ``None`` leave it ``None``.
        """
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
            error: dict[str, Any] | None = None
            preflight: dict[str, Any] | None = None
            try:
                preflight = write()
            except OSError as err:  # unreadable project file/folder or unwritable target
                _log.warning("export %s failed: %s", export_id, err)
                # os.replace names the target second; a missing name means the target
                failed = err.filename2 or err.filename
                path = str(failed) if failed is not None else str(output_path)
                error = _problem(422, PROJECT_PATH_NOT_WRITABLE, "Cannot write the export file",
                                 {"path": path, "detail": str(err)})  # fmt: skip
            except PackageError as err:  # the model cannot be packaged (T6.13a)
                error = _problem(422, REQUEST_INVALID, "The model cannot be exported",
                                 {"detail": str(err)})  # fmt: skip
            except VibeChemError as err:
                error = _problem(422, err.code, err.code, dict(err.params))
            except Exception as err:  # noqa: BLE001 — worker thread boundary; never leave job stuck running
                _log.exception("export %s crashed", export_id)
                error = _problem(500, ENGINE_INTERNAL_ERROR, "Export failed unexpectedly",
                                 {"detail": str(err)})  # fmt: skip
            status: Literal["succeeded", "failed"] = "failed" if error else "succeeded"
            with self._lock:
                job.status, job.error = status, error
                job.preflight = preflight if error is None else None
            self._hub.publish(
                "export.finished",
                {"export_id": export_id, "status": status,
                 "output_path": None if error else str(output_path)},
                project_id=project_id,
            )  # fmt: skip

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


TABLE_PORTS = frozenset({"Table", "Spectra", "Results", "Folds"})
"""Result port types a data export can write (a Model or Transform has no table)."""


def _result_value(path: Path, key: str, producer: Producer, runs: Runs, cap_bytes: int) -> object:
    """The value of a result key of this session, from its dataset folder or the cache."""
    if producer.dataset_id is not None:
        return load_dataset(path, producer.dataset_id)
    state = runs.open_cache(path, cap_bytes).peek(key)
    if state is None:
        raise ApiError(404, RESULT_NOT_FOUND, "Unknown result", {"result_key": key})
    return decode(state)[0]


def make_exports_router(session: Session, runs: Runs, exports: Exports) -> APIRouter:
    """Create the ``/projects/{project_id}/exports`` router (DATA_MODEL.md §2.9)."""
    router = APIRouter()

    def _start_data(project_id: str, body: ExportRequest, out_path: Path) -> dict[str, Any]:
        """Check a data export now (``422``/``404`` at the request field), run it in a thread."""
        with session.lock:
            path, project = session.opened(project_id)
            options = body.options
            dataset_id = options.get("dataset_id")
            result_key = options.get("result_key")
            if dataset_id is not None and result_key is not None:
                raise invalid(("body", "options"), "Name a dataset_id or a result_key, not both")
            producer: Producer | None = None
            if dataset_id is not None:
                if not isinstance(dataset_id, str):
                    raise invalid(("body", "options", "dataset_id"), "Must be a string")
                if dataset_id not in project.datasets:
                    raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset", {"dataset_id": dataset_id})  # fmt: skip
            elif result_key is not None:
                if not isinstance(result_key, str):
                    raise invalid(("body", "options", "result_key"), "Must be a string")
                with runs.lock:
                    producer = runs.records.producers.get((project_id, result_key))
                if producer is None:
                    raise ApiError(404, RESULT_NOT_FOUND, "Unknown result", {"result_key": result_key})  # fmt: skip
                if producer.port_type not in TABLE_PORTS:
                    raise invalid(
                        ("body", "options", "result_key"),
                        f"A {producer.port_type} has no table to export",
                    )
            else:
                raise invalid(("body", "options"), "Name a dataset_id or a result_key")
            cap_bytes = session.settings.cache_cap_bytes
        fmt: Literal["csv", "xlsx"] = "xlsx" if body.format == "xlsx" else "csv"

        def write() -> None:
            if producer is None:
                value = load_dataset(path, str(dataset_id))
            else:
                value = _result_value(path, str(result_key), producer, runs, cap_bytes)
            write_table(out_path, data_columns(value, None), fmt)

        return exports.start(project_id, out_path, write)

    def _start_model(project_id: str, body: ExportRequest, out_path: Path) -> dict[str, Any]:
        """Check a model export now (``422`` at the request field), run it in a thread."""
        with session.lock:
            path, project = session.opened(project_id)
            if body.pipeline_id is None or body.pipeline_id not in project.pipelines:
                raise invalid(("body", "pipeline_id"), "Not a pipeline of this project")
            if body.node_id is None:
                raise invalid(("body", "node_id"), "Required for a model export")
            doc = load_pipeline(path / "pipelines" / f"{body.pipeline_id}.vcp.json").model_dump(mode="json")  # fmt: skip
            try:
                dataset_id = check_exportable(doc, body.node_id)
            except PackageError as err:
                raise invalid(("body", err.location or "node_id"), str(err)) from None
            if dataset_id not in project.datasets:
                raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset", {"dataset_id": dataset_id})  # fmt: skip
            options = body.options
            confidence = options.get("confidence", 0.95)
            if isinstance(confidence, bool):
                raise invalid(("body", "options", "confidence"), "Must be a number, not a boolean")
            if not isinstance(confidence, int | float) or not 0.5 < confidence < 1:
                raise invalid(
                    ("body", "options", "confidence"), "Must be a number above 0.5 and below 1"
                )
            seed = options.get("seed", session.settings.default_seed)
            if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0:
                raise invalid(("body", "options", "seed"), "Must be an integer, 0 or more")
            name = options.get("name", out_path.stem)
            if not isinstance(name, str) or not name:
                raise invalid(("body", "options", "name"), "Must be a non-empty string")
            cores = session.settings.cores_to_use
        spill_root = Path(tempfile.gettempdir())

        def write() -> None:
            data = load_dataset(path, dataset_id)
            with tempfile.TemporaryDirectory(prefix="vibechem_export_", dir=spill_root, ignore_cleanup_errors=True) as spill:  # fmt: skip
                pool = runs_module.make_executor(cores, Path(spill))
                try:
                    package = build_package(doc, str(body.node_id), data, name=name,
                                            confidence=float(confidence), seed=seed, executor=pool)  # fmt: skip
                finally:
                    pool.shutdown()
            write_model(package, out_path)

        return exports.start(project_id, out_path, write)

    def _start_figure(project_id: str, body: ExportRequest, out_path: Path) -> dict[str, Any]:
        """Validate the figure spec now; render and write it in a thread (returns preflight)."""
        try:
            spec = FigureSpec.model_validate(body.options)
        except ValidationError as err:
            first = err.errors()[0]
            raise invalid(("body", "options", *first["loc"]), first["msg"]) from None
        fmt = body.format

        def write() -> dict[str, Any]:
            return write_figure(spec, fmt, out_path).to_dict()

        return exports.start(project_id, out_path, write)

    @router.post(
        "/projects/{project_id}/exports",
        status_code=202,
        **documented(ExportStatus, 202),
    )
    def create_export(project_id: str, body: ExportRequest) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            project_dir, _ = session.opened(project_id)
        model = (body.kind, body.format) == ("model", "vcm")
        data = body.kind == "data" and body.format in ("csv", "xlsx")
        figure = body.kind == "figure" and body.format in FIGURE_FORMATS
        if not model and not data and not figure and (body.kind, body.format) != ("project", "vcz"):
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
        if (
            model and out_path.suffix.lower() != ".vcm"
        ):  # a package may sit in models/, never over a project file
            raise invalid(("body", "output_path"), "A model package file ends in .vcm")
        if data and out_path.suffix.lower() != f".{body.format}":
            raise invalid(("body", "output_path"), "A data export ends in .csv or .xlsx")
        if figure:
            suffix = out_path.suffix.lower()
            match = (
                suffix in (".tif", ".tiff")
                if body.format == "tiff"
                else suffix == f".{body.format}"
            )
            if not match:
                raise invalid(("body", "output_path"), f"A figure export ends in .{body.format}")
        # R103 (b): an archive inside the project could replace project.json
        if not model and out_path.resolve().is_relative_to(project_dir.resolve()):
            raise invalid(("body", "output_path"), "Must be outside the project folder")
        if out_path.exists() and out_path.is_dir():
            raise ApiError(
                422,
                PROJECT_PATH_NOT_WRITABLE,
                "Output path is a directory",
                {"path": str(out_path)},
            )
        if model:
            return _start_model(project_id, body, out_path)
        if data:
            return _start_data(project_id, body, out_path)
        if figure:
            return _start_figure(project_id, body, out_path)
        include_cache = body.options.get("include_cache", False)
        if not isinstance(include_cache, bool):  # R103 (c): bool("false") is True
            raise invalid(("body", "options", "include_cache"), "Must be true or false")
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
