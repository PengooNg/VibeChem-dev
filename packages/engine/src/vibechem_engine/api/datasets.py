# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/datasets.py
"""Two-step import and dataset routes (DATA_MODEL.md §2.5).

``POST …/imports`` reads the files with the core readers (``read_files``: format
detection, multi-file concatenation, suggested roles) and keeps the table in the
session; ``POST …/imports/{import_id}/commit`` applies the confirmed roles, refuses
infinite X or Y (``DATASET_VALUES_NOT_FINITE``, R74) and writes ``data/<dataset_id>/``
(``project.datasets``). Datasets are listed, read and deleted (``DATASET_IN_USE`` when a
pipeline's ``data.dataset`` node names it, unless ``?force=true``).

Files are read by an :class:`ImportJob` in its own thread, and datasets are built and
written without a lock, so an import never stalls another route (A1, F-01). Large files are
read in a process of their own (:func:`_read_apart`): the reader's long C calls keep the
interpreter lock, and one small request waits for several of them. Work whose
project was closed meanwhile is dropped. ``POST …/imports`` waits for its job;
``POST …/imports/jobs`` answers at once, and the job is polled and cancelled by its id.
"""

from __future__ import annotations

import json
import logging
import math
import re
import shutil
import tempfile
import threading
import time
import unicodedata
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import CancelledError, Future, InvalidStateError
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType
from typing import Annotated, Any, Literal

