# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/cached.py
"""The result cache in the run path (ARCHITECTURE.md §3.3, T4.02a).

:class:`RunCache` gives every output of a top-level task its result key
(:func:`~vibechem_engine.cache.result_key`) from its block, parsed params, input keys and
seed, loads a task whose outputs are all stored, and stores the outputs of a task that ran.
Each output is one cache entry: :func:`encode` turns a ``SpectralDataset``, ``FoldSet``,
``Results``, table (column -> array), plot ``FigureSpec`` or ``State`` into a ``State``
(ADR-007, no pickle), with the task's warnings, and :func:`decode` turns it back.

A cache that fails (I/O error, damaged entry, a value the codec cannot store) is a miss or
an output not stored, logged, never a failed run (R71 e).
"""

from __future__ import annotations

import dataclasses
import inspect
import logging
import math
from collections.abc import Mapping, Sequence
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, BlockMeta, FittedRows, State, parse_params
from vibechem_core.blocks.plot._common import FigureSpec
from vibechem_core.data import Axis, Fold, FoldSet, Results, Spatial, SpectralDataset
from vibechem_core.errors import VibeChemError, VibeChemWarning
from vibechem_engine.cache import ResultCache, check_key, result_key
from vibechem_engine.compiler import STATE, Task

__all__ = ["RunCache", "decode", "encode", "output_names"]

_log = logging.getLogger(__name__)
_STATE_TYPES = frozenset({"Model", "Transform"})
_NONE = ""  # output name of a task without outputs: its entry holds only the warnings

type Outputs = tuple[dict[str, object], tuple[Warning, ...]]


def output_names(task: Task, meta: BlockMeta) -> tuple[str, ...]:
    """Output names of ``task`` as :func:`~vibechem_engine.runners.execute_task` returns them."""
    if task.kind == "fit":
        return (STATE,)
    return tuple(
        p.port_id for p in meta.outputs if not (meta.fitted and p.port_type in _STATE_TYPES)
    )


def _strings(values: Sequence[str]) -> np.ndarray[Any, Any]:
    return np.array(list(values), dtype=np.str_)


_FLOAT = "$float"  # a non-finite float in Results metrics/details (e.g. a NaN SD of one repeat)


def _tag(value: Any) -> Any:
    if isinstance(value, float) and not math.isfinite(value):
        return {_FLOAT: str(value)}
    if isinstance(value, Mapping):
        return {k: _tag(v) for k, v in cast(Mapping[str, Any], value).items()}
    if isinstance(value, list | tuple):
        return [_tag(v) for v in cast(list[Any], value)]
    return value


def _untag(value: Any) -> Any:
    if isinstance(value, dict):
        d = cast(dict[str, Any], value)
        return float(d[_FLOAT]) if set(d) == {_FLOAT} else {k: _untag(v) for k, v in d.items()}
    if isinstance(value, list):
        return [_untag(v) for v in cast(list[Any], value)]
    return value


_ARRAY = "$array"  # [dtype, start, shape]: a slice of the figure's one array of that dtype
_FIGURE = "$figure"  # a figure inside a combined figure


def _encode_figure(figure: FigureSpec) -> tuple[dict[str, Any], dict[str, Any]]:
    """The figure as compact JSON, and its numbers and labels as one array per dtype: a plot
    with one series per sample has thousands of small arrays, too many for a file each."""
    chunks: dict[str, list[NDArray[Any]]] = {}
    sizes: dict[str, int] = {}

    def pack(value: Any) -> Any:
        if isinstance(value, FigureSpec):
            fields = {f.name: getattr(value, f.name) for f in dataclasses.fields(value)}
            fields["selected_indices"] = np.array(value.selected_indices, dtype=np.int64)
            return {_FIGURE: pack(fields)}
        if isinstance(value, np.ndarray):
            array = cast(NDArray[Any], value)
            kind, start = array.dtype.str, sizes.get(array.dtype.str, 0)
            chunks.setdefault(kind, []).append(array.ravel())
            sizes[kind] = start + array.size
            return {_ARRAY: [kind, start, list(array.shape)]}
        if isinstance(value, np.generic):
            return _tag(cast(object, value.item()))
        if isinstance(value, Mapping):
            return {str(k): pack(v) for k, v in cast(Mapping[object, Any], value).items()}
        if isinstance(value, list | tuple):
            return [pack(v) for v in cast(Sequence[Any], value)]
        return _tag(value)

    return pack(figure)[_FIGURE], {k: np.concatenate(v) for k, v in chunks.items()}


