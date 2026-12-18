# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/smooth.py
"""
Block:          Gaussian, moving-average and median smoothing
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      Virtanen et al. (2020), Nat. Methods 17, 261-272 (SciPy)
METHODS:        docs/METHODS.md#smooth
Implementation: wraps scipy.ndimage.gaussian_filter1d, uniform_filter1d and median_filter
                (one call on the whole matrix along the axis, mode "nearest" as Quasar's
                GaussianSmoothing)
Fitted:         No (row-wise transform; safe inside CV without refitting)
Reviewer:       Quan

``sigma`` (Gaussian) and ``window`` (moving average, median) are in axis points, like
the Savitzky-Golay window. Edges repeat the edge value. Quasar's NaN interpolation is
not ported: blocks never receive NaN (METHODS.md N1).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import cast

import numpy as np
from scipy.ndimage import (  # pyright: ignore[reportMissingTypeStubs]
    gaussian_filter1d,  # pyright: ignore[reportUnknownVariableType]
    median_filter,  # pyright: ignore[reportUnknownVariableType]
    uniform_filter1d,  # pyright: ignore[reportUnknownVariableType]
)

from vibechem_core.block import Block, Param, port
from vibechem_core.data import SpectralDataset

METHODS = ("gaussian", "moving_average", "median")


@dataclass(frozen=True)
class SmoothParams:
    method: str = Param("gaussian", choices=METHODS)
    sigma: float = Param(10.0, min=0.1, unit="points", visible_if=("method", ("gaussian",)))
    window: int = Param(
        5, min=3, odd_only=True, unit="points", visible_if=("method", ("moving_average", "median"))
    )


class Smooth(Block):
    block_id = "preprocess.smooth"
    version = "1.0.0"
    icon = "glyph-smooth"
    references = ("virtanen2020scipy",)
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = SmoothParams

    def apply(self, spectra: SpectralDataset, params: SmoothParams) -> SpectralDataset:
        X = spectra.X

        # Step 1: Pad each spectrum by repeating its edge values (mode "nearest", inside the
        # SciPy call). Step 2: Filter every spectrum along the axis with the chosen kernel
        if params.method == "gaussian":
            X_smooth = cast(
                np.ndarray, gaussian_filter1d(X, params.sigma, axis=1, mode="nearest", truncate=4.0)
            )
            size = f"sigma={params.sigma:g}"
        elif params.method == "moving_average":
            X_smooth = cast(np.ndarray, uniform_filter1d(X, params.window, axis=1, mode="nearest"))
            size = f"window={params.window}"
        else:
            X_smooth = cast(np.ndarray, median_filter(X, size=(1, params.window), mode="nearest"))
            size = f"window={params.window}"

        # Step 3: Same axis and signal unit
        return spectra.with_X(X_smooth, step=f"Smooth(method={params.method}, {size})")
