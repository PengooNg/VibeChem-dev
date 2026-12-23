# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/_external_y.py
"""Y or classes by their own wire: the optional ``y`` input of the model blocks.

Rows are matched by ``sample_id``, never by position (DATA_MODEL.md §4.5). Every row of
``spectra`` needs a target value, so no row is dropped or filled in; rows that only
``y`` has are not used (a cross-validation fold fits on part of the rows).
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_INPUT_ROWS_MISMATCH
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError

type Table = Mapping[str, NDArray[Any]]
"""Core form of the ``Table`` port type: column name -> 1-D array."""

# Columns of the Spectra -> Table view (DATA_MODEL.md §4.4) that are never a target.
_FIXED_COLUMNS = ("sample_id", "group_id", "row_index")


def attach_external_y(
    spectra: SpectralDataset,
    y_input: SpectralDataset | Table | None,
    *,
    target: Literal["y", "classes"],
) -> SpectralDataset:
    """``spectra`` with the ``y`` (or ``classes``) of ``y_input``, matched by ``sample_id``.

    ``y_input`` is a dataset (its ``y`` or ``classes``) or a table with a ``sample_id``
    column. In a table the columns named like the targets of ``spectra`` are used; if it
    has none of them, every column except ``sample_id``, ``group_id`` and ``row_index``
    is a target (``classes`` takes exactly one). ``None`` returns ``spectra`` unchanged.

    Raises ``BlockInputError``: ``BLOCK_INPUT_REQUIREMENT_MISSING`` (``y_input`` has no
    usable target), ``BLOCK_INPUT_ROWS_MISMATCH`` (repeated sample IDs, or a row of
    ``spectra`` without a match) or ``BLOCK_MISSING_VALUES`` (empty or non-finite target).
    """
    if y_input is None:
        return spectra
    if isinstance(y_input, SpectralDataset):
        ids = y_input.sample_ids
    else:
        ids = [_cell(v) for v in np.asarray(y_input.get("sample_id", ())).tolist()]
    take = _positions(spectra, ids)
    if target == "y":
        return _with_y(spectra, y_input, take)
    return _with_classes(spectra, y_input, take)


def _positions(spectra: SpectralDataset, ids: Sequence[str]) -> list[int]:
    """Position in ``ids`` of every row of ``spectra``, in the row order of ``spectra``."""
    at = {sample_id: i for i, sample_id in enumerate(ids)}
    take = [at[s] for s in spectra.sample_ids if s in at]
    if len(at) != len(ids):
        raise _rows_mismatch(spectra, len(take), "repeated sample IDs in the y input")
    if len(take) != spectra.n_samples or not take:
        missing = [s for s in spectra.sample_ids if s not in at]
        raise _rows_mismatch(spectra, len(take), f"no y value for sample IDs {missing[:5]}")
    return take


def _with_y(
    spectra: SpectralDataset, y_input: SpectralDataset | Table, take: list[int]
) -> SpectralDataset:
    if isinstance(y_input, SpectralDataset):
        if y_input.y is None:
            raise _no_target("y")
        columns, units = y_input.y_columns, y_input.y_units
        matched = y_input.y[take]
    else:
        columns = _target_columns(y_input, spectra.y_columns)
        arrays = [_column(spectra, y_input, name) for name in columns]
        if not columns or any(a.dtype.kind not in "biuf" for a in arrays):
            raise _no_target("y")
        known = dict(zip(spectra.y_columns, spectra.y_units, strict=True))
        units = tuple(known.get(name, "") for name in columns)
        matched = np.column_stack(arrays).astype(np.float64)[take]
    if not np.isfinite(matched).all():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "y"})
    keep_classes = spectra.class_column not in columns
    return replace(
        spectra,
        y=matched,
        y_columns=columns,
        y_units=units,
        classes=spectra.classes if keep_classes else None,
        class_column=spectra.class_column if keep_classes else None,
        metadata=_without(spectra.metadata, columns),
    )


def _with_classes(
    spectra: SpectralDataset, y_input: SpectralDataset | Table, take: list[int]
) -> SpectralDataset:
    if isinstance(y_input, SpectralDataset):
        column, values = y_input.class_column, y_input.classes
        if column is None or values is None:
            raise _no_target("classes")
    else:
        wanted = () if spectra.class_column is None else (spectra.class_column,)
        columns = _target_columns(y_input, wanted)
        if len(columns) != 1:
            raise _no_target("classes")
        column = columns[0]
        values = [_cell(v) for v in _column(spectra, y_input, column).tolist()]
    labels = [values[i] for i in take]
    if "" in labels:
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "y"})
    keep_y = column not in spectra.y_columns
    return replace(
        spectra,
        classes=labels,
        class_column=column,
        y=spectra.y if keep_y else None,
        y_columns=spectra.y_columns if keep_y else (),
        y_units=spectra.y_units if keep_y else (),
        metadata=_without(spectra.metadata, (column,)),
    )


def _target_columns(table: Table, wanted: tuple[str, ...]) -> tuple[str, ...]:
    if wanted and all(name in table for name in wanted):
        return wanted
    return tuple(name for name in table if name not in _FIXED_COLUMNS)


def _column(spectra: SpectralDataset, table: Table, name: str) -> NDArray[Any]:
    column = np.asarray(table[name])
    if column.shape != np.shape(table["sample_id"]):
        raise _rows_mismatch(spectra, 0, f"column {name!r} and sample_id differ in length")
    return column


def _without(
    metadata: Mapping[str, NDArray[Any]] | None, taken: tuple[str, ...]
) -> dict[str, NDArray[Any]] | None:
    """A dataset cannot hold a metadata column named like a target column."""
    if metadata is None:
        return None
    return {name: values for name, values in metadata.items() if name not in taken}


def _cell(value: object) -> str:
    """A table value as text, written as on import: 12.0 -> "12", NaN -> ""."""
    if isinstance(value, float):
        if math.isnan(value):
            return ""
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    return str(value)


def _no_target(requirement: str) -> BlockInputError:
    return BlockInputError(
        BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "y", "requirement": requirement}
    )


def _rows_mismatch(spectra: SpectralDataset, n_common: int, note: str) -> BlockInputError:
    error = BlockInputError(
        BLOCK_INPUT_ROWS_MISMATCH,
        {
            "port_id": "y",
            "other_port_id": "spectra",
            "n_common": n_common,
            "n_required": spectra.n_samples,
        },
    )
    error.add_note(note)
    return error
