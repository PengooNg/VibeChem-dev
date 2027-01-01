# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/results.py
"""Node outputs, results and cache routes (DATA_MODEL.md §2.6, §2.8, §2.11, T4.02c).

A result key is known once a run of this engine session produced it
(:mod:`~vibechem_engine.api.records`); its value is read from the project cache (or, for
a data source node, from ``data/<dataset_id>/``) without counting as a use of the cache
entry. Previews are built by :mod:`~vibechem_engine.api.preview`, also the live preview of a
node with candidate parameters, which needs no run and stores nothing (Stage 6.1).

The engine lock is held only to look up the project and the producer. Reading, checking,
decimating and encoding a result takes seconds for a large one and runs without a lock, so a
run or an autosave never waits for a plot. :class:`RecentDatasets` keeps the datasets a live
preview read for the next one, as a slider asks for many in a row.
"""

from __future__ import annotations

import logging
import math
import threading
import time
from collections import OrderedDict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal, cast

import numpy as np
from fastapi import APIRouter, Query, Response
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field

from vibechem_core.block import State
from vibechem_core.blocks.data.dataset import dataset_output_ports
from vibechem_core.blocks.model.pls import vip
from vibechem_core.blocks.plot._common import FigureSpec
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_core.metrics import confusion_matrix
from vibechem_engine.api import preview
from vibechem_engine.api.arrow import ARROW_STREAM, columns_to_arrow
from vibechem_engine.api.datasets import checked_info
from vibechem_engine.api.errors import REQUEST_INVALID
from vibechem_engine.api.models import (
    CacheCleared,
    CacheInfo,
    FigureData,
    LivePreviewResponse,
    NodeOutputs,
    ResultSummary,
    arrow,
    documented,
)
from vibechem_engine.api.pipelines import PIPELINE_NOT_FOUND, dataset_port_issues
from vibechem_engine.api.projects import Session, invalid
from vibechem_engine.api.records import Port, Producer
from vibechem_engine.api.runs import RUN_ALREADY_ACTIVE, Runs
from vibechem_engine.api.security import PREVIEW_MODE_HEADER
from vibechem_engine.cache import ResultCache
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import ProjectFile, load_pipeline
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.project import cache_dir, not_writable
from vibechem_engine.project.datasets import (
    DATASET_NOT_FOUND,
    DatasetDamaged,
    dataset_info,
    dataset_of,
    load_dataset,
    load_dataset_ports,
    output_key,
    output_ref,
)
from vibechem_engine.runners.cached import decode

__all__ = [
    "MAX_DATA_BYTES",
    "RESULT_NOT_FOUND",
    "RESULT_TOO_LARGE_USE_EXPORT",
    "ClearCache",
    "LivePreviewRequest",
    "RecentDatasets",
    "data_columns",
    "make_results_router",
    "summary",
]

_log = logging.getLogger(__name__)

RESULT_NOT_FOUND = "RESULT_NOT_FOUND"
RESULT_TOO_LARGE_USE_EXPORT = "RESULT_TOO_LARGE_USE_EXPORT"
MAX_DATA_BYTES = 512 * 1024**2
"""Largest stored result (bytes) ``GET …/results/{key}/data`` serves."""

_RECENT_BYTES = 512 * 1024**2
"""Spectra (bytes) :class:`RecentDatasets` holds at most; a larger dataset is read each time."""
_RECENT_IDLE_S = 60.0
"""A dataset no live preview asked for during this time is dropped."""

type _Columns = list[tuple[str, NDArray[Any]]]
type _View = Literal["spectra", "scatter", "table", "image", "curve"]

_DEFAULT_VIEW: dict[str, _View] = {"Spectra": "spectra", "Table": "table", "Folds": "table",
                                   "Results": "table"}  # fmt: skip

_DTYPES = {"f": "float64", "i": "int64", "u": "int64", "b": "bool"}  # else "string"


