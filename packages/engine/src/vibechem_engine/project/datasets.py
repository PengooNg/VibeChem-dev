# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/project/datasets.py
"""Dataset folders ``data/<dataset_id>/`` of a project (DATA_MODEL.md §2.5, §6.2).

A committed dataset is written once in the ``save_state`` layout (ADR-007: ``state.json``
+ ``arrays/<j>.npy``, no pickle) and never changed. ``state.json`` values hold the §2.5
dataset object plus ``class_column`` and ``y_units``; :func:`dataset_info` reads only
that file, :func:`load_dataset` rebuilds the ``SpectralDataset``.
"""

from __future__ import annotations

import hashlib
import json
import shutil
from collections.abc import Mapping
from pathlib import Path
from typing import Any, cast

import numpy as np

from vibechem_core.block import State, load_state, save_state
from vibechem_core.data import Axis, SpectralDataset

__all__ = [
    "DATASET_IN_USE",
    "DATASET_NOT_FOUND",
    "DATASET_VALUES_NOT_FINITE",
    "dataset_info",
    "load_dataset",
    "save_dataset",
]

DATASET_NOT_FOUND = "DATASET_NOT_FOUND"
DATASET_IN_USE = "DATASET_IN_USE"
DATASET_VALUES_NOT_FINITE = "DATASET_VALUES_NOT_FINITE"

_STORED_ONLY = ("class_column", "y_units")


def _arrays(data: SpectralDataset) -> dict[str, Any]:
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
    return arrays


def save_dataset(
    project: Path, dataset_id: str, data: SpectralDataset, info: Mapping[str, Any]
) -> dict[str, Any]:
    """Write ``data`` to ``project/data/<dataset_id>/``; return the dataset object.

    ``info`` is the §2.5 dataset object without ``result_key``, which is computed here
    from the units and column names, then the arrays (name, dtype, shape and bytes, in
    storage order). Written into ``data/tmp-<dataset_id>/`` and renamed, so a
    crash never leaves a half-written dataset folder. Raises ``OSError``.
    """
    final = project / "data" / dataset_id
    staging = project / "data" / f"tmp-{dataset_id}"
    arrays = _arrays(data)
    digest = hashlib.sha256()
    # the stored fields that change what the arrays mean (a cache built on the key relies on it)
    header = {"axis_unit": data.axis.unit, "signal_unit": data.signal_unit,
              "y_columns": list(data.y_columns), "y_units": list(data.y_units),
              "class_column": data.class_column}  # fmt: skip
    digest.update(json.dumps(header, sort_keys=True).encode() + b"\n")
    for name, array in arrays.items():
        a = np.ascontiguousarray(array)
        digest.update(f"{name} {a.dtype.str} {a.shape}\n".encode())
        digest.update(a.tobytes())
    info = {**info, "result_key": "res_" + digest.hexdigest()}
    values = {**info, "class_column": data.class_column, "y_units": list(data.y_units)}
    shutil.rmtree(staging, ignore_errors=True)
    try:
        save_state(State(values, arrays), staging)
        staging.rename(final)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return info


def _values(project: Path, dataset_id: str) -> dict[str, Any]:
    doc = json.loads((project / "data" / dataset_id / "state.json").read_text(encoding="utf-8"))
    values: dict[str, Any] = doc["values"]
    return values


def dataset_info(project: Path, dataset_id: str) -> dict[str, Any]:
    """The §2.5 dataset object of a stored dataset (reads ``state.json`` only)."""
    values = _values(project, dataset_id)
    return {k: v for k, v in values.items() if k not in _STORED_ONLY}


def load_dataset(project: Path, dataset_id: str) -> SpectralDataset:
    """Rebuild the stored dataset; ``source_id`` = ``dataset_id``, ``row_index`` 0 … n-1."""
    state = load_state(project / "data" / dataset_id)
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
    return SpectralDataset(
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
    )
