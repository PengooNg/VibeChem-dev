# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/exports.py
"""Export routes (DATA_MODEL.md §2.9, §3; TASKS.md T4.09b, T6.12a, T6.14a, T6.14b).

Implements ``POST /projects/{project_id}/exports`` and
``GET /projects/{project_id}/exports/{export_id}`` for ``kind="project"`` /
``format="vcz"`` (zipped project archive; ``options.include_cache`` defaults to
``False``), ``kind="model"`` / ``format="vcm"`` (model package, T6.13a: the pipeline
is run on the project's dataset up to ``node_id`` and packaged by
:func:`~vibechem_engine.formats.package.build_package`), ``kind="data"`` (CSV/XLSX
tables, T6.03b), ``kind="figure"`` (SVG, PNG, PDF, EPS or TIFF via
:mod:`vibechem_engine.figures`, T6.12a), ``kind="report"`` (a report as one self-contained
HTML file, Markdown with its pictures in a folder beside it, or plain text, via
:mod:`vibechem_engine.report`, T6.14a, Stage 8.3; ``POST …/exports/preview`` returns the
HTML of the same report, or of a notice before there are results, without writing a file) and
``kind="python"`` / ``format="py"`` (a runnable script of the stored pipeline via
:mod:`vibechem_engine.pyexport`, T6.14b). Other kinds/formats return
``422 EXPORT_FORMAT_UNAVAILABLE``.
"""

from __future__ import annotations

import graphlib
import importlib.metadata
import logging
import os
import platform
import tempfile
import threading
import zipfile
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, cast

import numpy as np
from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from vibechem_core.block import State
from vibechem_core.blocks.data.dataset import DATASET_PORT, dataset_output_ports
from vibechem_core.blocks.plot._common import FigureSpec as CoreFigureSpec
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.data import Axis, FoldSet, Results, SpectralDataset, draws_descending
from vibechem_core.errors import ParamError, VibeChemError, message_key
from vibechem_core.io import write_table
from vibechem_core.registry import Registry
from vibechem_engine.api import runs as runs_module
from vibechem_engine.api.datasets import checked_info
from vibechem_engine.api.errors import ENGINE_INTERNAL_ERROR, REQUEST_INVALID
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.models import ExportStatus, ReportPreview, documented
from vibechem_engine.api.projects import Session, absolute, invalid
from vibechem_engine.api.records import Port, Producer, cut
from vibechem_engine.api.results import RESULT_NOT_FOUND, data_columns
from vibechem_engine.api.runs import Runs
from vibechem_engine.errors import ApiError
from vibechem_engine.figures import (
    FIGURE_FORMATS,
    MAX_PANEL_SERIES,
    FigureSpec,
    axis_unit_label,
    write_atomic,
    write_figure,
)
from vibechem_engine.formats import ProjectFile, archive, load_pipeline, write_model
from vibechem_engine.formats.package import PackageError, build_package, check_exportable
from vibechem_engine.ids import new_id
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.project import SUBFOLDERS
from vibechem_engine.project.datasets import (
    DATASET_NOT_FOUND,
    load_dataset,
    load_dataset_outputs,
    output_ref,
)
from vibechem_engine.pyexport import PythonOptions, render_script
from vibechem_engine.report import (
    ReportDataset,
    ReportFormat,
    ReportNodeSummary,
    ReportOptions,
    ReportRun,
    ReportSource,
    ReportStep,
    reference_keys,
    render_empty_preview,
    render_preview,
    report_step,
    write_report,
)
from vibechem_engine.runners.cached import decode

__all__ = [
    "EXPORT_FILE_NAME_INVALID",
    "EXPORT_FORMAT_UNAVAILABLE",
    "EXPORT_TOO_LARGE",
    "Exports",
    "is_system_file",
    "make_exports_router",
    "usable_path",
]

_log = logging.getLogger(__name__)

EXPORT_FORMAT_UNAVAILABLE = "EXPORT_FORMAT_UNAVAILABLE"
EXPORT_FILE_NAME_INVALID = "EXPORT_FILE_NAME_INVALID"
EXPORT_TOO_LARGE = "EXPORT_TOO_LARGE"
PROJECT_PATH_NOT_WRITABLE = "PROJECT_PATH_NOT_WRITABLE"
LINKED_FILES_SKIPPED = "LINKED_FILES_SKIPPED"  # preflight warning of a .vcz (R144 d)
MAX_FINISHED = 100  # finished exports whose status can still be asked for (R144)
_MAX_NAME_BYTES = 510 if os.name == "nt" else 255  # 255 UTF-16 units, or 255 bytes


def usable_path(raw: str, field: str) -> Path:
    """``raw`` as an absolute path no part of which the file system cannot name (R144 a).

    ``REQUEST_INVALID`` at ``body.<field>`` for a relative path, a ``..`` part, a control
    character, a lone surrogate (neither a file name nor JSON can hold it), a character
    Windows reserves (``:`` would write a hidden stream of another file) or a part that is
    too long. File dialogs give none of these.
    """
    path = absolute(raw, field)
    reserved = '<>:"|?*' if os.name == "nt" else ""
    for part in path.parts[1:]:
        if part == "..":
            raise invalid(("body", field), "Path must not contain '..'")
        if any(c < " " or c in reserved or "\ud800" <= c <= "\udfff" for c in part):
            raise invalid(("body", field), "Path has a character a file name cannot hold")
        if len(part.encode("utf-16-le" if os.name == "nt" else "utf-8")) > _MAX_NAME_BYTES:
            raise invalid(("body", field), "Path has a name that is too long")
    return path


class ExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["project", "report", "model", "python", "figure", "data"]
    pipeline_id: str | None = None
    node_id: str | None = None
    format: str
    output_path: str
    options: dict[str, Any] = Field(default_factory=dict)