import numpy as np
from fastapi import APIRouter, Response
from fastapi.exceptions import RequestValidationError
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from vibechem_core.blocks.data.dataset import DATASET_PORT, RESERVED_PORTS
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import ErrorParam, VibeChemError
from vibechem_core.io import TableImport, merge_metadata, read_files
from vibechem_engine.api.errors import (
    ENGINE_INTERNAL_ERROR,
    _coded,  # pyright: ignore[reportPrivateUsage]
    _invalid,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_engine.api.models import (
    ColumnType,
    DatasetInfo,
    DatasetList,
    ImportJobStatus,
    ImportPreview,
    MergedDataset,
    documented,
)
from vibechem_engine.api.projects import Session, absolute, invalid
from vibechem_engine.errors import ApiError
from vibechem_engine.executor import ProcessExecutor
from vibechem_engine.formats import load_pipeline
from vibechem_engine.formats._files import file_sha256
from vibechem_engine.ids import new_id
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.project import not_writable
from vibechem_engine.project.datasets import (
    DATASET_IN_USE,
    DATASET_NOT_FOUND,
    DATASET_VALUES_NOT_FINITE,
    DatasetDamaged,
    Range,
    damaged,
    dataset_info,
    load_dataset_outputs,
    save_dataset,
)

__all__ = [
    "IMPORT_NOT_FOUND",
    "PREVIEW_ROWS",
    "Commit",
    "ImportJob",
    "Inspect",
    "checked_info",
    "make_datasets_router",
]

_log = logging.getLogger(__name__)

IMPORT_NOT_FOUND = "IMPORT_NOT_FOUND"
PREVIEW_ROWS = 20
"""Rows of ``preview_rows`` in the inspect response."""
_APART_BYTES = 4 * 1024 * 1024
"""Files of this size together are read in their own process, which takes 0.3 s to start; smaller
ones stall a request for some 30 ms at most."""
_APART_BYTES_EXCEL = 24 * 1024 * 1024
"""The same for Excel files. They take three times as long to read as text of that size and are
near the 2 s an import may take, so the start has to be worth it: 19 MB stall a request for 0.16 s."""
_PENDING_SOURCES = 4
"""Tables read but not committed stay in memory for this many sources (the same files): a source
and not a table, as the import window holds one table per chosen sheet of a workbook."""
_PENDING_TTL_S = 30 * 60.0
"""Tables of a source nobody read or tried to commit for this long are dropped."""
_CATEGORY_MAX_UNIQUE = 0.7  # a text column with more distinct values per value is plain text


class Inspect(BaseModel):
    """``POST …/imports`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    paths: Annotated[list[Annotated[str, Field(min_length=1)]], Field(min_length=1)]
    format_hint: Literal[
        "auto", "csv", "tsv", "xlsx", "jcamp", "spc", "spa", "perkinelmer", "wdf", "opus"
    ] = "auto"
    sheet: str | None = None
    # one character that can separate cells: not a line end or the quote mark
    delimiter: Annotated[str, Field(pattern=r'^[^\r\n"]$')] | None = None
    encoding: Annotated[str, Field(min_length=1)] | None = None
    decimal: Literal[".", ","] | None = None
    orientation: Literal["auto", "rows", "columns"] = "auto"
    header_row: Annotated[int, Field(ge=1)] | None = None
    combine: Literal["stack", "join"] = "stack"
    join_column: str | None = None
    normalize_numeric_ids: bool = False

    def options(self) -> dict[str, Any]:
        """The keyword arguments of ``read_files``."""
        return self.model_dump(exclude={"paths", "format_hint"})


class SpectralRange(BaseModel):
    """``roles.spectral_columns`` of the commit body."""

    model_config = ConfigDict(extra="forbid", strict=True, populate_by_name=True)
    first: Annotated[str, Field(alias="from")]
    to: str


class NamedRange(SpectralRange):
    """One of ``roles.ranges``: a run of numeric columns that becomes an output."""

    name: Annotated[str, Field(min_length=1)]
    role: Literal["features"] = "features"


class Roles(BaseModel):
    """``roles`` of the commit body. ``ranges`` may overlap each other and, when given,
    define the outputs of the dataset; else ``spectral_columns`` is its one range.
    ``factors`` and ``info`` are added to ``metadata``."""

    model_config = ConfigDict(extra="forbid", strict=True)
    sample_id: str | None
    group_id: str | None
    y: list[str]
    class_label: str | None
    metadata: list[str]
    factors: list[str] = Field(default_factory=list[str])
    info: list[str] = Field(default_factory=list[str])
    spectral_columns: SpectralRange | None = None
    ranges: list[NamedRange] | None = None
    axis_unit: AxisUnit = "index"
    signal_unit: Annotated[str, Field(min_length=1)] = "arbitrary"

    def all_metadata(self) -> list[str]:
        """``metadata``, then the ``factors`` and ``info`` it does not name."""
        return list(dict.fromkeys([*self.metadata, *self.factors, *self.info]))


class Commit(BaseModel):
    """``POST …/imports/{import_id}/commit`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Annotated[str, Field(min_length=1)]
    roles: Roles
    column_types: dict[str, ColumnType] = Field(default_factory=dict[str, ColumnType])
    # shortcut: no interpolation yet, only null; add the target axis with the interpolation step.
    interpolate_to: None = None


class MergeOptions(BaseModel):
    """``options`` of the metadata-merge body (§2.5)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    sample_id: str | None = None
    metadata: list[str] | None = None
    normalize_numeric_ids: bool = False


class MergeMetadata(BaseModel):
    """``POST …/datasets/{dataset_id}/metadata`` body (§2.5)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    paths: Annotated[list[Annotated[str, Field(min_length=1)]], Field(min_length=1)]
    format_hint: Literal[
        "auto", "csv", "tsv", "xlsx", "jcamp", "spc", "spa", "perkinelmer", "wdf", "opus"
    ] = "auto"
    name: Annotated[str, Field(min_length=1)]
    options: MergeOptions = MergeOptions()


@dataclass(frozen=True)
class _Pending:
    project_id: str
    table: TableImport
    source_files: list[dict[str, str]]
    kept_at: float = field(default_factory=time.monotonic)


def _cell(value: Any) -> str:
    # numeric columns lost their text at read: 12.0 is written back as "12"
    if isinstance(value, float):
        if math.isnan(value):
            return ""
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    return str(value)


def _is_large(paths: Sequence[Path]) -> bool:
    """Whether the files are read in their own process."""
    excel = all(path.suffix.lower() in (".xlsx", ".xlsm") for path in paths)
    try:
        size = sum(path.stat().st_size for path in paths)
    except OSError:  # the reader reports it
        return False
    return size >= (_APART_BYTES_EXCEL if excel else _APART_BYTES)


def _read_apart(
    paths: Sequence[Path],
    format_hint: str,
    options: Mapping[str, Any],
    stopped: Future[Any],
) -> TableImport:
    """``read_files`` in a process of its own; ``CancelledError``, and the process is killed, as
    soon as ``stopped`` is cancelled."""

    # A local function goes to the worker by value: by name, the worker would first import this
    # module with the whole API, which takes longer than reading the files.
    def read(paths: list[Path], format_hint: str, options: dict[str, Any]) -> dict[str, Any]:
        from dataclasses import fields  # noqa: PLC0415

        import numpy as np  # noqa: PLC0415

        from vibechem_core.io import read_files  # noqa: PLC0415

        table = read_files(paths, format_hint, **options)
        found = {field.name: getattr(table, field.name) for field in fields(table)}
        # The numbers as one array: a thousand small ones take 0.1 s to send
        numbers = [values for values in table.columns.values() if values.dtype.kind == "f"]
        found["columns"] = {
            name: None if values.dtype.kind == "f" else values
            for name, values in table.columns.items()
        }
        return {**found, "numbers": np.stack(numbers) if numbers else None}

    wake = threading.Event()
    with ProcessExecutor(1, Path(tempfile.gettempdir())) as pool:  # nothing is shared as a file
        reading = pool.submit(read, list(paths), format_hint, dict(options))
        reading.add_done_callback(lambda _: wake.set())
        stopped.add_done_callback(lambda _: wake.set())
        wake.wait()
        if stopped.cancelled():
            raise CancelledError  # leaving the pool with an error kills its worker
        found = reading.result()
    matrix = found.pop("numbers")
    numbers = iter(() if matrix is None else matrix)
    columns: dict[str, NDArray[Any]] = {
        name: next(numbers) if values is None else values
        for name, values in found.pop("columns").items()
    }
    for values in columns.values():
        values.flags.writeable = False  # as the reader left them; pickling drops the flag
    return TableImport(columns=MappingProxyType(columns), **found)


class ImportJob:
    """Reads the files of one import in a thread: the table, then each file's SHA-256.

    ``done`` of ``total`` steps are finished (the table is one step, each hash another).
    :meth:`cancel` ends the job at once for whoever waits in :meth:`result`; the thread
    stops at the next step (large files: at once) and what it read is dropped. :meth:`release`
    lets go of the result.
    """

    # shortcut: reading the table is one step, however many files it has; count files when
    # core read_files can report them.

    def __init__(self, paths: Sequence[Path], format_hint: str, **options: Any) -> None:
        """``options``: further keyword arguments of ``read_files``."""
        self.import_id = new_id("imp")
        self.done, self.total = 0, 1 + len(paths)
        self._paths, self._format_hint, self._options = paths, format_hint, options
        self._future: Future[tuple[TableImport, list[dict[str, str]]]] = Future()
        self._thread = threading.Thread(
            target=self._work, name=f"vibechem-{self.import_id}", daemon=True
        )

    def start(self) -> None:
        self._thread.start()

    def join(self, timeout: float | None = None) -> None:
        """Wait for the thread (after :meth:`cancel` it may outlive the job)."""
        self._thread.join(timeout)

    def cancel(self) -> None:
        self._future.cancel()

    def result(self) -> tuple[TableImport, list[dict[str, str]]]:
        """The table and its ``source_files``, once read; ``CancelledError`` if cancelled."""
        return self._future.result()

    def release(self) -> None:
        """Drop the result of an ended job: a table can be large, and a job outlives its use."""
        ended: Future[tuple[TableImport, list[dict[str, str]]]] = Future()
        ended.cancel()  # first: a thread that still reads must never see it open
        self._future = ended

    def on_end(self, callback: Callable[[], None]) -> None:
        """Call ``callback`` once :meth:`result` no longer waits, in the thread that ends
        the job (the one that calls :meth:`cancel`, for a cancelled job)."""
        self._future.add_done_callback(lambda _: callback())

    def _work(self) -> None:
        try:
            if _is_large(self._paths):
                table = _read_apart(self._paths, self._format_hint, self._options, self._future)
            else:
                table = read_files(self._paths, self._format_hint, **self._options)
            self.done += 1
            source_files: list[dict[str, str]] = []
            for path in self._paths:
                if self._future.cancelled():
                    return
                source_files.append({"path": path.as_posix(), "sha256": file_sha256(path)})
                self.done += 1
        except BaseException as exc:  # noqa: BLE001  (raised again by result(), in the request)
            self._end(exc)
        else:
            self._end((table, source_files))

    def _end(self, value: tuple[TableImport, list[dict[str, str]]] | BaseException) -> None:
        try:
            if isinstance(value, BaseException):
                self._future.set_exception(value)
            else:
                self._future.set_result(value)
        except InvalidStateError:
            pass  # cancelled meanwhile: nobody waits for it


@dataclass
class _JobState:
    """A background import as ``GET …/imports/jobs/{import_id}`` shows it; changed only under
    the engine lock."""

    project_id: str
    job: ImportJob
    started: float
    status: Literal["reading", "done", "failed", "cancelled"] = "reading"
    elapsed_s: float = 0.0
    preview: dict[str, Any] | None = None
    error: dict[str, Any] | None = None

    def end(self, status: Literal["done", "failed", "cancelled"]) -> None:
        if self.status == "reading":
            self.elapsed_s = time.monotonic() - self.started
        self.status = status

    def to_dict(self) -> dict[str, Any]:
        reading = self.status == "reading"
        elapsed = time.monotonic() - self.started if reading else self.elapsed_s
        return {
            "import_id": self.job.import_id,
            "status": self.status,
            "done": self.job.done,
            "total": self.job.total,
            "elapsed_s": round(elapsed, 3),
            "preview": self.preview,
            "error": self.error,
        }


def _refused(exc: OSError | ValueError) -> RequestValidationError:
    """``REQUEST_INVALID`` for a file that cannot be opened or an option that does not fit it."""
    if isinstance(exc, OSError):
        return invalid(("body", "paths"), f"Cannot read {exc.filename}: {exc.strerror}")
    return invalid(("body",), str(exc))


def _problem(exc: BaseException) -> dict[str, Any]:
    """The problem body the blocking import route answers when reading raises ``exc``."""
    request: Any = None  # the handlers do not use it
    if isinstance(exc, VibeChemError):
        response = _coded(request, exc)
    elif isinstance(exc, OSError | ValueError):
        response = _invalid(request, _refused(exc))
    else:
        trace_id = new_id("tr")
        _log.error("import failed (%s)", trace_id, exc_info=exc)
        internal = ApiError(
            500, ENGINE_INTERNAL_ERROR, "Engine error", extra={"trace_id": trace_id}
        )
        response = _coded(request, internal)
    return dict(json.loads(bytes(response.body)))


def _is_date(value: str) -> bool:
    try:
        datetime.fromisoformat(value)
    except ValueError:
        return False
    return True


def _column_stat(name: str, values: NDArray[Any], *, is_id: bool) -> dict[str, Any]:
    """One ``column_stats`` item; NaN and empty cells are missing."""
    number = values.dtype.kind == "f"
    filled = values[~np.isnan(values)] if number else values[values != ""]
    unique, counts = np.unique(filled, return_counts=True)
    repeated = int((counts > 1).sum())
    words: list[str] = [] if number else unique.tolist()
    if number:
        kind = "number"
    elif is_id or not words:
        kind = "text"
    elif {w.lower() for w in words} <= {"true", "false"}:
        kind = "boolean"
    elif all(map(_is_date, words)):
        kind = "date"
    else:
        kind = "category" if len(words) <= _CATEGORY_MAX_UNIQUE * len(filled) else "text"
    n_missing = len(values) - len(filled)
    has_range = number and len(unique) > 0
    return {
        "name": name,
        "inferred_type": kind,
        "n_missing": n_missing,
        "pct_missing": 100.0 * n_missing / len(values) if len(values) else 0.0,
        "n_unique": len(unique),
        "min": float(unique[0]) if has_range else None,
        "max": float(unique[-1]) if has_range else None,
        "duplicate_count": repeated,
        "problems": ["duplicate_ids"] if is_id and repeated else [],
    }


def _preview(import_id: str, table: TableImport) -> dict[str, Any]:
    """The §2.5 ``ImportPreview``."""
    columns = list(table.columns.values())
    sample_id = table.suggested_roles["sample_id"]
    return {
        "import_id": import_id,
        "detected_format": table.detected_format,
        "n_rows": table.n_rows,
        "n_columns": table.n_columns,
        "columns": list(table.columns),
        "preview_rows": [
            [_cell(c[i].item()) for c in columns] for i in range(min(PREVIEW_ROWS, table.n_rows))
        ],
        "suggested_roles": table.suggested_roles,
        "warnings": list(table.warnings),
        "needs_interpolation": table.needs_interpolation,
        "sheets": list(table.sheets),
        "sheet": table.sheet,
        "encoding": table.encoding,
        "delimiter": table.delimiter,
        "decimal": table.decimal,
        "orientation": table.orientation,
        "orientation_reason": table.orientation_reason,
        "title_rows": list(table.title_rows),
        "column_stats": [
            _column_stat(name, values, is_id=name == sample_id)
            for name, values in table.columns.items()
        ],
    }


def _numeric(table: TableImport, name: str) -> bool:
    return table.columns[name].dtype.kind == "f"


def _run(table: TableImport, run: SpectralRange, field_name: str) -> list[str]:
    """The columns of ``run``; ``REQUEST_INVALID`` at ``body.roles.<field_name>`` otherwise."""
    names = list(table.columns)
    for column in (run.first, run.to):
        if column not in table.columns:
            raise invalid(("body", "roles", field_name), f"No column {column!r}")
    columns = names[names.index(run.first) : names.index(run.to) + 1]
    if not columns or not all(_numeric(table, c) for c in columns):
        raise invalid(
            ("body", "roles", field_name),
            "from and to must bound a run of numeric columns in file order",
        )
    return columns


def _check_roles(table: TableImport, roles: Roles) -> list[list[str]]:
    """The column names of each range; ``REQUEST_INVALID`` at ``body.roles.<field>`` otherwise."""
    singles = {"sample_id": roles.sample_id, "group_id": roles.group_id,
               "class_label": roles.class_label}  # fmt: skip
    named: list[tuple[str, str]] = [(f, c) for f, c in singles.items() if c is not None]
    named += [("y", c) for c in roles.y] + [("metadata", c) for c in roles.metadata]
    marks = [("factors", c) for c in roles.factors] + [("info", c) for c in roles.info]
    for field_name, column in named + marks:
        if column not in table.columns:
            raise invalid(("body", "roles", field_name), f"No column {column!r}")
    if roles.ranges:
        spectral = [_run(table, run, "ranges") for run in roles.ranges]
    elif roles.spectral_columns is not None:
        spectral = [_run(table, roles.spectral_columns, "spectral_columns")]
    else:
        raise invalid(("body", "roles", "ranges"), "Name ranges or spectral_columns")
    # ranges may share columns with each other, with no other role
    used = [c for _, c in named]
    used += {c for _, c in marks} - set(roles.metadata)
    used += {c for columns in spectral for c in columns}
    if len(set(used)) != len(used):
        raise invalid(("body", "roles"), "A column has more than one role")
    for column in roles.y:
        if not _numeric(table, column):
            raise invalid(("body", "roles", "y"), f"Column {column!r} is not numeric")
    return spectral


def _check_column_types(table: TableImport, column_types: Mapping[str, str]) -> None:
    """``REQUEST_INVALID`` at ``body.column_types.<name>`` for a column not in the table."""
    for column in column_types:
        if column not in table.columns:
            raise invalid(("body", "column_types", column), f"No column {column!r}")


def _port_ids(ranges: Sequence[NamedRange]) -> list[str]:
    """A different snake_case output port id for each range, made from its name; one range
    alone is the block's default output."""
    if len(ranges) == 1:
        return [DATASET_PORT]
    found: list[str] = []
    for i, named in enumerate(ranges):
        name = re.sub(r"[\u2010-\u2015\u2212-]", "_", named.name)  # dashes ASCII does not have
        plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
        base = re.sub(r"[^a-z0-9]+", "_", plain.lower()).strip("_") or str(i + 1)
        if base[0].isdigit() or base in {DATASET_PORT, *RESERVED_PORTS}:
            base = f"range_{base}"
        port_id, k = base, 2
        while port_id in found:
            port_id, k = f"{base}_{k}", k + 1
        found.append(port_id)
    return found


def _infinite(role: str, columns: list[str], values: NDArray[np.float64]) -> ApiError | None:
    bad = np.isinf(values)
    if not bad.any():
        return None
    column = columns[int(np.flatnonzero(bad.any(axis=0))[0])]
    return ApiError(
        422,
        DATASET_VALUES_NOT_FINITE,
        "Infinite values",
        {"role": role, "count": int(bad.sum()), "column": column},
    )


def _spectral_axis(columns: list[str], unit: AxisUnit) -> Axis:
    """The range's axis from numeric headers, else 1..n when the headers are names."""
    try:
        values = [float(c) for c in columns]
    except ValueError:
        return Axis(np.arange(1, len(columns) + 1, dtype=float), "index")
    return Axis(values, unit)


def _dataset(
    table: TableImport,
    roles: Roles,
    dataset_id: str,
    column_types: Mapping[str, str] | None = None,
) -> tuple[SpectralDataset, dict[str, Range], list[dict[str, Any]]]:
    """The dataset with its first range, the further ranges by port id, and ``outputs``."""
    spectral = _check_roles(table, roles)
    column_types = column_types or {}
    _check_column_types(table, column_types)
    matrices = [
        np.column_stack([table.columns[c] for c in columns]).astype(np.float64)
        for columns in spectral
    ]
    y = np.column_stack([table.columns[c] for c in roles.y]).astype(np.float64) if roles.y else None
    # N1: empty cells are allowed in X (Quan 2026-12-14; data.impute and data.interpolate fill
    # them) and in y (Quan 2026-12-25; data.select leaves the rows out), +/-inf in neither.
    checks = [_infinite("X", c, X) for c, X in zip(spectral, matrices, strict=True)]
    if y is not None:
        checks.append(_infinite("y", roles.y, y))
    for error in checks:
        if error is not None:
            raise error

    def text(column: str | None) -> list[str] | None:
        return None if column is None else [_cell(v) for v in table.columns[column].tolist()]

    n = table.n_rows
    try:
        axes = [_spectral_axis(columns, roles.axis_unit) for columns in spectral]
        data = SpectralDataset(
            matrices[0],
            axes[0],
            signal_unit=roles.signal_unit,
            sample_ids=text(roles.sample_id) or [f"s{i + 1}" for i in range(n)],
            row_index=np.arange(n),
            source_id=dataset_id,
            group_ids=text(roles.group_id),
            y=y,
            y_columns=roles.y,
            y_units=[""] * len(roles.y),
            classes=text(roles.class_label),
            class_column=roles.class_label,
            metadata={c: table.columns[c] for c in roles.all_metadata()} or None,
            column_types=column_types,
        )
    except ValueError as exc:  # e.g. repeated sample IDs, an axis that is not monotonic
        raise invalid(("body", "roles"), str(exc)) from exc
    names = [run.name for run in roles.ranges] if roles.ranges else [DATASET_PORT]
    ports = _port_ids(roles.ranges) if roles.ranges else [DATASET_PORT]
    outputs = [
        {"port_id": port_id, "name": name, "n_variables": axis.p, "axis": _axis(axis)}
        for port_id, name, axis in zip(ports, names, axes, strict=True)
    ]
    ranges = dict(zip(ports, zip(matrices, axes, strict=True), strict=True))
    del ranges[ports[0]]
    return data, ranges, outputs


def _axis(axis: Axis) -> dict[str, Any]:
    lo, hi, p = float(axis.values.min()), float(axis.values.max()), axis.p
    return {"unit": axis.unit, "min": lo, "max": hi, "step": (hi - lo) / (p - 1) if p > 1 else 0.0}


def _info(
    data: SpectralDataset,
    body: Commit,
    source_files: list[dict[str, str]],
    outputs: list[dict[str, Any]],
) -> dict[str, Any]:
    groups = set(data.group_ids or ())
    return {
        "dataset_id": data.source_id,
        "name": body.name,
        "n_samples": data.n_samples,
        "n_variables": data.n_variables,
        "axis": _axis(data.axis),
        "signal_unit": data.signal_unit,
        "y_columns": list(data.y_columns),
        "class_columns": [] if data.class_column is None else [data.class_column],
        "metadata_columns": list(data.metadata or {}),
        "factor_columns": list(dict.fromkeys(body.roles.factors)),
        "info_columns": list(dict.fromkeys(body.roles.info)),
        "column_types": dict(data.column_types),
        "outputs": outputs,
        "has_groups": data.group_ids is not None,
        "n_groups": len(groups),
        "source_files": source_files,
        "created_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def checked_info(path: Path, dataset_id: str) -> dict[str, Any]:
    """:func:`dataset_info` with every field of §2.5; ``DatasetDamaged`` if one is wrong."""
    info = dataset_info(path, dataset_id)
    try:
        DatasetInfo.model_validate(info, strict=True)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        problem = ValueError(f"state.json {where}: {first['msg']}")
        raise damaged(path, dataset_id, problem) from exc
    return info


def _not_removed(_function: object, path: str, exc: BaseException) -> None:
    """``onexc`` of ``rmtree``: log a file that stays (in use) and go on with the others."""
    if not isinstance(exc, FileNotFoundError):
        _log.warning("could not remove %s of a deleted dataset", path, exc_info=exc)


def _users(path: Path, pipelines: tuple[str, ...], dataset_id: str) -> list[str]:
    """Pipelines with a ``data.dataset`` node reading ``dataset_id``."""
    users: list[str] = []
    for pipeline_id in pipelines:
        doc = load_pipeline(path / "pipelines" / f"{pipeline_id}.vcp.json", upgrade=False)
        if any(
            n.block_id == DATASET_BLOCK and n.params.get("dataset_id") == dataset_id
            for n in doc.nodes
        ):
            users.append(pipeline_id)
    return users


def make_datasets_router(session: Session) -> APIRouter:
    """Router for the §2.5 import and dataset routes of the open project in ``session``."""
    router = APIRouter()
    jobs: dict[str, _JobState] = {}  # background imports of the open project; under session.lock
    sweeper: threading.Timer | None = None  # set while a table waits for its commit; likewise

    def known(project_id: str, dataset_id: str) -> Path:
        path, project = session.opened(project_id)
        if dataset_id not in project.datasets:
            raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset", {"dataset_id": dataset_id})
        return path

    def sweep() -> None:
        """Drop the tables of old sources (``_PENDING_SOURCES``, ``_PENDING_TTL_S``), and look
        again once the next one is old. The caller holds ``session.lock``."""
        nonlocal sweeper
        if sweeper is not None:
            sweeper.cancel()
            sweeper = None
        # A table being committed is not in ``session.imports``, so it is never dropped.
        tables = {i: p for i, p in session.imports.items() if isinstance(p, _Pending)}
        sources = {i: tuple(f["path"] for f in p.source_files) for i, p in tables.items()}
        last: dict[tuple[str, ...], float] = {}  # source -> last kept, oldest first
        for import_id, item in tables.items():
            last.pop(sources[import_id], None)
            last[sources[import_id]] = item.kept_at
        now = time.monotonic()
        keep = {s: t for s, t in [*last.items()][-_PENDING_SOURCES:] if now - t < _PENDING_TTL_S}
        for import_id, source in sources.items():
            if source not in keep:
                _log.info("import %s was not committed; its table is dropped", import_id)
                del session.imports[import_id]
                jobs.pop(import_id, None)
        if keep:
            sweeper = threading.Timer(min(keep.values()) + _PENDING_TTL_S - now, sweep_later)
            sweeper.daemon = True
            sweeper.start()

    def sweep_later() -> None:
        with session.lock:
            sweep()

    def hold(import_id: str, pending: _Pending) -> None:
        """Keep a table for its commit. The caller holds ``session.lock``."""
        session.imports[import_id] = replace(pending, kept_at=time.monotonic())
        sweep()

    def cancel_imports() -> None:
        with session.lock:
            running = [item for item in session.imports.values() if isinstance(item, ImportJob)]
            jobs.clear()
            if sweeper is not None:
                sweeper.cancel()
        for job in running:
            job.cancel()

    session.on_close.append(cancel_imports)

    def read(
        project_id: str, generation: int, paths: Sequence[Path], format_hint: str, **options: Any
    ) -> tuple[str, TableImport, list[dict[str, str]]]:
        """Run an import job that closing the project cancels: its id and its result."""
        job = ImportJob(paths, format_hint, **options)
        with session.lock:
            session.opened(project_id, generation)
            session.imports[job.import_id] = job
        try:
            job.start()
            table, source_files = job.result()
        except (OSError, ValueError) as exc:
            raise _refused(exc) from exc
        except CancelledError:
            with session.lock:
                session.opened(project_id, generation)
            raise ApiError(
                404, IMPORT_NOT_FOUND, "Import was cancelled", {"import_id": job.import_id}
            ) from None
        finally:
            with session.lock:
                session.imports.pop(job.import_id, None)
        return job.import_id, table, source_files

    def finish(state: _JobState, generation: int) -> None:
        """Keep what a background job read (or why it failed), unless it was cancelled."""
        import_id = state.job.import_id
        pending: _Pending | None = None
        try:
            table, source_files = state.job.result()
            preview = _preview(import_id, table)
            pending = _Pending(state.project_id, table, source_files)
        except CancelledError:
            preview, error = None, None
        except Exception as exc:  # noqa: BLE001  (reported as the job's problem)
            preview, error = None, _problem(exc)
        else:
            error = None
        state.job.release()  # from here only ``pending`` has the table
        with session.lock:
            if session.generation != generation:
                return  # the project was closed; its imports are gone
            session.imports.pop(import_id, None)
            if state.status != "reading":
                return  # cancelled while the preview was made
            state.preview, state.error = preview, error
            state.end("done" if pending else "failed" if error else "cancelled")
            if pending is not None:
                hold(import_id, pending)

    def job_state(project_id: str, import_id: str) -> _JobState:
        """The background import ``import_id``; the caller holds ``session.lock``."""
        session.opened(project_id)
        state = jobs.get(import_id)
        if state is None or state.project_id != project_id:
            raise ApiError(404, IMPORT_NOT_FOUND, "Unknown import", {"import_id": import_id})
        return state

    def store(
        project_id: str,
        generation: int,
        path: Path,
        data: SpectralDataset,
        info: dict[str, Any],
        extra_ranges: dict[str, Range],
    ) -> dict[str, Any]:
        """Write ``data`` without a lock, then list it in the project if that is still open."""
        dataset_id = data.source_id
        try:
            saved = save_dataset(path, dataset_id, data, info, extra_ranges)
        except OSError as exc:
            raise not_writable(path, exc) from exc
        try:
            with session.files:
                project = session.opened(project_id, generation)[1]
                session.save(datasets=(*project.datasets, dataset_id))
        except ApiError:
            shutil.rmtree(path / "data" / dataset_id, ignore_errors=True)  # no unlisted folder
            raise
        return saved

    @router.post("/projects/{project_id}/imports", **documented(ImportPreview))
    def inspect(project_id: str, body: Inspect) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        paths = [absolute(p, "paths", i) for i, p in enumerate(body.paths)]
        with session.lock:
            session.opened(project_id)
            generation = session.generation
        import_id, table, source_files = read(
            project_id, generation, paths, body.format_hint, **body.options()
        )
        with session.lock:
            session.opened(project_id, generation)
            hold(import_id, _Pending(project_id, table, source_files))
        return _preview(import_id, table)

    @router.post(
        "/projects/{project_id}/imports/jobs",
        status_code=202,
        **documented(ImportJobStatus, 202),
    )
    def start_job(project_id: str, body: Inspect) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        paths = [absolute(p, "paths", i) for i, p in enumerate(body.paths)]
        job = ImportJob(paths, body.format_hint, **body.options())
        state = _JobState(project_id, job, time.monotonic())
        with session.lock:
            session.opened(project_id)
            generation = session.generation
            session.imports[job.import_id] = job
            jobs[job.import_id] = state
            started = state.to_dict()
        job.on_end(lambda: finish(state, generation))
        job.start()
        return started

    @router.get("/projects/{project_id}/imports/jobs/{import_id}", **documented(ImportJobStatus))
    def get_job(project_id: str, import_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            return job_state(project_id, import_id).to_dict()

    @router.delete("/projects/{project_id}/imports/jobs/{import_id}", status_code=204)
    def cancel_job(project_id: str, import_id: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        """Stop reading and forget the job, with what it read and was not committed."""
        with session.lock:
            state = job_state(project_id, import_id)
            del jobs[import_id]
            if session.imports.pop(import_id, None) is not None:
                state.end("cancelled")  # tells ``finish`` not to keep the table
        state.job.cancel()
        return Response(status_code=204)

    @router.post(
        "/projects/{project_id}/imports/{import_id}/commit",
        status_code=201,
        **documented(DatasetInfo, 201),
    )
    def commit(project_id: str, import_id: str, body: Commit) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            path = session.opened(project_id)[0]
            generation = session.generation
            pending = session.imports.get(import_id)
            if not isinstance(pending, _Pending) or pending.project_id != project_id:
                raise ApiError(404, IMPORT_NOT_FOUND, "Unknown import", {"import_id": import_id})
            del session.imports[import_id]  # claimed: one import makes one dataset
            state = jobs.get(import_id)  # None: read by the blocking route
        try:
            data, extra, outputs = _dataset(
                pending.table, body.roles, new_id("ds"), body.column_types
            )
            info = _info(data, body, pending.source_files, outputs)
            saved = store(project_id, generation, path, data, info, extra)
        except BaseException:  # refused: the import can be committed again with other roles
            with session.lock:
                # not when its job was deleted meanwhile: nothing could drop the table then
                if session.generation == generation and jobs.get(import_id) is state:
                    hold(import_id, pending)
            raise
        with session.lock:
            jobs.pop(import_id, None)
        return saved

    @router.post(
        "/projects/{project_id}/datasets/{dataset_id}/metadata",
        status_code=201,
        **documented(MergedDataset, 201),
    )
    def merge_metadata_route(  # pyright: ignore[reportUnusedFunction]
        project_id: str, dataset_id: str, body: MergeMetadata
    ) -> dict[str, Any]:
        """Merge a metadata table into a new dataset (§2.5 metadata merge, T6.03b)."""
        with session.lock:
            path = known(project_id, dataset_id)
            generation = session.generation
        paths = [absolute(p, "paths", i) for i, p in enumerate(body.paths)]
        # one row per sample, always: numbers in order in the first column are sample IDs
        _, table, source_files = read(
            project_id, generation, paths, body.format_hint, orientation="rows"
        )
        sample_column = (
            body.options.sample_id
            if body.options.sample_id is not None
            else table.suggested_roles["sample_id"]
        )
        if sample_column is None:
            raise invalid(("body", "options", "sample_id"), "Name the table's sample-ID column")
        if body.options.metadata is not None:
            columns = list(body.options.metadata)
        else:
            spectral_info = table.suggested_roles["spectral_columns"]
            all_names = list(table.columns)
            spectral_set: set[str] = (
                set(
                    all_names[
                        all_names.index(spectral_info["from"]) : all_names.index(
                            spectral_info["to"]
                        )
                        + 1
                    ]
                )
                if spectral_info is not None
                else set()
            )
            columns = [c for c in all_names if c != sample_column and c not in spectral_set]
        if not columns:
            raise invalid(("body", "options", "metadata"), "Name at least one metadata column")
        if len(set(columns)) != len(columns):
            raise invalid(("body", "options", "metadata"), "A column is named twice")
        try:
            found, info = load_dataset_outputs(path, dataset_id), checked_info(path, dataset_id)
        except (OSError, DatasetDamaged):
            with session.lock:
                known(project_id, dataset_id)  # 404 if it was deleted meanwhile
            raise
        data, *_ = found.values()
        extra: dict[str, Range] = {p: (d.X, d.axis) for p, d in list(found.items())[1:]}
        reserved = [*data.y_columns, *([data.class_column] if data.class_column else [])]
        try:
            result = merge_metadata(
                data.sample_ids,
                data.metadata,
                table,
                sample_id_column=sample_column,
                metadata_columns=columns,
                reserved_columns=reserved,
                normalize_numeric_ids=body.options.normalize_numeric_ids,
            )
        except ValueError as exc:
            raise invalid(("body", "options"), str(exc)) from exc
        merged_id = new_id("ds")
        merged = replace(data, metadata=result.metadata, source_id=merged_id)
        info.update(
            dataset_id=merged_id,
            name=body.name,
            metadata_columns=list(result.metadata),
            source_files=[*info["source_files"], *source_files],
            created_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
        saved = store(project_id, generation, path, merged, info, extra)
        return {
            **saved,
            "merge": {
                "matched": result.matched,
                "unmatched_dataset": list(result.unmatched_dataset),
                "unmatched_table": list(result.unmatched_table),
                "leading_zero_matches": result.leading_zero_matches,
                "columns": list(columns),
            },
        }

    @router.get("/projects/{project_id}/datasets", **documented(DatasetList))
    def datasets(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        found: list[dict[str, Any]] = []
        broken: list[dict[str, str]] = []
        with session.files:
            path, project = session.opened(project_id)
            for dataset_id in project.datasets:
                # one damaged dataset (logged) does not hide the others
                try:
                    found.append(checked_info(path, dataset_id))
                except DatasetDamaged as exc:
                    broken.append(
                        {"dataset_id": dataset_id, "name": str(exc.params.get("name", dataset_id))}
                    )
        return {"datasets": found, "damaged": broken}

    @router.get("/projects/{project_id}/datasets/{dataset_id}", **documented(DatasetInfo))
    def dataset(project_id: str, dataset_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.files:
            return checked_info(known(project_id, dataset_id), dataset_id)

    @router.delete("/projects/{project_id}/datasets/{dataset_id}", status_code=204)
    def delete(project_id: str, dataset_id: str, force: bool = False) -> Response:  # pyright: ignore[reportUnusedFunction]
        with session.files:
            path = known(project_id, dataset_id)
            project = session.opened(project_id)[1]
            if not force:
                users = _users(path, project.pipelines, dataset_id)
                if users:
                    raise ApiError(
                        409,
                        DATASET_IN_USE,
                        "Dataset is used by a pipeline",
                        {"dataset_id": dataset_id, "pipeline_ids": list[ErrorParam](users)},
                    )
            session.save(datasets=tuple(d for d in project.datasets if d != dataset_id))
            # the folder goes after project.json no longer lists it; a leftover folder is harmless
            folder = path / "data" / dataset_id
            shutil.rmtree(folder, onexc=_not_removed)
        return Response(status_code=204)

    return router
