# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/project/datasets.py
"""Dataset folders ``data/<dataset_id>/`` of a project (DATA_MODEL.md §2.5, §6.2).

A committed dataset is written once in the ``save_state`` layout (ADR-007: ``state.json``
+ ``arrays/<j>.npy``, no pickle) and never changed. ``state.json`` values hold the §2.5
dataset object plus ``class_column``, ``y_units`` and ``column_types``; :func:`dataset_info`
reads only that file, :func:`load_dataset` rebuilds the ``SpectralDataset``. Both raise
:class:`DatasetDamaged` when the files are missing, unreadable or do not fit together.

A dataset with several named ranges (§2.5 ``ranges``) stores the first one as ``X`` and
``axis`` and every further one as ``range.<port_id>.X`` and ``range.<port_id>.axis``; all
other fields are stored once, so its outputs (:func:`load_dataset_outputs`) are the same rows.
"""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
from collections.abc import Mapping, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    State,
    _finite_float,  # pyright: ignore[reportPrivateUsage]
    _reject_constant,  # pyright: ignore[reportPrivateUsage]
    load_state,
    save_state,
)
from vibechem_core.blocks.data.dataset import DATASET_PORT
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import VibeChemError
from vibechem_engine.formats.model import _npy_fits  # pyright: ignore[reportPrivateUsage]

__all__ = [
    "DATASET_DAMAGED",
    "DATASET_IN_USE",
    "DATASET_NOT_FOUND",
    "DATASET_VALUES_NOT_FINITE",
    "DatasetDamaged",
    "Range",
    "damaged",
    "dataset_info",
    "dataset_of",
    "load_dataset",
    "load_dataset_outputs",
    "load_dataset_ports",
    "output_key",
    "output_ref",
    "save_dataset",
]

_log = logging.getLogger(__name__)

DATASET_NOT_FOUND = "DATASET_NOT_FOUND"
DATASET_IN_USE = "DATASET_IN_USE"
DATASET_VALUES_NOT_FINITE = "DATASET_VALUES_NOT_FINITE"
DATASET_DAMAGED = "DATASET_DAMAGED"

type Range = tuple[NDArray[np.float64], Axis]
"""``X`` and axis of one named range."""


class DatasetDamaged(VibeChemError, ValueError):
    """``DATASET_DAMAGED``: files of a stored dataset are missing, unreadable or do not fit
    together. A ``ValueError`` too, for callers that can do without the dataset."""


_BAD_CONTENT = (ValueError, TypeError, LookupError, AttributeError, ArithmeticError, RecursionError)
"""What reading damaged ``state.json`` values or arrays raises."""

_STORED_ONLY = ("class_column", "y_units", "range_units")


def _arrays(data: SpectralDataset, extra_ranges: Mapping[str, Range]) -> dict[str, Any]:
    arrays: dict[str, Any] = {
        "X": data.X,
        "axis": data.axis.values,
        "sample_ids": np.array(data.sample_ids, dtype=np.str_),
    }
    if data.y is not None:
        arrays["y"] = data.y
    if data.group_ids is not None:
        arrays["group_ids"] = np.array(data.group_ids, dtype=np.str_)
    if data.classes is not None:
        arrays["classes"] = np.array(data.classes, dtype=np.str_)
    for name, column in (data.metadata or {}).items():
        arrays[f"metadata.{name}"] = column
    for port_id, (values, axis) in extra_ranges.items():
        arrays[f"range.{port_id}.X"] = values
        arrays[f"range.{port_id}.axis"] = axis.values
    return arrays


