# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/io/metadata_merge.py
"""Merge a metadata table into a dataset's metadata by sample ID (DATA_MODEL.md §2.5).

Rows pair by **sample ID only**, never by position. IDs present on one side only are
reported back, never guessed: a dataset sample without a table row gets NaN (numeric
column) or ``""`` (text column), and a table row without a dataset sample adds
nothing. A merged column replaces the dataset's column of that name for every row;
metadata columns not named in ``metadata_columns`` stay unchanged.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from vibechem_core.io.table import TableImport

__all__ = ["MergeResult", "merge_metadata"]

Column = NDArray[np.float64] | NDArray[np.str_]


@dataclass(frozen=True)
class MergeResult:
    """The merged metadata and the pair counts (``merge`` of the §2.5 response)."""

    metadata: dict[str, Column]
    matched: int
    unmatched_dataset: tuple[str, ...]
    unmatched_table: tuple[str, ...]


def _text_id(value: object) -> str:
    """A sample ID as text, the way the import answer writes cells (12.0 → "12")."""
    if isinstance(value, str):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            return ""
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    return str(value)


def _ids(table: TableImport, column: str) -> list[str]:
    return [_text_id(value) for value in table.columns[column].tolist()]


def merge_metadata(
    sample_ids: Sequence[str],
    metadata: Mapping[str, Column] | None,
    table: TableImport,
    *,
    sample_id_column: str,
    metadata_columns: Sequence[str],
) -> MergeResult:
    """Merge ``metadata_columns`` of ``table`` into the dataset's ``metadata``.

    Raises
    ------
    ValueError
        ``sample_id_column`` or a metadata column is not in ``table``; a table sample
        ID occurs twice; ``metadata_columns`` is empty.
    """
    if not metadata_columns:
        raise ValueError("metadata_columns must not be empty")
    for column in (sample_id_column, *metadata_columns):
        if column not in table.columns:
            raise ValueError(f"No column {column!r}")
    table_ids = _ids(table, sample_id_column)
    if any(not value.strip() for value in table_ids):
        raise ValueError("Empty sample ID in metadata table")
    seen: set[str] = set()
    duplicated: list[str] = []
    for value in table_ids:
        if value in seen:
            duplicated.append(value)
        seen.add(value)
    if duplicated:
        raise ValueError(f"Duplicate sample IDs in the table: {', '.join(sorted(set(duplicated)))}")

    row_of = {value: row for row, value in enumerate(table_ids)}
    dataset_ids = list(sample_ids)
    dataset_set = set(dataset_ids)
    matched = sum(1 for value in dataset_ids if value in row_of)
    unmatched_dataset = tuple(value for value in dataset_ids if value not in row_of)
    unmatched_table = tuple(value for value in table_ids if value not in dataset_set)

    merged: dict[str, Column] = dict(metadata or {})
    n = len(dataset_ids)
    for name in metadata_columns:
        column = table.columns[name]
        if column.dtype.kind in "iuf":
            numbers = np.full(n, np.nan)
            for row, value in enumerate(dataset_ids):
                if value in row_of:
                    numbers[row] = float(column[row_of[value]])
            merged[name] = numbers
        else:
            values = [""] * n
            for row, value in enumerate(dataset_ids):
                if value in row_of:
                    values[row] = str(column[row_of[value]])
            merged[name] = np.array(values, dtype=np.str_)
    return MergeResult(
        metadata=merged,
        matched=matched,
        unmatched_dataset=unmatched_dataset,
        unmatched_table=unmatched_table,
    )
