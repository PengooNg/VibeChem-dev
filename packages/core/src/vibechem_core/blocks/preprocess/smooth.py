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
the Savitzky-Golay window; a ``window`` longer than the spectrum is refused, and an axis whose
steps deviate by more than 1 % from the mean step gives the warning ``BLOCK_AXIS_NOT_UNIFORM``
(the smoothing width then varies along the axis). Edges repeat the edge value. Quasar's NaN interpolation is
not ported: blocks never receive NaN (METHODS.md N1).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import cast

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.blocks.preprocess import (
    BLOCK_AXIS_NOT_UNIFORM,
    MAX_SPACING_DEVIATION,
    spacing_deviation,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError, VibeChemWarning

METHODS = ("gaussian", "moving_average", "median")


@dataclass(frozen=True)
class SmoothParams:
    method: str = Param(
        "gaussian", choices=METHODS, essential=True, control="segmented", preview=True
    )
    sigma: float = Param(
        10.0,
        min=0.1,
        unit="points",
        visible_if=("method", ("gaussian",)),
        essential=True,
        control="slider",
        preview=True,
    )
    window: int = Param(
        5,
        min=3,
        odd_only=True,
        unit="points",
        visible_if=("method", ("moving_average", "median")),
        essential=True,
        control="slider",
        preview=True,
    )


class Smooth(Block):
    block_id = "preprocess.smooth"
    version = "1.0.1"
    icon = "glyph-smooth"
    references = ("virtanen2020scipy",)
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = SmoothParams

    def apply(self, spectra: SpectralDataset, params: SmoothParams) -> SpectralDataset:
        from scipy.ndimage import (  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]
            gaussian_filter1d,  # pyright: ignore[reportUnknownVariableType]
            median_filter,  # pyright: ignore[reportUnknownVariableType]
            uniform_filter1d,  # pyright: ignore[reportUnknownVariableType]
        )

        X = spectra.X
        if params.method != "gaussian" and params.window > spectra.n_variables:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "window", "reason": "constraint", "value": params.window},
            )
        deviation = spacing_deviation(spectra.axis.values) if spectra.n_variables > 1 else 0.0
        if deviation > MAX_SPACING_DEVIATION:
            warnings.warn(
                VibeChemWarning(BLOCK_AXIS_NOT_UNIFORM, {"max_deviation": deviation}),
                stacklevel=2,
            )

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