def _decode_figure(doc: Mapping[str, Any], arrays: Mapping[str, NDArray[Any]]) -> FigureSpec:
    def unpack(value: Any) -> Any:
        if isinstance(value, list):
            return [unpack(v) for v in cast(list[Any], value)]
        if not isinstance(value, dict):
            return value
        d = cast(dict[str, Any], value)
        if set(d) == {_FIGURE}:
            return _decode_figure(d[_FIGURE], arrays)
        if set(d) == {_ARRAY}:
            kind, start, shape = d[_ARRAY]
            return arrays[kind][start : start + math.prod(shape)].reshape(shape)
        return _untag(d) if set(d) == {_FLOAT} else {k: unpack(v) for k, v in d.items()}

    fields: dict[str, Any] = {k: unpack(v) for k, v in doc.items()}
    for name in ("series", "warnings"):
        fields[name] = tuple(fields[name])
    fields["selected_indices"] = tuple(fields["selected_indices"].tolist())
    return FigureSpec(**fields)


def encode(value: object, warnings: Sequence[Warning] = ()) -> State:
    """``value`` with ``warnings`` as a ``State``; ``TypeError``/``ValueError`` if it cannot
    be stored (e.g. a non-finite metric or an object array)."""
    notes = [
        {"code": w.code, "params": dict(w.params)}
        if isinstance(w, VibeChemWarning)
        else {"message": str(w)}
        for w in warnings
    ]
    if value is None:
        return State({"kind": "none", "warnings": notes})
    if isinstance(value, State):
        doc: dict[str, Any] = {"kind": "State", "values": dict(value.values), "warnings": notes}
        if value.fitted_rows is not None:
            names = list(value.arrays)
            doc["fitted_rows"] = value.fitted_rows.to_dict()
            doc["array_names"] = names
            arrays: dict[str, Any] = {f"a/{i}": value.arrays[k] for i, k in enumerate(names)}
            arrays["fitted_row_index"] = value.fitted_rows.row_index
            return State(doc, arrays)
        return State(doc, value.arrays)
    if isinstance(value, SpectralDataset):
        arrays: dict[str, Any] = {
            "X": value.X,
            "axis": value.axis.values,
            "sample_ids": _strings(value.sample_ids),
            "row_index": value.row_index,
        }
        if value.y is not None:
            arrays["y"] = value.y
        if value.group_ids is not None:
            arrays["group_ids"] = _strings(value.group_ids)
        if value.classes is not None:
            arrays["classes"] = _strings(value.classes)
        metadata = list(value.metadata or {})
        for i, name in enumerate(metadata):
            arrays[f"metadata/{i}"] = cast(Mapping[str, Any], value.metadata)[name]
        spatial = None
        if value.spatial is not None:
            s = value.spatial
            spatial = {"height": s.height, "width": s.width, "cube_id": s.cube_id}
            arrays["pixel"] = s.pixel
        doc = {
            "kind": "Spectra",
            "axis_unit": value.axis.unit,
            "signal_unit": value.signal_unit,
            "source_id": value.source_id,
            "y_columns": list(value.y_columns),
            "y_units": list(value.y_units),
            "class_column": value.class_column,
            "metadata": metadata if value.metadata is not None else None,
            "spatial": spatial,
            "history": list(value.history),
            "warnings": notes,
        }
        return State(doc, arrays)
    if isinstance(value, FoldSet):
        arrays = {}
        for i, f in enumerate(value.folds):
            arrays[f"train/{i}"], arrays[f"validation/{i}"] = f.train, f.validation
        doc = {
            "kind": "Folds",
            "scheme": value.scheme,
            "source_id": value.source_id,
            "n_samples": value.n_samples,
            "folds": [[f.fold, f.repeat] for f in value.folds],
            "groups_respected": value.groups_respected,
            "seed": value.seed,
            "warnings": notes,
        }
        return State(doc, arrays)
    if isinstance(value, Results):
        arrays = {}
        tables: dict[str, list[str] | None] = {}
        for name, table in (("predictions", value.predictions), ("candidates", value.candidates)):
            tables[name] = None if table is None else list(table)
            for i, column in enumerate(table or {}):
                arrays[f"{name}/{i}"] = cast(Mapping[str, Any], table)[column]
        doc = {
            "kind": "Results",
            "results_kind": value.kind,
            "metrics": _tag(value.metrics),
            "y_unit": value.y_unit,
            "leakage_safe": value.leakage_safe,
            "details": _tag(value.details),
            "tables": tables,
            "warnings": notes,
        }
        return State(doc, arrays)
    if isinstance(value, FigureSpec):
        figure, arrays = _encode_figure(value)
        return State({"kind": "Figure", "figure": figure, "warnings": notes}, arrays)
    if isinstance(value, Mapping):  # a Table: column -> array
        table = cast(Mapping[str, Any], value)
        columns = list(table)
        arrays = {f"columns/{i}": table[c] for i, c in enumerate(columns)}
        return State({"kind": "Table", "columns": columns, "warnings": notes}, arrays)
    raise TypeError(f"cannot store a {type(value).__name__} in the cache")


