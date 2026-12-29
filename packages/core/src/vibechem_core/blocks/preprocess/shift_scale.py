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
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError


@dataclass(frozen=True)
class ShiftScaleParams:
    offset: float = Param(0.0, essential=True, preview=True)
    scale: float = Param(1.0, essential=True, preview=True)


def require_finite(values: NDArray[np.float64], param_id: str, constraint: str) -> None:
    """``BLOCK_PARAM_INVALID`` when a result went beyond the number range (``inf``)."""
    if np.isinf(values).any():
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {"param_id": param_id, "reason": "constraint", "constraint": constraint},
        )


def shift_and_scale(
    values: NDArray[np.float64], scale: float, offset: float
) -> NDArray[np.float64]:
    """``scale * values + offset``, checked (also used by ``preprocess.scale``)."""
    with np.errstate(over="ignore"):
        result = scale * values + offset
    too_large = "scale" if abs(scale) > abs(offset) else "offset"
    require_finite(result, too_large, "scale * x + offset must be a finite number")
    return result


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
        X_new = shift_and_scale(spectra.X, params.scale, params.offset)
        step = f"ShiftScale(offset={params.offset:g}, scale={params.scale:g})"
        return spectra.with_X(X_new, step=step)
