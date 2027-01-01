# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/cli/data.py
"""A table file as a ``SpectralDataset`` for ``vibechem run --data`` (T2.11).

Columns take the roles ``read_table`` suggests (DATA_MODEL.md §2.5): sample ID, group,
class, Y, metadata and the run of variable (X) columns, whose headers are numbers. The user confirms roles in the app;
the CLI takes the suggestion as is.
"""

from __future__ import annotations

import logging
from pathlib import Path

import numpy as np

from vibechem_core.data import AXIS_UNITS, Axis, SpectralDataset
from vibechem_core.io import TableImport, read_table

__all__ = ["dataset_from_file", "dataset_from_table"]

_log = logging.getLogger(__name__)


def dataset_from_file(path: str | Path, dataset_id: str) -> SpectralDataset:
    """Read ``path`` with ``read_table`` and build the dataset ``dataset_id`` from it."""
    return dataset_from_table(read_table(path), dataset_id)


def _labels(table: TableImport, col: str, role: str) -> list[str]:
    values = [
        "" if (isinstance(v, float) and np.isnan(v)) else str(v).strip()
        for v in table.columns[col].tolist()
    ]
    if empty := values.count(""):  # as the import window does; blocks that group refuse them
        _log.warning("%d of %d cells of the %s column %r are empty", empty, len(values), role, col)
    return values


def dataset_from_table(table: TableImport, dataset_id: str) -> SpectralDataset:
    """The suggested roles of ``table`` as a dataset.

    Raises ``ValueError`` when the table has no variable columns, non-finite variable cells,
    or infinite Y cells. Empty Y, group and class cells are kept and logged.
    """
    roles = table.suggested_roles
    spectral = roles["spectral_columns"]
    if spectral is None:
        raise ValueError("the file has no variable columns with numbers as headers")
    names = list(table.columns)
    first = names.index(spectral["from"])
    axis_names = names[first : first + spectral["count"]]
    X = np.column_stack([np.asarray(table.columns[n], dtype=np.float64) for n in axis_names])
    if not np.isfinite(X).all():
        raise ValueError("the variable columns have empty or non-numeric cells")
    unit = spectral["axis_unit"]
    if unit not in AXIS_UNITS:
        _log.warning("unknown axis unit %r; falling back to 'index'", unit)
        axis_unit = "index"
    else:
        axis_unit = unit
    n = table.n_rows
    sample_col = roles["sample_id"]
    sample_ids = (
        [str(v) for v in table.columns[sample_col]]
        if sample_col
        else [f"s{i + 1}" for i in range(n)]
    )
    group_col = roles["group_id"]
    class_col = roles["class_label"]
    y_names = roles["y"]
    y = (
        np.column_stack([np.asarray(table.columns[c], dtype=np.float64) for c in y_names])
        if y_names
        else None
    )
    if y is not None:
        if np.isinf(y).any():
            raise ValueError("the Y columns have infinite cells")
        if empty := int(np.isnan(y).any(axis=1).sum()):  # as the import window does (N1)
            _log.warning("%d of %d rows have an empty Y cell", empty, n)
    try:
        axis_values = [float(name) for name in axis_names]
    except ValueError:
        axis_values = [float(i + 1) for i in range(len(axis_names))]
    return SpectralDataset(
        X,
        Axis(axis_values, axis_unit),  # pyright: ignore[reportArgumentType]
        signal_unit="arbitrary",
        sample_ids=sample_ids,
        row_index=np.arange(n),
        source_id=dataset_id,
        group_ids=_labels(table, group_col, "group") if group_col else None,
        y=y,
        y_columns=y_names,
        y_units=[""] * len(y_names),
        classes=_labels(table, class_col, "class") if class_col else None,
        class_column=class_col,
        metadata={c: table.columns[c] for c in roles["metadata"]} or None,
    )
