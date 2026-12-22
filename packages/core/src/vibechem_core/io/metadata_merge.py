# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/io/metadata_merge.py
"""Merge a metadata table into a dataset's metadata by sample ID (DATA_MODEL.md §2.5).

Rows pair by **sample ID only**, never by position. IDs present on one side only are
reported back, never guessed: a dataset sample without a table row gets NaN (numeric
column) or ``""`` (text column), and a table row without a dataset sample adds
nothing. A merged column replaces the dataset's column of that name for every row;
metadata columns not named in ``metadata_columns`` stay unchanged. It cannot take the
name of another column of the dataset (sample ID, group, Y, class).

``01`` and ``1`` are different IDs. Pairs that differ only in leading zeros are counted
(``leading_zero_matches``) and joined only with ``normalize_numeric_ids``.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from vibechem_core.data.dataset import _VIEW_COLUMNS  # pyright: ignore[reportPrivateUsage]
from vibechem_core.errors import VibeChemError
from vibechem_core.io.table import IMPORT_FILE_INVALID, TableImport

__all__ = ["MergeResult", "merge_metadata"]

Column = NDArray[np.float64] | NDArray[np.str_]


@dataclass(frozen=True)
class MergeResult:
    """The merged metadata and the pair counts (``merge`` of the §2.5 response).

    ``leading_zero_matches`` counts the unmatched dataset samples that
    ``normalize_numeric_ids`` would match.
    """

    metadata: dict[str, Column]
    matched: int
    unmatched_dataset: tuple[str, ...]
    unmatched_table: tuple[str, ...]
    leading_zero_matches: int = 0


def _text_id(value: object) -> str:
    """A sample ID as text, the way the import answer writes cells (12.0 → "12")."""
    if isinstance(value, str):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            return ""
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    return str(value)


def _without_zeros(sample_id: str) -> str:
    """An ID of digits only without its leading zeros ("007" → "7"); others unchanged."""
    if sample_id.isascii() and sample_id.isdigit():
        return sample_id.lstrip("0") or "0"
    return sample_id


def _repeated(ids: Sequence[str]) -> list[str]:
    return sorted(value for value, n in Counter(ids).items() if n > 1)


def _ids(table: TableImport, column: str) -> list[str]:
    return [_text_id(value) for value in table.columns[column].tolist()]


def merge_metadata(
    sample_ids: Sequence[str],
    metadata: Mapping[str, Column] | None,
    table: TableImport,
    *,
    sample_id_column: str,
    metadata_columns: Sequence[str],
    reserved_columns: Sequence[str] = (),
    normalize_numeric_ids: bool = False,
) -> MergeResult:
    """Merge ``metadata_columns`` of ``table`` into the dataset's ``metadata``.

    Parameters
    ----------
    reserved_columns : sequence of str
        The dataset's other column names (Y and class columns), which a metadata column
        cannot take. ``sample_id`` and ``group_id`` are always reserved.
    normalize_numeric_ids : bool
        Compare IDs of digits only without their leading zeros (``01`` = ``1``).

    Raises
    ------
    VibeChemError
        ``IMPORT_FILE_INVALID`` reason ``duplicate_column`` (+ ``column``): a metadata
        column has the name of another dataset column. Rename it in the table.
    ValueError
        ``sample_id_column`` or a metadata column is not in ``table``; a table sample
        ID occurs twice; no sample ID matches; ``metadata_columns`` is empty. The engine
        reports these as ``REQUEST_INVALID`` (DATA_MODEL.md §2.5).
    """
    if not metadata_columns:
        raise ValueError("metadata_columns must not be empty")
    for column in (sample_id_column, *metadata_columns):
        if column not in table.columns:
            raise ValueError(f"No column {column!r}")
    for column in metadata_columns:
        if column in _VIEW_COLUMNS or column in reserved_columns:
            raise VibeChemError(
                IMPORT_FILE_INVALID, {"reason": "duplicate_column", "column": column}
            )
    table_ids = _ids(table, sample_id_column)
    if any(not value.strip() for value in table_ids):
        raise ValueError("Empty sample ID in metadata table")
    if duplicated := _repeated(table_ids):
        raise ValueError(f"Duplicate sample IDs in the table: {', '.join(duplicated)}")

    dataset_ids = list(sample_ids)
    short_table = [_without_zeros(value) for value in table_ids]
    short_dataset = [_without_zeros(value) for value in dataset_ids]
    if normalize_numeric_ids:
        if duplicated := _repeated(short_table) or _repeated(short_dataset):
            raise ValueError(
                f"Sample IDs that differ only in leading zeros: {', '.join(duplicated)}"
            )
        table_keys, dataset_keys = short_table, short_dataset
    else:
        table_keys, dataset_keys = table_ids, dataset_ids
    row_of = {value: row for row, value in enumerate(table_keys)}
    rows = [row_of.get(value) for value in dataset_keys]
    matched = len(rows) - rows.count(None)
    known, known_short = set(dataset_keys), set(short_table)
    unmatched_dataset = tuple(i for i, row in zip(dataset_ids, rows, strict=True) if row is None)
    unmatched_table = tuple(
        i for i, key in zip(table_ids, table_keys, strict=True) if key not in known
    )
    leading_zero_matches = sum(_without_zeros(i) in known_short for i in unmatched_dataset)
    if not matched:
        hint = (
            f" {leading_zero_matches} would match without leading zeros: write the IDs the "
            "same way in both files, or merge with normalize_numeric_ids=True."
            if leading_zero_matches
            else " Check that this is the sample-ID column."
        )
        raise ValueError(
            f"No sample ID in column {sample_id_column!r} matches the dataset "
            f"(dataset: {', '.join(map(repr, dataset_ids[:3]))}; "
            f"table: {', '.join(map(repr, table_ids[:3]))}).{hint}"
        )

    merged: dict[str, Column] = dict(metadata or {})
    for name in metadata_columns:
        cells = table.columns[name]
        if cells.dtype.kind in "iuf":
            merged[name] = np.array(
                [math.nan if row is None else float(cells[row]) for row in rows], dtype=np.float64
            )
        else:
            merged[name] = np.array(
                ["" if row is None else str(cells[row]) for row in rows], dtype=np.str_
            )
    return MergeResult(
        metadata=merged,
        matched=matched,
        unmatched_dataset=unmatched_dataset,
        unmatched_table=unmatched_table,
        leading_zero_matches=leading_zero_matches,
    )
