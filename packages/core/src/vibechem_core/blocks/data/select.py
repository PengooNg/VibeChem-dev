# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/select.py
"""
Block:          Select / exclude rows and columns
Class:          data
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      — (selection of rows and axis points; column ranges reuse the
                ``wavelength_ranges`` parameter of ``preprocess.cut``)
METHODS:        docs/METHODS.md#select
Implementation: own NumPy code (rows by sample_id or Factor value, columns by axis ranges)
Fitted:         No
Reviewer:       Quan

Row selection lists sample_ids, values of a Factor (``filter_column``), or both, all
comma-separated; ``row_mode`` applies to each list and a row stays when both keep it.
``drop_missing_y`` also leaves out every row with a missing value in any Y column.
Kept rows stay in input order
with their ``row_index``, groups, y, classes and metadata. Column selection
keeps (or drops) the axis points inside the given ranges, in axis order. The
optional ``reason`` ends up in the history entry, next to the kept counts.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    port,
)
from vibechem_core.blocks.split import REPLICATE_COLUMNS, metadata_label
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError

# ``filter_column`` items for the Replicate and the class (a metadata column of that name wins)
_GROUP_NAMES = (*REPLICATE_COLUMNS, "Replicate", "group", "group_id")
_CLASS_NAMES = ("class", "classes")
_TIMES = re.compile(r"\s*\u00d7\s*|\s+[xX]\s+")


@dataclass(frozen=True)
class SelectParams:
    row_mode: str = Param(
        "include",
        choices=("include", "exclude"),
        essential=True,
        control="segmented",
        preview=True,
    )
    row_sample_ids: str = Param("", essential=True, preview=True)
    filter_column: str = Param("", essential=True, control="column_picker", preview=True)
    filter_values: str = Param("", essential=True, preview=True)
    drop_missing_y: bool = Param(False, essential=True, preview=True)
    column_mode: str = Param(
        "all",
        choices=("all", "include", "exclude"),
        essential=True,
        control="segmented",
        preview=True,
    )
    # Default keeps every point of any real spectral axis (no-op until ranges are set).
    column_ranges: tuple[tuple[float, float], ...] = Param(
        ((-1e9, 1e9),),
        visible_if=("column_mode", ("include", "exclude")),
        essential=True,
        control="range_on_spectrum",
        preview=True,
    )
    reason: str = Param("")


def _invalid(param_id: str, **params: str) -> ParamError:
    return ParamError(BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint", **params})


def _listed(text: str) -> list[str]:
    return [item.strip() for item in text.split(",") if item.strip()]


def _check_known(param_id: str, listed: Sequence[str], present: Sequence[str]) -> None:
    """``BLOCK_PARAM_INVALID`` for the first listed value no row has (a typo keeps nothing out)."""
    known = set(present)
    for value in listed:
        if value not in known:
            raise _invalid(param_id, value=value)


def _combined(label: str) -> str:
    """``label`` with every joining sign as typed (``A x North``) in the form of the labels."""
    return _TIMES.sub(" \u00d7 ", label)


def _cell(value: object) -> str:
    """Label of one metadata cell; an empty cell is ``""``, which no listed value matches."""
    try:
        return metadata_label(value, "filter_column")
    except ParamError:
        return ""


def _factor_labels(spectra: SpectralDataset, filter_column: str) -> list[str]:
    """Label of each row from the comma-separated columns in ``filter_column``; those of
    several columns are joined as in ``combined_group_labels`` (DATA_MODEL.md §4.2)."""
    meta = spectra.metadata or {}
    # one column whose own name holds a comma ("Dose, mg/L")
    names = [filter_column] if filter_column in meta else _listed(filter_column)
    if not names:
        raise _invalid("filter_column")
    columns: list[list[str]] = []
    for name in names:
        if name in meta:
            columns.append([_cell(v) for v in meta[name].tolist()])
        elif name in _GROUP_NAMES and spectra.group_ids is not None:
            columns.append(list(spectra.group_ids))
        elif name in (*_CLASS_NAMES, spectra.class_column) and spectra.classes is not None:
            columns.append(list(spectra.classes))
        else:
            raise _invalid("filter_column", value=name)
    return [_combined(" \u00d7 ".join(row)) for row in zip(*columns, strict=True)]


class Select(Block):
    block_id = "data.select"
    version = "1.1.0"  # Factor filter
    results_version = "1.0.0"  # 1.1.0 added the Factor filter
    icon = "glyph-select"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = SelectParams

    def apply(self, spectra: SpectralDataset, params: SelectParams) -> SpectralDataset:
        # Step 1: resolve the listed sample_ids to row positions (input order kept;
        # duplicate sample_ids are all included/excluded consistently)
        include = params.row_mode == "include"
        listed = _listed(params.row_sample_ids)
        _check_known("row_sample_ids", listed, spectra.sample_ids)
        keep_rows = [
            i
            for i, sid in enumerate(spectra.sample_ids)
            if not listed or (sid in listed) == include
        ]
        if not keep_rows:
            raise _invalid("row_sample_ids")

        # Step 2: of those rows, keep the ones the Factor filter keeps too (off until both
        # the column and the values are set)
        wanted = [_combined(value) for value in _listed(params.filter_values)]
        filtered = ""
        if params.filter_column.strip() and wanted:
            labels = _factor_labels(spectra, params.filter_column)
            _check_known("filter_values", wanted, labels)
            keep_rows = [i for i in keep_rows if (labels[i] in wanted) == include]
            if not keep_rows:
                raise _invalid("filter_values")
            filtered = f"filter={params.filter_column}: {params.filter_values}, "

        # Step 3: of those rows, drop the ones with a missing value in any Y column
        if params.drop_missing_y:
            if spectra.y is None:
                raise BlockInputError(
                    BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
                )
            missing = np.isnan(spectra.y).any(axis=1)
            before = len(keep_rows)
            keep_rows = [i for i in keep_rows if not missing[i]]
            if not keep_rows:
                raise _invalid("drop_missing_y")
            filtered += f"missing_y={before - len(keep_rows)}, "

        # Step 4: mark the axis points inside a range (parse_params sorted every pair)
        lam = spectra.axis.values
        if params.column_mode == "all":
            keep_cols = np.ones(lam.size, dtype=bool)
        else:
            marks = [(lam >= lo) & (lam <= hi) for lo, hi in params.column_ranges]
            inside = np.logical_or.reduce(marks)
            keep_cols = inside if params.column_mode == "include" else ~inside
        if not keep_cols.any():
            raise _invalid("column_ranges")

        # Step 5: subset the rows (row_index travels with them), then the columns;
        # the reason is logged in the history entry
        out = spectra.subset(keep_rows)
        axis = Axis(lam[keep_cols], spectra.axis.unit)
        step = (
            f"Select(rows={params.row_mode} {len(keep_rows)}, {filtered}"
            f"cols={params.column_mode} {int(keep_cols.sum())}, reason={params.reason!r})"
        )
        return out.with_X(out.X[:, keep_cols], axis=axis, step=step)