class ReportPreviewRequest(BaseModel):
    """A report export without the file: ``format`` is the file type to show."""

    model_config = ConfigDict(extra="forbid")

    pipeline_id: str | None = None
    node_id: str | None = None
    format: ReportFormat = "html"
    options: dict[str, Any] = Field(default_factory=dict)


REPORT_SUFFIXES: Mapping[str, tuple[str, ...]] = {
    "html": (".html", ".htm"),
    "md": (".md",),
    "txt": (".txt",),
}


@dataclass(frozen=True)
class _ReportPart:
    """One result of a report: ``load`` reads it from the cache, outside the session lock."""

    node_id: str
    is_results: bool
    node_ids: frozenset[str]  # the node and every node before it
    keys: Sequence[str]  # its bibliography
    load: Callable[[], ReportSource]


class _NoResults(RequestValidationError):
    """A report of blocks that exist but have no up-to-date results: ``refusal`` for a file,
    a notice for a preview."""

    def __init__(
        self, refusal: RequestValidationError, project_name: str, options: ReportOptions
    ) -> None:
        super().__init__(refusal.errors())
        self.project_name = project_name
        self.options = options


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


def _versions() -> dict[str, str]:
    """Python, numpy and the installed VibeChem package versions."""
    versions = {"python": platform.python_version(), "numpy": np.__version__}
    for dist in ("vibechem-engine", "vibechem-core"):
        try:
            versions[dist] = importlib.metadata.version(dist)
        except importlib.metadata.PackageNotFoundError:
            _log.warning("no installed version for %s", dist)
    return versions


def is_system_file(name: str) -> bool:
    """A file that macOS or Windows puts into any folder; it is no part of a project."""
    return name.lower() in ("icon\r", ".ds_store", "thumbs.db", "desktop.ini")


def _write_project_vcz(
    project_dir: Path, output_path: Path, *, include_cache: bool
) -> dict[str, Any] | None:
    """Archive ``project_dir`` into ``output_path`` atomically, never following links.

    Returns a preflight that names the links left out (symlinks and Windows junctions; what
    they point to lies outside the project), or ``None`` without any. A missing output folder
    is an ``OSError``: it may be mistyped, so it is not created. ``EXPORT_TOO_LARGE`` for a
    project over the limits of :func:`archive.unpack_project`, ``EXPORT_FILE_NAME_INVALID`` for
    a file name it refuses: no app could open the file. Files of the system are left out.
    """
    project_root = project_dir.resolve()
    target = output_path.resolve()
    parent = target.parent
    linked: list[str] = []
    files: list[tuple[Path, str]] = []
    folders: set[str] = set(SUBFOLDERS)
    if target.exists() and target.is_dir():
        raise IsADirectoryError(f"Output path is a directory: {target}")

    # onerror: a folder that cannot be listed fails the export (R103 a), never skipped
    for dirpath, dirnames, filenames in os.walk(project_root, onerror=_raise, followlinks=False):
        current = Path(dirpath)
        rel_dir = current.relative_to(project_root)
        # Exclude cache/ at project root unless include_cache=True; skip symlinks.
        kept_dirs: list[str] = []
        for dname in sorted(dirnames):
            child = current / dname
            if not include_cache and rel_dir == Path() and dname == "cache":
                continue
            if child.is_symlink() or child.is_junction():
                linked.append((rel_dir / dname).as_posix())
                continue
            kept_dirs.append(dname)
            folders.add((rel_dir / dname).as_posix())
        dirnames[:] = kept_dirs

        for fname in sorted(filenames):
            fpath = current / fname
            arcname = fpath.relative_to(project_root).as_posix()
            if is_system_file(fname):
                continue
            if fpath.is_symlink():
                linked.append(arcname)
                continue
            files.append((fpath, arcname))

    entries, names = len(files) + len(folders), [name for _, name in files]
    if entries <= archive.MAX_ARCHIVE_ENTRIES and (name := archive.refused_name(names, SUBFOLDERS)):
        raise ApiError(
            422, EXPORT_FILE_NAME_INVALID, "A file name does not fit in an archive", {"file": name}
        )
    size = sum(file.stat().st_size for file, _ in files)
    if entries > archive.MAX_ARCHIVE_ENTRIES or size > archive.MAX_ARCHIVE_BYTES:
        raise ApiError(
            422,
            EXPORT_TOO_LARGE,
            "Project is too large for one archive",
            {
                "entries": entries,
                "max_entries": archive.MAX_ARCHIVE_ENTRIES,
                "gigabytes": round(size / 1024**3, 1),
                "max_gigabytes": round(archive.MAX_ARCHIVE_BYTES / 1024**3, 1),
            },
        )

    fd, tmp_name = tempfile.mkstemp(prefix=".vcz-", suffix=".tmp", dir=parent)
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for fpath, arcname in files:
                zf.write(fpath, arcname)
        tmp_path.replace(target)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise
    if not linked:
        return None
    _log.warning("%s leaves out %d linked files or folders: %s", target, len(linked), linked)
    return {
        "warnings": [LINKED_FILES_SKIPPED],
        "warning_details": [
            {"code": LINKED_FILES_SKIPPED, "value": name, "limit": None} for name in linked
        ],
    }


