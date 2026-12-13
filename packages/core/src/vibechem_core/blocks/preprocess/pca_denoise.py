# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/pca_denoise.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (PCADenoising) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c
# (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; uses scikit-learn PCA.
"""
Block:          PCA denoising
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
                out -> transform : Transform
Reference:      Wold et al. (1987), Proc. NATO ASI, 147-167
METHODS:        docs/METHODS.md#pca_denoise
Implementation: port of orange-spectroscopy PCADenoising (sklearn PCA wrapper)
Fitted:         Yes (PCA fitted on training rows)
Reviewer:       Quan

Reconstructs spectra from the first N principal components.
N can be fixed or chosen by cross-validation (not implemented in v1).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from sklearn.decomposition import PCA  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA, check_axis
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError


@dataclass(frozen=True)
class PCADenoiseParams:
    n_components: int = Param(10, min=1)
    svd_solver: str = Param("full", choices=("full", "randomized", "arpack"))


class PCADenoise(Block):
    block_id = "preprocess.pca_denoise"
    version = "1.0.0"
    icon = "glyph-pca-denoise"
    references = ("wold1987pca",)
    fitted = True
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = PCADenoiseParams

    def fit(
        self,
        spectra: SpectralDataset,
        params: PCADenoiseParams,
    ) -> State:
        X = spectra.X
        n, p = X.shape

        # Step 1: Check n_components constraint
        n_components = min(params.n_components, n - 1, p - 1)
        if n_components < 1:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "n_components", "reason": "constraint", "value": params.n_components},
            )

        # Step 2: Check for constant columns (zero variance) - PCA would produce NaN
        X_centred = X - X.mean(axis=0)
        col_var = X_centred.var(axis=0, ddof=1)
        if np.any(col_var == 0):
            const_cols: list[ErrorParam] = [int(c) for c in np.flatnonzero(col_var == 0)]
            raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"columns": const_cols})

        # Step 3: Fit PCA on training data (centred)
        pca: Any = PCA(n_components=n_components, svd_solver=params.svd_solver)
        pca.fit(X_centred)

        # Step 3: Store fitted state
        values = {
            "n_components": n_components,
            "svd_solver": params.svd_solver,
            "axis_unit": spectra.axis.unit,
        }
        arrays = {
            "mean": X.mean(axis=0),
            "components": np.asarray(pca.components_, dtype=np.float64),
            "explained_variance": np.asarray(pca.explained_variance_, dtype=np.float64),
            "explained_variance_ratio": np.asarray(pca.explained_variance_ratio_, dtype=np.float64),
            "axis": spectra.axis.values,
        }
        return State(values, arrays)

    def apply(
        self,
        spectra: SpectralDataset,
        params: PCADenoiseParams,  # noqa: ARG002 (n_components read from state)
        state: State,
    ) -> SpectralDataset:
        X = spectra.X
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)

        mean = state.arrays["mean"]
        components = state.arrays["components"]  # (n_components, p)
        n_components = state.values["n_components"]

        # Step 4: Centre the new data using training mean
        X_centred = X - mean

        # Step 5: Project onto components and reconstruct
        # scores = X_centred @ components.T  (n, n_components)
        # X_reconstructed = scores @ components + mean
        scores = X_centred @ components.T
        X_reconstructed = scores @ components + mean

        step = f"PCADenoise(n_components={n_components})"
        return spectra.with_X(X_reconstructed, step=step)


class PCADenoiseFixed(PCADenoise):
    """Alias for fixed n_components (default)."""

    block_id = "preprocess.pca_denoise_fixed"
    icon = "glyph-pca-denoise-fixed"