def decode(state: State) -> tuple[object, tuple[Warning, ...]]:
    """The value and warnings :func:`encode` stored; ``ValueError`` for an unknown entry."""
    v = cast(dict[str, Any], state.values)
    a = state.arrays
    found = tuple(
        VibeChemWarning(w["code"], w["params"]) if "code" in w else UserWarning(w["message"])
        for w in v["warnings"]
    )
    kind = v["kind"]
    if kind == "none":
        return None, found
    if kind == "State":
        fr_doc = v.get("fitted_rows")
        if fr_doc is not None:
            inner = {name: a[f"a/{i}"] for i, name in enumerate(v["array_names"])}
            fr = FittedRows(fr_doc["source_id"], a["fitted_row_index"], fr_doc["row_index_sha256"])
            return State(v["values"], inner, fitted_rows=fr), found
        return State(v["values"], a), found
    if kind == "Spectra":
        spatial = v["spatial"]
        metadata = v["metadata"]
        value: object = SpectralDataset(
            a["X"],
            Axis(a["axis"], v["axis_unit"]),
            signal_unit=v["signal_unit"],
            sample_ids=a["sample_ids"].tolist(),
            row_index=a["row_index"],
            source_id=v["source_id"],
            group_ids=a["group_ids"].tolist() if "group_ids" in a else None,
            y=a.get("y"),
            y_columns=v["y_columns"],
            y_units=v["y_units"],
            classes=a["classes"].tolist() if "classes" in a else None,
            class_column=v["class_column"],
            metadata=None
            if metadata is None
            else {name: a[f"metadata/{i}"] for i, name in enumerate(metadata)},
            spatial=None if spatial is None else Spatial(**spatial, pixel=a["pixel"]),
            history=v["history"],
        )
        return value, found
    if kind == "Folds":
        folds = tuple(
            Fold(fold, repeat, a[f"train/{i}"], a[f"validation/{i}"])
            for i, (fold, repeat) in enumerate(v["folds"])
        )
        value = FoldSet(
            v["scheme"], v["source_id"], v["n_samples"], folds, v["groups_respected"], v["seed"]
        )
        return value, found
    if kind == "Results":
        tables = {
            name: None if columns is None else {c: a[f"{name}/{i}"] for i, c in enumerate(columns)}
            for name, columns in v["tables"].items()
        }
        value = Results(
            v["results_kind"],
            _untag(v["metrics"]),
            v["y_unit"],
            tables["predictions"],
            tables["candidates"],
            v["leakage_safe"],
            _untag(v["details"]),
        )
        return value, found
    if kind == "Table":
        return {c: a[f"columns/{i}"] for i, c in enumerate(v["columns"])}, found
    if kind == "Figure":
        return _decode_figure(v["figure"], a), found
    raise ValueError(f"unknown cache entry kind {kind!r}")


