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
Implementation: own NumPy code (rows by sample_id, columns by axis ranges)
Fitted:         No
Reviewer:       Quan

Row selection lists sample_ids (comma-separated); kept rows stay in input order
with their ``row_index``, groups, y, classes and metadata. Column selection
keeps (or drops) the axis points inside the given ranges, in axis order. The
optional ``reason`` ends up in the history entry, next to the kept counts.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError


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


class Select(Block):
    block_id = "data.select"
    version = "1.0.0"
    icon = "glyph-select"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = SelectParams

    def apply(self, spectra: SpectralDataset, params: SelectParams) -> SpectralDataset:
        # Step 1: resolve the listed sample_ids to row positions (input order kept;
        # duplicate sample_ids are all included/excluded consistently)
        listed = [s.strip() for s in params.row_sample_ids.split(",") if s.strip()]
        present = set(spectra.sample_ids)
        for sid in listed:
            if sid not in present:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {"param_id": "row_sample_ids", "reason": "constraint", "value": sid},
                )
        listed_set = set(listed)
        keep_rows = [
            i
            for i, sid in enumerate(spectra.sample_ids)
            if not listed_set or (sid in listed_set) == (params.row_mode == "include")
        ]
        if not keep_rows:
            raise ParamError(
                BLOCK_PARAM_INVALID, {"param_id": "row_sample_ids", "reason": "constraint"}
            )

        # Step 2: mark the axis points inside a range (parse_params sorted every pair)
        lam = spectra.axis.values
        if params.column_mode == "all":
            keep_cols = np.ones(lam.size, dtype=bool)
        else:
            marks = [(lam >= lo) & (lam <= hi) for lo, hi in params.column_ranges]
            inside = np.logical_or.reduce(marks)
            keep_cols = inside if params.column_mode == "include" else ~inside
        if not keep_cols.any():
            raise ParamError(
                BLOCK_PARAM_INVALID, {"param_id": "column_ranges", "reason": "constraint"}
            )

        # Step 3: subset the rows (row_index travels with them), then the columns;
        # the reason is logged in the history entry
        out = spectra.subset(keep_rows)
        axis = Axis(lam[keep_cols], spectra.axis.unit)
        step = (
            f"Select(rows={params.row_mode} {len(keep_rows)}, "
            f"cols={params.column_mode} {int(keep_cols.sum())}, reason={params.reason!r})"
        )
        return out.with_X(out.X[:, keep_cols], axis=axis, step=step)
