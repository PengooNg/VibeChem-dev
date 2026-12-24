# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/shift_scale.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (ShiftAndScale) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset.
"""
Block:          Shift and scale (intensity)
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      — (unit change and fixed offset; behaviour as orange-spectroscopy ``ShiftAndScale``)
METHODS:        docs/METHODS.md#shift-scale
Implementation: port of orange-spectroscopy ShiftAndScale (one NumPy line)
Fitted:         No (point-wise transform; safe inside CV without refitting)
Reviewer:       Quan
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError


@dataclass(frozen=True)
class ShiftScaleParams:
    offset: float = Param(0.0, essential=True, preview=True)
    scale: float = Param(1.0, essential=True, preview=True)


class ShiftScale(Block):
    block_id = "preprocess.shift_scale"
    version = "1.0.0"
    icon = "glyph-shift-scale"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = ShiftScaleParams

    def apply(self, spectra: SpectralDataset, params: ShiftScaleParams) -> SpectralDataset:
        # Step 1: scale * x + offset on the whole matrix
        with np.errstate(over="ignore"):
            X_new = params.scale * spectra.X + params.offset
        if np.isinf(X_new).any():
            too_large = "scale" if abs(params.scale) > abs(params.offset) else "offset"
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": too_large,
                    "reason": "constraint",
                    "constraint": "scale * x + offset must be a finite number",
                },
            )
        step = f"ShiftScale(offset={params.offset:g}, scale={params.scale:g})"
        return spectra.with_X(X_new, step=step)