def save_dataset(
    project: Path,
    dataset_id: str,
    data: SpectralDataset,
    info: Mapping[str, Any],
    extra_ranges: Mapping[str, Range] | None = None,
) -> dict[str, Any]:
    """Write ``data`` to ``project/data/<dataset_id>/``; return the dataset object.

    ``info`` is the §2.5 dataset object without ``result_key``, which is computed here
    from the units and column names, then the arrays (name, dtype, shape and bytes, in
    storage order). ``extra_ranges``: the ranges after the first one (``data``), by port
    id; ``info["outputs"]`` lists all of them, the first one first. Written into ``data/tmp-<dataset_id>/`` and renamed, so a
    crash never leaves a half-written dataset folder. Raises ``OSError``.
    """
    final = project / "data" / dataset_id
    staging = project / "data" / f"tmp-{dataset_id}"
    extra = extra_ranges or {}
    arrays = _arrays(data, extra)
    digest = hashlib.sha256()
    # the stored fields that change what the arrays mean (a cache built on the key relies on it)
    header: dict[str, Any] = {"axis_unit": data.axis.unit, "signal_unit": data.signal_unit,
              "y_columns": list(data.y_columns), "y_units": list(data.y_units),
              "class_column": data.class_column}  # fmt: skip
    units = {port_id: axis.unit for port_id, (_, axis) in extra.items()}
    if units:  # only then: the key of a dataset with one range stays what it was
        header["range_units"] = units
    digest.update(json.dumps(header, sort_keys=True).encode() + b"\n")
    for name, array in arrays.items():
        a = np.ascontiguousarray(array)
        digest.update(f"{name} {a.dtype.str} {a.shape}\n".encode())
        digest.update(a.tobytes())
    info = {
        **info,
        "column_types": dict(data.column_types),
        "result_key": "res_" + digest.hexdigest(),
    }
    values = {**info, "class_column": data.class_column, "y_units": list(data.y_units),
              "range_units": units}  # fmt: skip
    shutil.rmtree(staging, ignore_errors=True)
    try:
        save_state(State(values, arrays), staging)
        staging.rename(final)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return info


def _values(project: Path, dataset_id: str) -> dict[str, Any]:
    text = (project / "data" / dataset_id / "state.json").read_text(encoding="utf-8")
    doc = json.loads(text, parse_constant=_reject_constant, parse_float=_finite_float)
    values: object = doc["values"]
    if not isinstance(values, dict):
        raise TypeError("state.json: 'values' must be an object")
    return cast(dict[str, Any], values)


def damaged(project: Path, dataset_id: str, cause: Exception) -> DatasetDamaged:
    """The error for a dataset that cannot be read because of ``cause``, which is logged."""
    _log.warning("dataset %s is damaged", dataset_id, exc_info=cause)
    try:
        name = _values(project, dataset_id).get("name")
    except (OSError, *_BAD_CONTENT):
        name = None
    if isinstance(cause, FileNotFoundError):
        detail = f"{Path(str(cause.filename)).name} is missing"
    else:
        detail = f"{type(cause).__name__}: {cause}"[:200]
    return DatasetDamaged(
        DATASET_DAMAGED,
        {
            "dataset_id": dataset_id,
            "name": name if isinstance(name, str) and name else dataset_id,
            "detail": detail,
        },
    )


def dataset_info(project: Path, dataset_id: str) -> dict[str, Any]:
    """The §2.5 dataset object of a stored dataset (reads ``state.json`` only). Its fields are
    not checked; :class:`DatasetDamaged` if the file is missing or holds no such object."""
    try:
        values = _values(project, dataset_id)
    except (FileNotFoundError, *_BAD_CONTENT) as exc:
        raise damaged(project, dataset_id, exc) from exc
    info = {k: v for k, v in values.items() if k not in _STORED_ONLY}
    # datasets written before Stage 5 have one unnamed range; older ones no column_types
    info.setdefault("factor_columns", [])
    info.setdefault("info_columns", [])
    info.setdefault("column_types", {})
    if "outputs" not in info:
        info["outputs"] = [{"port_id": DATASET_PORT, "name": DATASET_PORT,
                            "n_variables": info.get("n_variables"), "axis": info.get("axis")}]  # fmt: skip
    return info