class ClearCache(BaseModel):
    """``POST …/cache/clear`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    scope: Literal["unused", "all"]


class LivePreviewRequest(BaseModel):
    """``POST …/nodes/{node_id}/preview`` body: ``params`` replace the stored values of the
    parameters they name; ``max_rows`` ``null`` uses every row."""

    model_config = ConfigDict(extra="forbid", strict=True)
    params: dict[str, Any] = Field(default_factory=dict[str, Any])
    max_rows: Annotated[int, Field(ge=1, le=preview.MAX_LINES)] | None = 20
    width: Annotated[int, Field(ge=64, le=2000)] = 400


def _finite(value: Any) -> Any:
    """``value`` with every non-finite float as ``None`` (JSON has no NaN)."""
    if isinstance(value, float):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, Mapping):
        return {k: _finite(v) for k, v in cast(Mapping[str, Any], value).items()}
    if isinstance(value, list | tuple):
        return [_finite(v) for v in cast(list[Any], value)]
    return value


def _finite_float(value: Any) -> float | None:
    """``value`` as a float, or ``None`` when absent or non-finite."""
    if value is None:
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _model_spectra(state: State) -> dict[str, Any] | None:
    """``StateSummary.model_spectra`` of a model state, else ``None`` (DATA_MODEL.md §2.8)."""
    arrays = state.arrays
    if "axis" not in arrays or not ("coefficients" in arrays or "loadings" in arrays):
        return None
    if _projection(state) is not None:
        return None
    n_components = int(cast(int, state.values.get("n_components", 0)))
    names = state.values.get("y_columns") or state.values.get("classes") or []
    return {
        "axis_unit": str(state.values.get("axis_unit", "index")),
        "n_components": n_components,
        "y_columns": [str(name) for name in cast(list[Any], names)],
        "has_coefficients": "coefficients" in arrays,
        "has_vip": all(k in arrays for k in ("weights", "scores", "y_loadings"))
        and n_components >= 1,
        "has_loadings": "loadings" in arrays,
    }


def _projection(state: State) -> dict[str, Any] | None:
    """``StateSummary.projection`` of a projection state, else ``None`` (DATA_MODEL.md §2.8)."""
    arrays = state.arrays
    if not all(name in arrays for name in ("loadings", "explained_variance_ratio", "eigenvalues")):
        return None
    loadings = np.asarray(arrays["loadings"])
    n_components = state.values.get("n_components", loadings.shape[1])
    return {
        "n_components": int(cast(int, n_components)),
        "axis_unit": str(state.values.get("axis_unit", "")),
        "explained_variance_ratio": _finite(
            np.asarray(arrays["explained_variance_ratio"]).tolist()
        ),
        "eigenvalues": _finite(np.asarray(arrays["eigenvalues"]).tolist()),
        "t2_limit_calibration": _finite(state.values.get("t2_limit_calibration")),
        "t2_limit_new": _finite(state.values.get("t2_limit_new")),
        "q_limit": _finite(state.values.get("q_limit")),
    }


def _result_diagnostics(value: Results) -> dict[str, Any]:
    """The read-only diagnostic payloads of a ``Results`` summary (DATA_MODEL.md §2.8)."""
    details = value.details
    cv_curve = None
    if "lv" in details and "rmsecv" in details:
        se = details.get("rmsecv_fold_se")
        global_min = details.get("n_lv_global_min")
        lv_rule = details.get("lv_rule")
        n_lv = _finite_float(value.metrics.get("n_lv"))
        cv_curve = {
            "lv": [int(x) for x in details["lv"]],
            "rmsecv": _finite([float(x) for x in details["rmsecv"]]),
            "rmsecv_fold_se": None if se is None else _finite([float(x) for x in se]),
            "n_lv": None if n_lv is None else int(n_lv),
            "n_lv_global_min": None if global_min is None else int(global_min),
            "lv_rule": None if lv_rule is None else str(lv_rule),
        }
    outer = None
    if isinstance(details.get("outer"), list):
        outer = [
            {
                "fold": int(e["fold"]),
                "repeat": int(e["repeat"]),
                "candidate": int(e["candidate"]),
                "chain": str(e["chain"]),
                "n_lv": int(e["n_lv"]),
                "inner_rmsecv": _finite_float(e.get("inner_rmsecv")),
            }
            for e in cast(list[Mapping[str, Any]], details["outer"])
        ]
    permutation = None
    if value.kind == "permutation" and "correlations" in details:
        permutation = {
            "score_name": str(details.get("score_name", "")),
            "n_permutations": int(details["n_permutations"]),
            "n_lv": int(details["n_lv"]),
            "correlations": _finite([float(x) for x in details["correlations"]]),
            "scores_train": _finite([float(x) for x in details["scores_train"]]),
            "scores_cv": _finite([float(x) for x in details["scores_cv"]]),
            "intercept_train": _finite_float(details.get("intercept_train")),
            "slope_train": _finite_float(details.get("slope_train")),
            "intercept_cv": _finite_float(details.get("intercept_cv")),
            "slope_cv": _finite_float(details.get("slope_cv")),
            "p_value": _finite_float(details.get("p_value")),
            "p_value_train": _finite_float(details.get("p_value_train")),
        }
    selections = None
    if isinstance(details.get("selections"), list):
        selections = [
            {
                "node_id": str(e["node_id"]),
                "block_id": str(e["block_id"]),
                "fold": int(e["fold"]),
                "repeat": int(e["repeat"]),
                "selected": [float(x) for x in e["selected"]],
            }
            for e in cast(list[Mapping[str, Any]], details["selections"])
        ]
    found: dict[str, Any] = {
        "cv_curve": cv_curve,
        "outer": outer,
        "permutation": permutation,
        "selections": selections,
    }
    if isinstance(details.get("comparison"), list):  # a validate.validation node (plan §9)
        found["models"] = _finite(details["comparison"])
    return found


def summary(value: object, producer: Producer) -> dict[str, Any]:
    """The type-specific ``content`` of a result summary (DATA_MODEL.md §4.2)."""
    if isinstance(value, State):  # Model / Transform: the cached State holds no more
        return {
            "producer": {
                "block_id": producer.block_id,
                "block_version": producer.block_version,
                "params": dict(producer.params),
            },
            "projection": _projection(value),
            "model_spectra": _model_spectra(value),
        }
    if isinstance(value, SpectralDataset):
        axis = value.axis
        return {
            "shape": list(value.X.shape),
            "axis": {"unit": axis.unit, "min": float(axis.values.min()),
                     "max": float(axis.values.max())},
            "signal_unit": value.signal_unit,
            "y_columns": list(value.y_columns),
            "has_classes": value.classes is not None,
            "has_groups": value.group_ids is not None,
            "has_spatial": value.spatial is not None,
        }  # fmt: skip
    if isinstance(value, FoldSet):
        return {
            "scheme": value.scheme,
            "n_folds": len({f.fold for f in value.folds}),
            "n_repeats": len({f.repeat for f in value.folds}),
            "n_samples": value.n_samples,
            "groups_respected": value.groups_respected,
        }
    if isinstance(value, Results):
        found = value.predictions or {}
        confusion = None
        classes = [c.removeprefix("score_") for c in found if c.startswith("score_")]
        if classes and "class_true" in found and "class_pred" in found:
            matrix = confusion_matrix(found["class_true"], found["class_pred"], classes)
            confusion = {"classes": classes, "matrix": matrix.tolist()}
        return {"kind": value.kind, "metrics": _finite(value.metrics), "y_unit": value.y_unit,
                "leakage_safe": value.leakage_safe,
                "per_column": _finite(value.details.get("per_column")),
                "confusion": confusion, **_result_diagnostics(value)}  # fmt: skip
    if isinstance(value, FigureSpec):
        return {
            "kind": value.kind,
            "title": value.title,
            "n_series": len(value.series),
            "subplots": {k: value.subplots[k] for k in ("rows", "cols", "titles")},
            "axis_labels": dict(value.axis_labels),
            "n_selected": len(value.selected_indices),
            "warnings": [dict(w) for w in value.warnings],
        }
    table = cast(Mapping[str, Any], value)  # a Table: column -> array
    columns = [(name, np.asarray(column)) for name, column in table.items()]
    return {
        "shape": [len(columns[0][1]) if columns else 0, len(columns)],
        "columns": [{"name": n, "dtype": _DTYPES.get(a.dtype.kind, "string"), "unit": None}
                    for n, a in columns],
    }  # fmt: skip


def _port_type(value: object, producer: Producer) -> str:
    """The port type of ``value``: a plot declares ``selected`` as ``Spectra``, and hands on a
    ``Table`` when it was fed by one."""
    is_table = producer.port_type == "Spectra" and not isinstance(value, SpectralDataset)
    return "Table" if is_table else producer.port_type


def data_columns(value: object, table: str | None) -> _Columns:
    """The columns of ``GET …/results/{key}/data`` (DATA_MODEL.md §2.8); ``table`` picks
    a ``Results`` table. ``REQUEST_INVALID`` for a result without that table."""
    if isinstance(value, Results):
        name = table or "predictions"
        if name not in ("predictions", "candidates"):
            raise invalid(("query", "table"), f"This result has no {name} table")
        found = value.candidates if name == "candidates" else value.predictions
        if found is None:
            raise invalid(("query", "table"), f"This result has no {name} table")
        return list(found.items())
    if isinstance(value, State):
        if table == "loadings":
            arrays = value.arrays
            if _projection(value) is not None and "axis" in arrays:
                loadings = np.asarray(arrays["loadings"], dtype=np.float64)
                axis = np.asarray(arrays["axis"], dtype=np.float64)
                return [
                    ("axis", axis),
                    *(
                        (f"pc_{i + 1}", np.asarray(loadings[:, i], dtype=np.float64))
                        for i in range(loadings.shape[1])
                    ),
                ]
            raise invalid(("query", "table"), "This result has no loadings table")
        if table == "model_spectra":
            spectra = _model_spectra(value)
            if spectra is None:
                raise invalid(("query", "table"), "This result has no model_spectra table")
            arrays = value.arrays
            columns: _Columns = [("axis", np.asarray(arrays["axis"], dtype=np.float64))]
            if "coefficients" in arrays:
                coef = np.asarray(arrays["coefficients"], dtype=np.float64)
                if coef.ndim == 1:
                    coef = coef.reshape(-1, 1)
                raw_names = value.values.get("y_columns") or value.values.get("classes") or []
                names = [str(n) for n in cast(list[Any], raw_names)]
                if len(names) != coef.shape[1]:
                    names = [f"y_{i}" for i in range(coef.shape[1])]
                columns += [
                    (f"coef_{name}", np.asarray(coef[:, i], dtype=np.float64))
                    for i, name in enumerate(names)
                ]
            if spectra["has_vip"]:
                columns.append(("vip", np.asarray(vip(value), dtype=np.float64)))
            if "loadings" in arrays:
                loadings = np.asarray(arrays["loadings"], dtype=np.float64)
                if loadings.ndim == 1:
                    loadings = loadings.reshape(-1, 1)
                columns += [
                    (f"loading_{i + 1}", np.asarray(loadings[:, i], dtype=np.float64))
                    for i in range(loadings.shape[1])
                ]
            return columns
        raise invalid(("path", "result_key"), "A Model or Transform has no table")
    if isinstance(value, FigureSpec):
        raise invalid(("path", "result_key"), "A Figure has no table")
    if table is not None:
        raise invalid(("query", "table"), "Only Results have named tables")
    if isinstance(value, SpectralDataset):  # the §4.4 table view, plus row_index
        columns: _Columns = [("sample_id", np.array(value.sample_ids, dtype=np.str_))]
        if value.group_ids is not None:
            columns.append(("group_id", np.array(value.group_ids, dtype=np.str_)))
        if value.y is not None:
            columns += [(name, value.y[:, i]) for i, name in enumerate(value.y_columns)]
        if value.classes is not None:
            labels = np.array(value.classes, dtype=np.str_)
            columns.append((value.class_column or "class", labels))
        columns += list((value.metadata or {}).items())
        columns += [(str(float(v)), value.X[:, j]) for j, v in enumerate(value.axis.values)]
        return [*columns, ("row_index", value.row_index)]
    if isinstance(value, FoldSet):
        parts = [(f, part, rows) for f in value.folds
                 for part, rows in (("train", f.train), ("validation", f.validation))]  # fmt: skip
        sizes = [len(rows) for _, _, rows in parts]
        return [
            ("fold", np.repeat([f.fold for f, _, _ in parts], sizes)),
            ("repeat", np.repeat([f.repeat for f, _, _ in parts], sizes)),
            ("part", np.repeat(np.array([p for _, p, _ in parts], dtype=np.str_), sizes)),
            ("row_index", np.concatenate([rows for _, _, rows in parts])),
        ]
    mapping = cast(Mapping[str, Any], value)  # a Table: column -> array
    return [(name, np.asarray(column)) for name, column in mapping.items()]


def _output_with(info: Mapping[str, Any], dataset_id: str, key: str) -> str | None:
    """Which output of the dataset ``info`` has result ``key``: its id or an ``output_ref``."""
    base, outputs = info.get("result_key"), info.get("outputs")
    if base == key:
        return dataset_id
    if not isinstance(base, str) or not isinstance(outputs, list):
        return None
    for output in cast(list[object], outputs):
        port_id = (
            cast(Mapping[str, object], output).get("port_id")
            if isinstance(output, Mapping)
            else None
        )
        if isinstance(port_id, str) and output_key(base, port_id) == key:
            return output_ref(dataset_id, port_id)
    return None


class RecentDatasets:
    """The datasets the last live previews read, so a slider drag reads each one once.

    Held by folder, output ports and the time stamp and size of ``state.json`` (a stored dataset
    is written once). The least recently used go when the spectra exceed ``_RECENT_BYTES``, and
    every one after ``_RECENT_IDLE_S`` without use: that also frees a deleted dataset.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()  # held while reading: a burst of requests reads once
        self._held: OrderedDict[
            tuple[object, ...], tuple[float, int, Mapping[str, SpectralDataset]]
        ] = OrderedDict()  # (last use, bytes, outputs), oldest use first
        self._timer: threading.Timer | None = None

    def load(
        self, path: Path, dataset_id: str, ports: Sequence[str]
    ) -> Mapping[str, SpectralDataset]:
        """:func:`load_dataset_ports`, from memory if it is there."""
        with self._lock:
            try:
                stat = (path / "data" / dataset_id / "state.json").stat()
            except OSError:  # damaged or deleted: the reader says which
                return load_dataset_ports(path, dataset_id, ports)
            key = (path, dataset_id, tuple(ports), stat.st_mtime_ns, stat.st_size)
            found = self._held.pop(key, None)
            if found is None:
                outputs: Mapping[str, SpectralDataset] = load_dataset_ports(path, dataset_id, ports)
                size = sum({id(d): d.X.nbytes for d in outputs.values()}.values())
            else:
                _, size, outputs = found
            if size <= _RECENT_BYTES:
                self._held[key] = (time.monotonic(), size, outputs)
                while sum(held[1] for held in self._held.values()) > _RECENT_BYTES:
                    self._held.popitem(last=False)
                if self._timer is None:
                    self._wait()
            return outputs

    def clear(self) -> None:
        with self._lock:
            self._held.clear()

    def _wait(self) -> None:
        self._timer = threading.Timer(_RECENT_IDLE_S, self._sweep)
        self._timer.daemon = True
        self._timer.start()

    def _sweep(self) -> None:
        with self._lock:
            self._timer = None
            oldest = time.monotonic() - _RECENT_IDLE_S
            for key in [k for k, held in self._held.items() if held[0] <= oldest]:
                del self._held[key]
            if self._held:
                self._wait()