class RunCache:
    """The cache side of one run.

    ``source_keys[node_id][port]`` is the key of a source node's output (it must name the
    data content, R55 b). :meth:`plan` keys a task's outputs once its inputs are keyed;
    a task with an unkeyed input or invalid params gets no key and always runs.
    ``hits`` holds the task ids :meth:`load` served.
    """

    def __init__(self, cache: ResultCache, source_keys: Mapping[str, Mapping[str, str]]) -> None:
        self.cache = cache
        self.keys: dict[str, dict[str, str] | None] = {
            f"{node_id}:run": {port: check_key(k) for port, k in ports.items()}
            for node_id, ports in source_keys.items()
        }
        self.hits: set[str] = set()

    def plan(
        self,
        task: Task,
        block: type[Block],
        params: Mapping[str, Any],
        seed: int,
        *,
        always_seed: bool = False,
        extra: Mapping[str, object] | None = None,
    ) -> None:
        """Key every output of ``task``; ``seed`` counts when the block takes ``rng`` or
        ``always_seed`` (validation and search nodes: their fold seeds come from it)."""
        found = [self.keys.get(i.task_id) for i in task.inputs]
        inputs = [None if k is None else k.get(i.output) for k, i in zip(found, task.inputs, strict=True)]  # fmt: skip
        if any(k is None for k in inputs):
            self.keys[task.task_id] = None
            return
        meta = block.metadata()
        method = block.fit if task.kind == "fit" else block.apply
        uses_seed = always_seed or "rng" in inspect.signature(method).parameters
        try:
            parsed = dataclasses.asdict(cast(Any, parse_params(block.params_type, params)))
            self.keys[task.task_id] = {
                name: result_key(
                    task,
                    name,
                    block_id=meta.block_id,
                    block_version=meta.version,
                    params=parsed,
                    input_keys=cast(list[str], inputs),
                    seed=seed if uses_seed else None,
                    extra=extra,
                )
                for name in output_names(task, meta) or (_NONE,)
            }
        except VibeChemError as exc:  # bad params: the task reports them when it runs
            _log.info("cache: no key for %s (%s)", task.task_id, exc)
            self.keys[task.task_id] = None
        except (ValueError, TypeError):  # e.g. params that are not JSON
            _log.warning("cache: no key for %s", task.task_id, exc_info=True)
            self.keys[task.task_id] = None

    def load(self, task_id: str) -> Outputs | None:
        """The outputs and warnings of ``task_id`` if every output is stored, else ``None``."""
        keys = self.keys.get(task_id)
        if not keys:
            return None
        values: dict[str, object] = {}
        found: tuple[Warning, ...] = ()
        for name, key in keys.items():
            try:
                state = self.cache.get(key)
            except Exception:  # noqa: BLE001  (e.g. a locked file on Windows, R71 e: a miss)
                _log.warning("cache: entry %s of %s unreadable, running it", key, task_id, exc_info=True)  # fmt: skip
                return None
            if state is None:
                return None
            try:
                value, found = decode(state)
            except Exception:  # noqa: BLE001  (e.g. an entry this codec did not write)
                _log.warning("cache: entry %s of %s undecodable, running it", key, task_id, exc_info=True)  # fmt: skip
                return None
            if name != _NONE:
                values[name] = value
        self.hits.add(task_id)
        return values, found

    def store(
        self, task_id: str, values: Mapping[str, object], warnings: Sequence[Warning]
    ) -> None:
        """Store the outputs of ``task_id`` that ran (nothing if it has no key)."""
        for name, key in (self.keys.get(task_id) or {}).items():
            if name != _NONE and name not in values:
                continue  # an output the block did not return: never a hit
            try:
                self.cache.put(key, encode(values.get(name), warnings))
            except Exception:  # noqa: BLE001  (e.g. an object array: not storable, R71 e)
                _log.warning("cache: output %s of %s not stored", name, task_id, exc_info=True)