class Exports:
    """In-memory registry of the exports of this engine session: every one that still runs,
    and the last ``MAX_FINISHED`` finished ones."""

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
        def write() -> dict[str, Any] | None:
            return _write_project_vcz(project_dir, output_path, include_cache=include_cache)

        return self.start(project_id, output_path, write)

    def start(
        self,
        project_id: str,
        output_path: Path,
        write: Callable[[], dict[str, Any] | None],
    ) -> dict[str, Any]:
        """Run ``write`` in a thread as export ``exp_…``; its errors become the job's problem.

        A writer may return a preflight dict (figure and project exports); it becomes the job's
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
            except RequestValidationError as err:  # e.g. a result without a predictions table
                error = _problem(422, REQUEST_INVALID, "The export cannot be written",
                                 {"detail": str(err.errors()[0]["msg"])})  # fmt: skip
            except Exception as err:  # noqa: BLE001 — worker thread boundary; never leave job stuck running
                _log.exception("export %s crashed", export_id)
                error = _problem(500, ENGINE_INTERNAL_ERROR, "Export failed unexpectedly",
                                 {"detail": str(err)})  # fmt: skip
            status: Literal["succeeded", "failed"] = "failed" if error else "succeeded"
            with self._lock:
                job.status, job.error = status, error
                job.preflight = preflight if error is None else None
                # the finished ones stand in the order they finished: the oldest go first
                self._jobs[export_id] = self._jobs.pop(export_id)
                finished = [k for k, j in self._jobs.items() if j.status in ("succeeded", "failed")]
                for old in finished[:-MAX_FINISHED]:
                    del self._jobs[old]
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


def _result_value(
    path: Path, project_id: str, key: str, producer: Producer, runs: Runs, cap_bytes: int
) -> tuple[object, tuple[Warning, ...]]:
    """The value of a result key of this session, from its dataset folder or the cache, and
    the warnings its block raised."""
    if producer.dataset_id is not None:
        return load_dataset(path, producer.dataset_id), ()
    state = runs.open_cache(project_id, cap_bytes).peek(key)
    if state is None:
        raise ApiError(404, RESULT_NOT_FOUND, "Unknown result", {"result_key": key})
    return decode(state)


def _write_columns(
    path: Path, columns: list[tuple[str, NDArray[Any]]], fmt: Literal["csv", "xlsx"]
) -> None:
    """:func:`write_table`; a table that the file type cannot hold (too many columns, two of
    one name, a control character in Excel) is ``REQUEST_INVALID``, not an engine error."""
    refused: tuple[type[Exception], ...] = (ValueError,)
    if fmt == "xlsx":  # loaded only for Excel: it is slow
        from openpyxl.utils.exceptions import IllegalCharacterError  # noqa: PLC0415

        refused = (ValueError, IllegalCharacterError)
    try:
        write_table(path, columns, fmt)
    except refused as err:
        detail = str(err)[:200]
        raise ApiError(422, REQUEST_INVALID, "The table cannot be written", {"detail": detail}) from err  # fmt: skip


def _dataset_columns(path: Path, dataset_id: str) -> list[tuple[str, NDArray[Any]]]:
    """The table of a dataset with every range: one column per axis value, in axis order.

    Ranges that hold other numbers at the same axis value (joined files) are written one
    after the other instead, with columns named ``<port_id>_<axis value>``.
    """
    outputs = load_dataset_outputs(path, dataset_id)
    first = next(iter(outputs.values()))
    if len(outputs) == 1:
        return data_columns(first, None)
    X = np.hstack([d.X for d in outputs.values()])
    axis = np.concatenate([d.axis.values for d in outputs.values()])
    values, at, same = np.unique(axis, return_index=True, return_inverse=True)
    if np.array_equal(X[:, at[same]], X, equal_nan=True):
        if first.axis.p > 1 and first.axis.values[0] > first.axis.values[-1]:
            values, at = values[::-1], at[::-1]
        return data_columns(first.with_X(X[:, at], axis=Axis(values, first.axis.unit)), None)
    columns = data_columns(first, None)  # …, the first range, row_index
    names = [f"{port_id}_{float(v)}" for port_id, d in outputs.items() for v in d.axis.values]
    spectra = [(name, X[:, j]) for j, name in enumerate(names)]
    return [*columns[: -first.axis.p - 1], *spectra, columns[-1]]


_MAX_REPORT_SPECTRA = 12
_MAX_REPORT_AXIS_POINTS = 400
_MAX_REPORT_MARKERS = 20_000  # a figure refuses more than a million


def _decimate_indices(length: int, limit: int) -> NDArray[np.intp]:
    if length <= limit:
        return np.arange(length, dtype=np.intp)
    return np.unique(np.linspace(0, length - 1, limit, dtype=np.intp))


def _spectra_panel(dataset: SpectralDataset) -> dict[str, Any] | None:
    """Lightweight line panel of up to ``_MAX_REPORT_SPECTRA`` representative spectra."""
    if dataset.n_samples == 0 or dataset.n_variables == 0:
        return None
    row_idx = _decimate_indices(dataset.n_samples, _MAX_REPORT_SPECTRA)
    col_idx = _decimate_indices(dataset.n_variables, _MAX_REPORT_AXIS_POINTS)
    x_full = np.asarray(dataset.axis.values[col_idx], dtype=np.float64)
    series: list[dict[str, Any]] = []
    for row in row_idx:
        y_full = np.asarray(dataset.X[int(row), col_idx], dtype=np.float64)
        finite = np.isfinite(x_full) & np.isfinite(y_full)
        if not bool(finite.any()):
            continue
        series.append(
            {
                "x": x_full[finite].tolist(),
                "y": y_full[finite].tolist(),
                "label": str(dataset.sample_ids[int(row)]) if len(row_idx) <= 8 else None,
            }
        )
    if not series:
        return None
    return {
        "kind": "line",
        "series": series,
        "x_label": axis_unit_label(dataset.axis.unit),
        "y_label": dataset.signal_unit or None,
        "invert_x": draws_descending(dataset.axis.unit, dataset.axis.values),
    }


def _scores_panel(table: Mapping[str, NDArray[Any]], evr: Sequence[float]) -> dict[str, Any] | None:
    """PC1 vs PC2 scatter panel for PCA/projection nodes."""
    if "pc_1" not in table or "pc_2" not in table:
        return None
    try:
        x = np.asarray(table["pc_1"], dtype=np.float64)
        y = np.asarray(table["pc_2"], dtype=np.float64)
    except (TypeError, ValueError):
        return None
    if x.ndim != 1 or y.ndim != 1 or x.shape != y.shape:
        return None
    shown = _decimate_indices(x.size, _MAX_REPORT_MARKERS)
    x, y = x[shown], y[shown]
    finite = np.isfinite(x) & np.isfinite(y)
    if not bool(finite.any()):
        return None
    x_label = f"PC 1 ({evr[0] * 100:.1f}%)" if len(evr) >= 1 else "PC 1"
    y_label = f"PC 2 ({evr[1] * 100:.1f}%)" if len(evr) >= 2 else "PC 2"
    return {
        "kind": "scatter",
        "series": [{"x": x[finite].tolist(), "y": y[finite].tolist()}],
        "x_label": x_label,
        "y_label": y_label,
    }


def _coefficients_panel(state: State) -> dict[str, Any] | None:
    """Regression coefficient curves for fitted models (PLS, PCR, Ridge, MLR)."""
    if "axis" not in state.arrays or "coefficients" not in state.arrays:
        return None
    axis = np.asarray(state.arrays["axis"], dtype=np.float64)
    coef = np.asarray(state.arrays["coefficients"], dtype=np.float64)
    if axis.ndim != 1 or axis.size == 0:
        return None
    if coef.ndim == 1:
        coef = coef.reshape(-1, 1)
    if coef.shape[0] != axis.size:
        return None
    col_idx = _decimate_indices(axis.size, _MAX_REPORT_AXIS_POINTS)
    x_full = axis[col_idx]
    raw_names = state.values.get("y_columns") or state.values.get("classes") or []
    names = [str(n) for n in cast("Sequence[Any]", raw_names)]
    series: list[dict[str, Any]] = []
    for j in range(min(coef.shape[1], 4)):
        y_full = coef[col_idx, j]
        finite = np.isfinite(x_full) & np.isfinite(y_full)
        if not bool(finite.any()):
            continue
        series.append(
            {
                "x": x_full[finite].tolist(),
                "y": y_full[finite].tolist(),
                "label": names[j] if j < len(names) else None,
            }
        )
    if not series:
        return None
    unit = str(state.values.get("axis_unit") or "index")
    return {
        "kind": "line",
        "series": series,
        "x_label": axis_unit_label(unit),
        "invert_x": draws_descending(unit, axis),
    }


def _figure_panels(fig: CoreFigureSpec) -> tuple[dict[str, Any], ...]:
    """The panels of a plot made of lines or points, up to ``MAX_PANEL_SERIES`` series each; none
    when a part of it is of another type (bars, boxes, images), so no half picture is shown."""
    if fig.kind == "combined":
        each = [_figure_panels(cast(CoreFigureSpec, item["figure"])) for item in fig.series]
        return tuple(panel for panels in each for panel in panels) if all(each) else ()
    panels: dict[int, dict[str, Any]] = {}
    for item in fig.series:
        if item["type"] not in ("lines", "line", "mean", "points"):
            return ()
        kind = "scatter" if item["type"] == "points" else "line"
        number = int(cast(int, item["panel"]))
        titles = cast("Sequence[str]", fig.subplots.get("titles") or [])
        title = titles[number] if number < len(titles) else fig.title
        panel = panels.setdefault(
            number,
            {
                "kind": kind,
                "series": [],
                "title": title or None,
                "invert_x": bool(fig.encodings.get("x_reversed", False)),
                **_axis_texts(fig),
            },
        )
        if panel["kind"] != kind:
            return ()
        x = np.asarray(item["x"], dtype=np.float64)
        rows = np.atleast_2d(np.asarray(item["y"], dtype=np.float64))
        limit = _MAX_REPORT_AXIS_POINTS if kind == "line" else _MAX_REPORT_MARKERS
        columns = _decimate_indices(x.size, limit)
        for y in rows:
            finite = np.isfinite(x[columns]) & np.isfinite(y[columns])
            if finite.any() and len(panel["series"]) < MAX_PANEL_SERIES:
                shown = {"x": x[columns][finite].tolist(), "y": y[columns][finite].tolist()}
                panel["series"].append({**shown, "label": str(item.get("name") or "") or None})
    return tuple(panel for _, panel in sorted(panels.items()) if panel["series"])


def _axis_texts(fig: CoreFigureSpec) -> dict[str, str | None]:
    """The axis labels: the name of a column, or the unit where the app has a text of its own."""
    found: dict[str, str | None] = {}
    for axis in ("x", "y"):
        label = cast("Mapping[str, Any]", fig.axis_labels.get(axis) or {})
        name, unit = label.get("text"), label.get("unit")
        if label.get("key") == "plot.axis.spectral":
            unit = None if unit == "index" else axis_unit_label(unit)
        found[f"{axis}_label"] = f"{name} ({unit})" if name and unit else name or unit
    return found


def _build_node_summary(
    block_id: str, port_values: Sequence[tuple[Port, object]]
) -> ReportNodeSummary:
    """Build a language-neutral :class:`ReportNodeSummary` from decoded outputs of one node."""
    spectra_ports: list[tuple[Port, SpectralDataset]] = []
    states: list[State] = []
    fold_set: FoldSet | None = None
    core_fig: CoreFigureSpec | None = None
    table_columns: dict[str, NDArray[Any]] | None = None

    for port, val in port_values:
        if isinstance(val, SpectralDataset):
            spectra_ports.append((port, val))
        elif isinstance(val, State):
            states.append(val)
        elif isinstance(val, FoldSet):
            fold_set = val
        elif isinstance(val, CoreFigureSpec):
            core_fig = val
        elif isinstance(val, Mapping) and table_columns is None:
            raw_table = cast("Mapping[str, Any]", val)
            if raw_table:
                table_columns = {str(k): np.asarray(v) for k, v in raw_table.items()}

    n_samples: int | None = None
    n_variables: int | None = None
    axis_unit: str | None = None
    axis_min: float | None = None
    axis_max: float | None = None
    signal_unit: str | None = None
    split_counts: tuple[tuple[str, int], ...] = ()
    y_columns: tuple[str, ...] = ()
    classes: tuple[str, ...] = ()

    if spectra_ports and core_fig is None:  # the rows picked in a plot are not its result
        first = spectra_ports[0][1]
        if len(spectra_ports) > 1:
            split_counts = tuple((p.port_id, d.n_samples) for p, d in spectra_ports)
            n_samples = sum(d.n_samples for _, d in spectra_ports)
        else:
            n_samples = first.n_samples
        n_variables = first.n_variables
        axis_unit = first.axis.unit or None
        if first.axis.p > 0:
            axis_min = float(first.axis.values.min())
            axis_max = float(first.axis.values.max())
        signal_unit = first.signal_unit or None

    n_components: int | None = None
    evr: tuple[float, ...] = ()
    for st in states:
        if "explained_variance_ratio" in st.arrays:
            arr = np.asarray(st.arrays["explained_variance_ratio"], dtype=np.float64).ravel()
            evr = tuple(float(v) for v in arr if np.isfinite(v))
        if "n_components" in st.values:
            n_components = int(cast("int", st.values["n_components"]))
        elif "loadings" in st.arrays:
            loadings = np.asarray(st.arrays["loadings"])
            if loadings.ndim == 2:
                n_components = int(loadings.shape[1])
        if not block_id.startswith("model."):
            continue
        if not y_columns and st.values.get("y_columns"):
            y_columns = tuple(str(c) for c in cast("Sequence[Any]", st.values["y_columns"]))
        if not classes and st.values.get("classes"):
            classes = tuple(str(c) for c in cast("Sequence[Any]", st.values["classes"]))

    evr = evr[:n_components]  # a PCA also stores the variance of components it does not keep

    n_folds: int | None = None
    n_repeats: int | None = None
    if fold_set is not None:
        n_folds = None if split_counts else len({f.fold for f in fold_set.folds})
        n_repeats = len({f.repeat for f in fold_set.folds})
        n_samples = fold_set.n_samples

    if n_samples is None and table_columns and "sample_id" in table_columns:
        n_samples = len(np.unique(table_columns["sample_id"]))

    plot_panels: tuple[Mapping[str, Any], ...] = ()
    plot_kind: Literal["spectra", "scores", "coefficients", "figure", ""] = ""
    if core_fig is not None:
        plot_panels, plot_kind = _figure_panels(core_fig), "figure"
    elif table_columns and (panel := _scores_panel(table_columns, evr)) is not None:
        plot_panels, plot_kind = (panel,), "scores"
    elif states and (panel := next((p for st in states if (p := _coefficients_panel(st))), None)):
        plot_panels, plot_kind = (panel,), "coefficients"
    elif spectra_ports and (panel := _spectra_panel(spectra_ports[0][1])) is not None:
        plot_panels, plot_kind = (panel,), "spectra"

    return ReportNodeSummary(
        block_id=block_id,
        n_samples=n_samples,
        n_variables=n_variables,
        axis_unit=axis_unit,
        axis_min=axis_min,
        axis_max=axis_max,
        signal_unit=signal_unit,
        split_counts=split_counts,
        n_folds=n_folds,
        n_repeats=n_repeats,
        n_components=n_components,
        explained_variance_ratio=evr,
        y_columns=y_columns,
        classes=classes,
        table_columns=table_columns,
        plot_panels=plot_panels,
        plot_kind=plot_kind,
        figure_missing=core_fig is not None and not plot_panels,
    )


def _steps_of(part: dict[str, Any], registry: Registry) -> list[ReportStep]:
    """The report steps of a cut pipeline document in topological order (no data sources)."""
    nodes = cast("list[dict[str, Any]]", part["nodes"])
    edges = cast("list[dict[str, Any]]", part["edges"])
    by_id = {str(node["node_id"]): node for node in nodes}
    graph: dict[str, list[str]] = {node_id: [] for node_id in by_id}
    for edge in edges:
        source, target = str(edge["from_node"]), str(edge["to_node"])
        if source in graph and target in graph:
            graph[target].append(source)
    steps: list[ReportStep] = []
    for node_id in graphlib.TopologicalSorter(graph).static_order():
        item = by_id[node_id]
        block_id = str(item.get("block_id", ""))
        if block_id == DATASET_BLOCK:
            continue
        version = (
            registry.meta(block_id).version
            if block_id in registry
            else str(item.get("block_version", ""))
        )
        steps.append(report_step(item, version))
    return steps


def _packaged_output(doc: dict[str, Any], node_id: str) -> tuple[dict[str, Any], str]:
    """``doc`` for a package of the model ``node_id``, and the dataset output it is trained on.

    A package predicts from one ``Spectra`` (§6.4), so a data node with named outputs (§4.3)
    becomes a plain one whose ``spectra`` is the output in use. ``PackageError`` when the
    model and its cross-validation use several outputs, or one the node does not have.
    """
    blocks = {n["node_id"]: n["block_id"] for n in doc["nodes"]}
    cvs = [
        e["to_node"]
        for e in doc["edges"]
        if e["from_node"] == node_id and blocks.get(e["to_node"]) == CrossValidation.block_id
    ]
    part = cut(doc, [node_id, *cvs])
    sources = {n["node_id"]: n for n in part["nodes"] if n["block_id"] == DATASET_BLOCK}
    if not any(n["params"].get("output_ports") for n in sources.values()):
        return doc, DATASET_PORT
    used = sorted({e["from_port"] for e in part["edges"] if e["from_node"] in sources})
    if len(used) != 1:
        raise PackageError(f"A package takes one output of its dataset, the model uses {', '.join(used)}", "node_id")  # fmt: skip
    [port_id] = used
    try:
        known = all(port_id in dataset_output_ports(n["params"]) for n in sources.values())
    except ParamError as err:
        raise PackageError(f"The data source node cannot be read: {err}", "node_id") from None
    if not known:
        raise PackageError(f"The data source node has no output {port_id}", "node_id")
    nodes = [
        {**n, "params": {k: v for k, v in n["params"].items() if k != "output_ports"}}
        if n["node_id"] in sources
        else n
        for n in part["nodes"]
    ]
    edges = [
        {**e, "from_port": DATASET_PORT} if e["from_node"] in sources else e for e in part["edges"]
    ]
    return {**part, "nodes": nodes, "edges": edges}, port_id


def make_exports_router(session: Session, runs: Runs, exports: Exports) -> APIRouter:
    """Create the ``/projects/{project_id}/exports`` router (DATA_MODEL.md §2.9)."""
    router = APIRouter()

    def _latest_snapshot(project_id: str, pipeline_id: str, node_id: str) -> dict[str, Any] | None:
        """Snapshot of the newest finished run of ``pipeline_id`` with ``node_id`` done."""
        with runs.lock:
            run = next(
                (
                    candidate
                    for candidate in reversed(list(runs.runs.values()))
                    if candidate.project_id == project_id
                    and candidate.pipeline_id == pipeline_id
                    and not candidate.active()
                    and candidate.nodes.get(node_id, {}).get("state") == "done"
                ),
                None,
            )
            return None if run is None else run.snapshot()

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
                columns = _dataset_columns(path, str(dataset_id))
            else:
                value, _ = _result_value(
                    path, project_id, str(result_key), producer, runs, cap_bytes
                )
                columns = data_columns(value, None)
            _write_columns(out_path, columns, fmt)

        return exports.start(project_id, out_path, write)

    def _start_model(project_id: str, body: ExportRequest, out_path: Path) -> dict[str, Any]:
        """Check a model export now (``422`` at the request field), run it in a thread."""
        with session.lock:
            path, project = session.opened(project_id)
            if body.pipeline_id is None or body.pipeline_id not in project.pipelines:
                raise invalid(("body", "pipeline_id"), "Not a pipeline of this project")
            if body.node_id is None:
                raise invalid(("body", "node_id"), "Required for a model export")
            doc = load_pipeline(path / "pipelines" / f"{body.pipeline_id}.vcp.json", upgrade=False).model_dump(mode="json")  # fmt: skip
            try:
                dataset_id = check_exportable(doc, body.node_id)
                doc, port_id = _packaged_output(doc, body.node_id)
            except PackageError as err:
                raise invalid(("body", err.location or "node_id"), str(err)) from None
            if dataset_id not in project.datasets:
                raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset", {"dataset_id": dataset_id})  # fmt: skip
            stored = dataset_id
            if port_id != DATASET_PORT:
                if port_id not in {o["port_id"] for o in checked_info(path, dataset_id)["outputs"]}:
                    raise invalid(("body", "node_id"), f"The dataset has no output {port_id}")
                stored = output_ref(dataset_id, port_id)
            options = body.options
            confidence = options.get("confidence", 0.95)
            if isinstance(confidence, bool):
                raise invalid(("body", "options", "confidence"), "Must be a number, not a boolean")
            if not isinstance(confidence, int | float) or not 0.5 < confidence < 1:
                raise invalid(
                    ("body", "options", "confidence"), "Must be a number above 0.5 and below 1"
                )
            if "seed" in options:
                seed = options["seed"]
                if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0:
                    raise invalid(("body", "options", "seed"), "Must be an integer, 0 or more")
            else:
                snapshot = _latest_snapshot(project_id, body.pipeline_id, body.node_id)
                seed = session.settings.default_seed if snapshot is None else int(snapshot["seed"])
            name = options.get("name", out_path.stem)
            if not isinstance(name, str) or not name:
                raise invalid(("body", "options", "name"), "Must be a non-empty string")
            cores = session.settings.cores_to_use
        spill_root = Path(tempfile.gettempdir())

        def write() -> None:
            data = load_dataset(path, stored)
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

    def _report_part(
        path: Path, project: ProjectFile, doc: dict[str, Any], node: Mapping[str, Any]
    ) -> _ReportPart | str:
        """The current output of ``node`` for a report (``Results`` or any finished node's
        stored outputs), or why it has none. The caller holds ``session.lock``."""
        node_id, pipeline_id = str(node["node_id"]), str(doc["pipeline_id"])
        settings = session.settings
        cap_bytes = settings.cache_cap_bytes
        snapshot = _latest_snapshot(project.project_id, pipeline_id, node_id)
        seed = settings.default_seed if snapshot is None else int(snapshot["seed"])
        state, record = runs.node_view(project, doc, node_id, cap_bytes, seed)
        if state != "done" or record is None:
            return "Run the pipeline first: this node has no up-to-date results"
        if snapshot is None:
            return "No finished run of this node"

        result_key = next((p.result_key for p in record.ports if p.port_type == "Results"), None)
        with runs.lock:
            results_producer = (
                runs.records.producers.get((project.project_id, result_key))
                if result_key is not None
                else None
            )
            port_producers: list[tuple[Port, str, Producer]] = [
                (port, port.result_key, prod)
                for port in record.ports
                if port.result_key is not None
                and (prod := runs.records.producers.get((project.project_id, port.result_key)))
                is not None
            ]
        is_results = result_key is not None and results_producer is not None
        if not is_results and not port_producers:
            return "This node has no stored output"

        part = cut(doc, [node_id])
        datasets: list[ReportDataset] = []
        for item in cast("list[dict[str, Any]]", part["nodes"]):
            if item.get("block_id") != DATASET_BLOCK:
                continue
            params = cast("Mapping[str, Any]", item.get("params", {}))
            dataset_id = str(params.get("dataset_id", ""))
            info = checked_info(path, dataset_id)
            datasets.append(
                ReportDataset(
                    node_id=str(item["node_id"]),
                    dataset_id=dataset_id,
                    name=str(info["name"]),
                    n_samples=int(cast(int, info["n_samples"])),
                    result_key=str(info["result_key"]),
                )
            )
        steps = _steps_of(part, runs.registry)
        report_run = ReportRun(
            run_id=str(snapshot["run_id"]),
            seed=int(cast(int, snapshot["seed"])),
            started_at=cast("str | None", snapshot["started_at"]),
            finished_at=cast("str | None", snapshot["finished_at"]),
            cores_used=int(cast(int, snapshot["cores_used"])),
        )
        generated_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        block_id = str(node.get("block_id", ""))

        def load() -> ReportSource:
            if is_results:
                assert result_key is not None
                assert results_producer is not None
                value, warned = _result_value(
                    path, project.project_id, result_key, results_producer, runs, cap_bytes
                )
                if not isinstance(value, Results):
                    raise ValueError(f"Result {result_key} of node {node_id} is not Results")
                return ReportSource(
                    project_name=project.name,
                    pipeline_id=pipeline_id,
                    pipeline_name=str(doc["name"]),
                    revision=int(cast(int, snapshot["revision"])),  # the run's, not the file's now
                    node_id=node_id,
                    node_label=str(node.get("label") or ""),
                    results=value,
                    steps=steps,
                    datasets=datasets,
                    run=report_run,
                    versions=_versions(),
                    generated_at=generated_at,
                    warnings=warned,
                )

            decoded: list[tuple[Port, object]] = []
            warned_all: list[Warning] = []
            for port, key, prod in port_producers:
                val, w = _result_value(path, project.project_id, key, prod, runs, cap_bytes)
                decoded.append((port, val))
                warned_all.extend(w)
            node_summary = _build_node_summary(block_id, decoded)
            return ReportSource(
                project_name=project.name,
                pipeline_id=pipeline_id,
                pipeline_name=str(doc["name"]),
                revision=int(cast(int, snapshot["revision"])),
                node_id=node_id,
                node_label=str(node.get("label") or ""),
                results=None,
                steps=steps,
                datasets=datasets,
                run=report_run,
                versions=_versions(),
                generated_at=generated_at,
                warnings=tuple(warned_all),
                node_summary=node_summary,
            )

        node_ids = frozenset(str(n["node_id"]) for n in part["nodes"])
        return _ReportPart(
            node_id=node_id,
            is_results=is_results,
            node_ids=node_ids,
            keys=reference_keys(doc, node_id, runs.registry),
            load=load,
        )

    def _report(
        project_id: str, body: ExportRequest | ReportPreviewRequest
    ) -> tuple[Callable[[], list[ReportSource]], list[str], ReportOptions]:
        """What a report request covers: the results (read when called), their bibliography and
        the options; ``422`` at the request field when it covers nothing (:class:`_NoResults`
        when the request is good but none of its blocks has results).

        Without ``options.scope`` it is the output of ``node_id`` alone. A ``project`` or
        ``pipeline`` takes every up-to-date ``Results`` node plus any finished leaf node not
        already covered by a ``Results`` node, that of ``node_id`` first; chosen blocks must
        each be part of an up-to-date finished output of the pipeline.
        """
        with session.lock:
            path, project = session.opened(project_id)
            try:
                options = ReportOptions.model_validate(body.options)
            except ValidationError as err:
                first = err.errors()[0]
                raise invalid(("body", "options", *first["loc"]), first["msg"]) from None
            one_result = "scope" not in options.model_fields_set
            pipeline_ids = [] if body.pipeline_id is None else [body.pipeline_id]
            if options.scope == "project":
                pipeline_ids += [p for p in project.pipelines if p != body.pipeline_id]
            elif body.pipeline_id is None:
                raise invalid(("body", "pipeline_id"), "Not a pipeline of this project")
            if body.pipeline_id is not None and body.pipeline_id not in project.pipelines:
                raise invalid(("body", "pipeline_id"), "Not a pipeline of this project")

            single = options.scope == "single_block"
            wanted = set(options.node_ids) if options.scope == "selected_blocks" else set[str]()
            if single:
                wanted = {options.node_id or ""}
            parts: list[_ReportPart] = []
            known: set[str] = set()
            named = False
            refusal: RequestValidationError | None = None
            for pipeline_id in pipeline_ids:
                file = path / "pipelines" / f"{pipeline_id}.vcp.json"
                doc = load_pipeline(file, upgrade=False).model_dump(mode="json")
                nodes = cast("list[dict[str, Any]]", doc["nodes"])
                known.update(str(n["node_id"]) for n in nodes)
                has_outgoing = {
                    str(e["from_node"]) for e in cast("list[dict[str, Any]]", doc["edges"])
                }
                pipe_parts: list[_ReportPart] = []
                for node in sorted(nodes, key=lambda n: n["node_id"] != body.node_id):
                    nid = str(node["node_id"])
                    is_named = pipeline_id == body.pipeline_id and nid == body.node_id
                    named = named or is_named
                    if one_result and not is_named:
                        continue
                    if (
                        not one_result
                        and node.get("block_id") == DATASET_BLOCK
                        and nid in has_outgoing
                        and not is_named
                        and nid not in wanted
                    ):
                        continue
                    part = _report_part(path, project, doc, node)
                    if not isinstance(part, str):
                        pipe_parts.append(part)
                    elif is_named and not options.selects_blocks:
                        refusal = invalid(("body", "node_id"), part)
                if one_result:
                    parts.extend(pipe_parts)
                else:
                    results_parts = [p for p in pipe_parts if p.is_results]
                    other_parts = [p for p in pipe_parts if not p.is_results]
                    results_covered: set[str] = {nid for p in results_parts for nid in p.node_ids}
                    kept = list(results_parts)
                    for candidate in other_parts:
                        nid = candidate.node_id
                        before = any(p.node_id != nid and nid in p.node_ids for p in other_parts)
                        if nid in wanted or not (before or nid in results_covered):
                            kept.append(candidate)
                    kept.sort(key=lambda p: p.node_id != body.node_id)
                    parts.extend(kept)
            if not named and (one_result or body.node_id is not None):
                raise invalid(("body", "node_id"), "Unknown node of this pipeline")
            if missing := sorted(wanted.difference(*(part.node_ids for part in parts))):
                refusal = invalid(
                    ("body", "options", "node_id" if single else "node_ids"),
                    f"Run the pipeline first: no up-to-date results with {', '.join(missing)}",
                )
                if not wanted <= known:
                    raise refusal
            if refusal is None and not parts:
                refusal = invalid(
                    ("body", "options", "scope"), "Run a pipeline first: no up-to-date results"
                )
            if refusal is not None:
                raise refusal if parts else _NoResults(refusal, project.name, options)
        keys = list(dict.fromkeys(key for part in parts for key in part.keys))
        return lambda: [part.load() for part in parts], keys, options

    def _start_report(project_id: str, body: ExportRequest, out_path: Path) -> dict[str, Any]:
        """Check a report export now (``422`` at the request field), write it in a thread."""
        load, keys, options = _report(project_id, body)
        fmt = cast(ReportFormat, body.format)

        def write() -> None:
            write_report(load(), keys, options, fmt, out_path)

        return exports.start(project_id, out_path, write)

    def _start_python(project_id: str, body: ExportRequest, out_path: Path) -> dict[str, Any]:
        """Check a Python export now (``422`` at the request field), write it in a thread."""
        with session.lock:
            path, project = session.opened(project_id)
            if body.pipeline_id is None or body.pipeline_id not in project.pipelines:
                raise invalid(("body", "pipeline_id"), "Not a pipeline of this project")
            stored = load_pipeline(
                path / "pipelines" / f"{body.pipeline_id}.vcp.json", upgrade=False
            )
            doc = stored.model_dump(mode="json")
            try:
                options = PythonOptions.model_validate(body.options)
            except ValidationError as err:
                first = err.errors()[0]
                raise invalid(("body", "options", *first["loc"]), first["msg"]) from None
            settings = session.settings
            seed = settings.default_seed if options.seed is None else options.seed
            versions = _versions()
            pipeline_name = stored.name
            pipeline_id = stored.pipeline_id
            revision = stored.revision
        project_dir = path

        def write() -> None:
            script = render_script(
                doc,
                project_dir=project_dir,
                seed=seed,
                versions=versions,
                pipeline_name=pipeline_name,
                pipeline_id=pipeline_id,
                revision=revision,
            )
            write_atomic(out_path, script.encode("utf-8"))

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
        report = body.kind == "report" and body.format in REPORT_SUFFIXES
        python = (body.kind, body.format) == ("python", "py")
        if (
            not model
            and not data
            and not figure
            and not report
            and not python
            and (body.kind, body.format) != ("project", "vcz")
        ):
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
        out_path = usable_path(raw_out, "output_path")
        if (
            model and out_path.suffix.lower() != ".vcm"
        ):  # a package may sit in models/, never over a project file
            raise invalid(("body", "output_path"), "A model package file ends in .vcm")
        if data and out_path.suffix.lower() != f".{body.format}":
            raise invalid(("body", "output_path"), "A data export ends in .csv or .xlsx")
        if report and out_path.suffix.lower() not in REPORT_SUFFIXES[body.format]:
            raise invalid(("body", "output_path"), f"A report export ends in .{body.format}")
        if python and out_path.suffix.lower() != ".py":
            raise invalid(("body", "output_path"), "A Python export ends in .py")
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
        if report:
            return _start_report(project_id, body, out_path)
        if python:
            return _start_python(project_id, body, out_path)
        include_cache = body.options.get("include_cache", False)
        if not isinstance(include_cache, bool):  # R103 (c): bool("false") is True
            raise invalid(("body", "options", "include_cache"), "Must be true or false")
        return exports.start_project_vcz(
            project_id, project_dir, out_path, include_cache=include_cache
        )

    @router.post("/projects/{project_id}/exports/preview", **documented(ReportPreview))
    def preview_report(project_id: str, body: ReportPreviewRequest) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        try:
            load, keys, options = _report(project_id, body)
        except _NoResults as none:  # the dialog opens before the first run: say what to do
            now = datetime.now(UTC).isoformat()
            return {"html": render_empty_preview(none.project_name, now, none.options)}
        return {"html": render_preview(load(), keys, options, body.format)}

    @router.get(
        "/projects/{project_id}/exports/{export_id}",
        **documented(ExportStatus),
    )
    def get_export(project_id: str, export_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            session.opened(project_id)
        return exports.get(project_id, export_id)

    return router