def make_results_router(session: Session, runs: Runs) -> APIRouter:
    """Router for the node output, result and cache routes of the open project."""
    router = APIRouter()
    recent = RecentDatasets()
    session.on_close.append(recent.clear)

    def read(path: Path, project_id: str, key: str, dataset_id: str | None) -> object | None:
        """The value stored under ``key``, or ``None`` if it is missing or damaged; other
        errors (a locked file, out of memory) reach the caller."""
        try:
            if dataset_id is not None:
                return load_dataset(path, dataset_id)
            state = open_cache(project_id).peek(key)
            return None if state is None else decode(state)[0]
        except (FileNotFoundError, ValueError, TypeError, KeyError):
            _log.warning("result %s cannot be read", key, exc_info=True)
            return None

    def open_cache(project_id: str) -> ResultCache:
        try:
            return runs.open_cache(project_id, session.settings.cache_cap_bytes)
        except OSError as exc:
            raise not_writable(cache_dir(project_id), exc) from exc

    def pipeline_doc(project_id: str, pipeline_id: str) -> tuple[Path, ProjectFile, dict[str, Any]]:
        """The open project and its stored pipeline. Under ``session.files``, as the routes that
        write the file: other requests go on meanwhile."""
        with session.files:
            path, project = session.opened(project_id)
            if pipeline_id not in project.pipelines:
                raise ApiError(404, PIPELINE_NOT_FOUND, "Unknown pipeline",
                               {"pipeline_id": pipeline_id})  # fmt: skip
            file = path / "pipelines" / f"{pipeline_id}.vcp.json"
            return path, project, load_pipeline(file, upgrade=False).model_dump(mode="json")

    def gone(key: str) -> ApiError:
        return ApiError(404, RESULT_NOT_FOUND, "Unknown result", {"result_key": key})

    def dataset_producer(path: Path, datasets: Sequence[str], key: str) -> Producer | None:
        """The project dataset with result ``key``, as a data node gives it. Of two copies of
        the same data the first undamaged one; ``DatasetDamaged`` if every copy is damaged."""
        version = runs.registry.meta(DATASET_BLOCK).version
        broken: DatasetDamaged | None = None
        for dataset_id in datasets:
            try:
                ref = _output_with(dataset_info(path, dataset_id), dataset_id, key)
            except DatasetDamaged:
                continue  # it cannot say its key; the list of datasets names it
            if ref is None:
                continue
            try:
                checked_info(path, dataset_id)
            except DatasetDamaged as exc:
                broken = broken or exc
                continue
            params = {"dataset_id": dataset_id}
            return Producer("", DATASET_BLOCK, version, "Spectra", params, ref)
        if broken is not None:
            raise broken
        return None

    def find(
        project_id: str, key: str, max_bytes: int | None = None
    ) -> tuple[object, Producer, int, str]:
        """``(value, producer, stored bytes, created_at)`` of result ``key``;
        ``404 RESULT_NOT_FOUND`` if no run of this session produced it (and no project
        dataset has that key) or it is gone, ``413`` above ``max_bytes``. Takes
        ``session.lock`` for the look-up only, not while it reads."""
        with session.lock:
            path, project = session.opened(project_id)
            with runs.lock:
                producer = runs.records.producers.get((project_id, key))
        try:
            return read_result(path, project_id, project.datasets, key, producer, max_bytes)
        except (OSError, DatasetDamaged):
            with session.lock:  # 404 if the project was closed meanwhile
                datasets = session.opened(project_id)[1].datasets
            if datasets == project.datasets:
                raise
        return find(project_id, key, max_bytes)  # one was deleted under the reader: look again

    def read_result(
        path: Path,
        project_id: str,
        datasets: Sequence[str],
        key: str,
        producer: Producer | None,
        max_bytes: int | None,
    ) -> tuple[object, Producer, int, str]:
        if (
            producer is not None
            and producer.dataset_id is not None
            and dataset_of(producer.dataset_id) not in datasets
        ):
            producer = None  # deleted; another copy of the same data may be left
        if producer is None:
            producer = dataset_producer(path, datasets, key)
        if producer is None:
            raise gone(key)
        if producer.dataset_id is not None:
            dataset_id = dataset_of(producer.dataset_id)
            folder = path / "data" / dataset_id
            size = sum(f.stat().st_size for f in folder.rglob("*") if f.is_file())
            created = str(checked_info(path, dataset_id)["created_at"])
        else:
            info = open_cache(project_id).info(key)
            if info is None:
                raise gone(key)
            size = info[0]
            created = datetime.fromtimestamp(info[1], UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        if max_bytes is not None and size > max_bytes:
            raise ApiError(413, RESULT_TOO_LARGE_USE_EXPORT, "The result is too large to send",
                           {"result_key": key, "size_bytes": size, "max_bytes": max_bytes})  # fmt: skip
        if producer.dataset_id is not None:
            try:
                value = load_dataset(path, producer.dataset_id)  # DatasetDamaged names it
            except KeyError:  # no such output
                raise gone(key) from None
        else:
            value = read(path, project_id, key, None)
            if value is None:
                raise gone(key)
        return value, producer, size, created

    @router.get("/projects/{project_id}/results/{result_key}", **documented(ResultSummary))
    def result(project_id: str, result_key: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        # shortcut: loads the whole result for its summary; store summaries if large ones are slow
        value, producer, size, created = find(project_id, result_key)
        return {
            "result_key": result_key,
            "port_type": _port_type(value, producer),
            "producer": {"node_id": producer.node_id, "block_id": producer.block_id,
                         "block_version": producer.block_version},
            "created_at": created,
            "size_bytes": size,
            "content": summary(value, producer),
        }  # fmt: skip

    @router.get(
        "/projects/{project_id}/results/{result_key}/data", response_class=Response, **arrow()
    )
    def data(  # pyright: ignore[reportUnusedFunction]
        project_id: str,
        result_key: str,
        table: Literal["predictions", "candidates", "loadings", "model_spectra"] | None = None,
    ) -> Response:
        value, *_ = find(project_id, result_key, MAX_DATA_BYTES)
        return Response(columns_to_arrow(data_columns(value, table)), media_type=ARROW_STREAM)

    @router.get(
        "/projects/{project_id}/results/{result_key}/preview", response_class=Response, **arrow()
    )
    def preview_(  # pyright: ignore[reportUnusedFunction]
        project_id: str,
        result_key: str,
        view: _View | None = None,
        width: int = Query(1200, ge=64, le=4096),
        rows: str | None = None,
        color_by: str | None = None,
        max_lines: int = Query(500, ge=1, le=preview.MAX_LINES),
        x_range: str | None = None,
    ) -> Response:
        value, producer, *_ = find(project_id, result_key)
        port_type = _port_type(value, producer)
        view = view or _DEFAULT_VIEW.get(port_type)
        if view == "spectra" and isinstance(value, SpectralDataset):
            content, mode = preview.spectra(value, width=width, rows=rows,
                                            max_lines=max_lines, color_by=color_by,
                                            x_range=x_range)  # fmt: skip
        elif view == "scatter" and isinstance(value, Results):
            content, mode = preview.scatter(value), "scatter"
        elif view == "curve" and isinstance(value, Results):
            content, mode = preview.roc(value), "curve"
        elif view == "table" and isinstance(value, Results):
            names = list(value.metrics)
            metrics = [("metric", np.array(names, dtype=np.str_)),
                       ("value", np.array([value.metrics[n] for n in names], dtype=float))]  # fmt: skip
            content, mode = columns_to_arrow(metrics), "table"
        elif view == "table" and not isinstance(value, State | FigureSpec):
            content, mode = preview.table(data_columns(value, None), rows), "table"
        else:
            raise invalid(("query", "view"), f"No {view or ''} preview for a {port_type}")
        return Response(content, media_type=ARROW_STREAM, headers={PREVIEW_MODE_HEADER: mode})

    @router.get("/projects/{project_id}/results/{result_key}/figure", **documented(FigureData))
    def figure_spec(project_id: str, result_key: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        value, producer, *_ = find(project_id, result_key)
        if not isinstance(value, FigureSpec):
            raise invalid(
                ("path", "result_key"), f"Not a Figure result: {_port_type(value, producer)}"
            )
        return value.to_dict()

    @router.get("/projects/{project_id}/cache", **documented(CacheInfo))
    def cache_size(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            session.opened(project_id)
        cache = open_cache(project_id)  # the first time it reads every entry's description
        return {"size_bytes": cache.size_bytes, "cap_bytes": cache.cap_bytes,
                "entries": len(cache)}  # fmt: skip

    @router.post("/projects/{project_id}/cache/clear", **documented(CacheCleared))
    def clear(project_id: str, body: ClearCache) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:  # held while deleting: no run can start meanwhile
            session.opened(project_id)
            if body.scope == "all" and runs.active(project_id):
                raise ApiError(409, RUN_ALREADY_ACTIVE, "A run is active",
                               {"project_id": project_id})  # fmt: skip
            cache = open_cache(project_id)
            try:
                freed = cache.clear(unused_only=body.scope == "unused")
            except OSError as exc:  # e.g. a locked file: what could be deleted is gone
                raise not_writable(cache_dir(project_id), exc) from exc
        return {"freed_bytes": freed}

    @router.get(
        "/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
        **documented(NodeOutputs),
    )
    def outputs(project_id: str, pipeline_id: str, node_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        path, project, doc = pipeline_doc(project_id, pipeline_id)
        if all(n["node_id"] != node_id for n in doc["nodes"]):
            raise invalid(("path", "node_id"), "Unknown node id")
        settings = session.settings
        state, record = runs.node_view(
            project, doc, node_id, settings.cache_cap_bytes, settings.default_seed
        )
        found: list[dict[str, Any]] = []
        ports: tuple[Port, ...] = () if record is None else runs.ports(pipeline_id, node_id, record)
        for port in ports:
            key = port.result_key
            producer = None if key is None else runs.records.producers.get((project_id, key))
            value = None
            if key is not None and producer is not None:
                value = read(path, project_id, key, producer.dataset_id)
            if value is None or producer is None:
                state = "stale" if state == "done" else state
                continue
            found.append({"port_id": port.port_id, "port_type": _port_type(value, producer),
                          "result_key": key, "summary": summary(value, producer)})  # fmt: skip
        return {"node_id": node_id, "state": state, "outputs": found}

    @router.post(
        "/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/preview",
        **documented(LivePreviewResponse),
    )
    def live_preview(  # pyright: ignore[reportUnusedFunction]
        project_id: str, pipeline_id: str, node_id: str, body: LivePreviewRequest
    ) -> Response:
        path, project, doc = pipeline_doc(project_id, pipeline_id)
        settings = session.settings
        cap, seed = settings.cache_cap_bytes, settings.default_seed
        if all(n["node_id"] != node_id for n in doc["nodes"]):
            raise ApiError(404, REQUEST_INVALID, "Unknown node id",
                           {"detail": f"Node not found: {node_id}"})  # fmt: skip

        def load(node: Mapping[str, Any]) -> Mapping[str, object]:
            dataset_id = str(node["params"].get("dataset_id", ""))
            unknown = ApiError(404, DATASET_NOT_FOUND, "Unknown dataset",
                               {"dataset_id": dataset_id})  # fmt: skip
            if dataset_id not in project.datasets:
                raise unknown
            try:
                return recent.load(path, dataset_id, dataset_output_ports(node["params"]))
            except FileNotFoundError as exc:  # deleted since the project was read
                raise unknown from exc

        def cached(source: str, port_id: str) -> object | None:
            state, record = runs.node_view(project, doc, source, cap, seed)
            if state != "done" or record is None:
                return None
            ports = runs.ports(pipeline_id, source, record)
            key = next((p.result_key for p in ports if p.port_id == port_id), None)
            return None if key is None else read(path, project_id, key, None)

        found = preview.live_preview(
            doc, node_id, body.params,
            max_rows=body.max_rows, width=body.width, registry=runs.registry, seed=seed,
            port_issues=dataset_port_issues(path, project, doc), load=load, cached=cached,
        )  # fmt: skip
        # serialised here: FastAPI's encoder visits every number of the spectra in Python
        return Response(found.model_dump_json(), media_type="application/json")

    return router