def output_ref(dataset_id: str, port_id: str) -> str:
    """Names one output of a dataset where a ``dataset_id`` is expected (:func:`load_dataset`)."""
    return f"{dataset_id}#{port_id}"


def dataset_of(ref: str) -> str:
    """The ``dataset_id`` of ``ref``, a dataset id or an :func:`output_ref`."""
    return ref.partition("#")[0]


def output_key(result_key: str, port_id: str) -> str:
    """The result key of one named output of the dataset with ``result_key``."""
    return "res_" + hashlib.sha256(f"{result_key}:{port_id}".encode()).hexdigest()


def load_dataset(project: Path, dataset_id: str) -> SpectralDataset:
    """Rebuild the stored dataset; ``source_id`` = ``dataset_id``, ``row_index`` 0 … n-1.

    With several ranges this is the first one; an :func:`output_ref` names another
    (``KeyError`` if there is none).
    """
    dataset_id, _, port_id = dataset_id.partition("#")
    outputs = load_dataset_outputs(project, dataset_id)
    return outputs[port_id] if port_id else next(iter(outputs.values()))


def load_dataset_ports(
    project: Path, dataset_id: str, ports: Sequence[str]
) -> dict[str, SpectralDataset]:
    """The outputs of a data node with output ``ports``; ``spectra`` is the first range.
    ``KeyError`` for a port the dataset does not have."""
    outputs = load_dataset_outputs(project, dataset_id)
    first = next(iter(outputs.values()))
    return {p: first if p == DATASET_PORT else outputs[p] for p in ports}


def load_dataset_outputs(project: Path, dataset_id: str) -> dict[str, SpectralDataset]:
    """Every output of the stored dataset by port id, the first range first. They differ in
    ``X`` and ``axis`` only: same ``source_id``, ``row_index``, sample IDs, groups, targets
    and metadata. :class:`DatasetDamaged` if files are missing or do not fit together."""
    folder = project / "data" / dataset_id
    try:
        return _outputs(load_state(folder), dataset_id)
    except (FileNotFoundError, *_BAD_CONTENT) as exc:
        raise damaged(project, dataset_id, exc) from exc
    except MemoryError as exc:  # too little memory, or a damaged header that asks for too much
        if all(_npy_fits(file.read_bytes()) for file in (folder / "arrays").glob("*.npy")):
            raise
        raise damaged(project, dataset_id, ValueError("array shape larger than its data")) from exc


def _outputs(state: State, dataset_id: str) -> dict[str, SpectralDataset]:
    arrays = state.arrays
    metadata = {
        name.removeprefix("metadata."): arrays[name]
        for name in arrays
        if name.startswith("metadata.")
    }

    def text(name: str) -> list[str] | None:
        return arrays[name].tolist() if name in arrays else None

    values = cast(dict[str, Any], state.values)
    X = arrays["X"]
    first = SpectralDataset(
        X,
        Axis(arrays["axis"], values["axis"]["unit"]),
        signal_unit=values["signal_unit"],
        sample_ids=arrays["sample_ids"].tolist(),
        row_index=np.arange(len(X)),
        source_id=dataset_id,
        group_ids=text("group_ids"),
        y=arrays.get("y"),
        y_columns=values["y_columns"],
        y_units=values["y_units"],
        classes=text("classes"),
        class_column=values["class_column"],
        metadata=metadata or None,
        column_types=values.get("column_types") or {},
    )
    outputs = {values["outputs"][0]["port_id"] if values.get("outputs") else DATASET_PORT: first}
    for port_id, unit in values.get("range_units", {}).items():
        axis = Axis(arrays[f"range.{port_id}.axis"], unit)
        outputs[port_id] = replace(first, X=arrays[f"range.{port_id}.X"], axis=axis)
    if "outputs" in values and {o["port_id"] for o in values["outputs"]} != set(outputs):
        raise ValueError("the stored ranges are not those of 'outputs'")
    if not isinstance(values["result_key"], str):
        raise TypeError("'result_key' must be a string")
    return outputs
