# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/pca_denoise.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (PCADenoising) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; uses deterministic scikit-learn
# PCA(svd_solver="full") and stores mean/loadings in fitted State.
"""
Block:          PCA denoising
Class:          preprocess
Ports:          in  -> spectra   : Spectra
                out -> spectra   : Spectra
                out -> transform : Transform
Reference:      Pedregosa et al. (2011), J. Mach. Learn. Res. 12, 2825-2830 (scikit-learn)
METHODS:        docs/METHODS.md#pca-denoise
Implementation: port of Orange-Spectroscopy (GPL-3.0-or-later) ``PCADenoising`` on scikit-learn
                ``PCA(svd_solver="full")`` (deterministic; osp's randomized solver and
                ``random_state`` are not needed)
Fitted:         Yes (mean and loadings learned in ``fit`` from training rows only)
Reviewer:       Quan

Each spectrum is projected onto the first A principal components of the training rows and
reconstructed: x~ = mean + (x - mean) V V^T. The reconstruction keeps the axis and the signal
unit; what is dropped is the variation beyond A components.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.preprocess import check_axis
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import ParamError


@dataclass(frozen=True)
class PCADenoiseParams:
    n_components: int = Param(5, min=1, essential=True, control="slider", preview=True)


class PCADenoise(Block):
    block_id = "preprocess.pca_denoise"
    version = "1.0.0"
    icon = "glyph-pca-denoise"
    references = ("pedregosa2011sklearn",)
    fitted = True
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = PCADenoiseParams
    implementation = ("scikit-learn", "sklearn.decomposition.PCA")

    def fit(self, spectra: SpectralDataset, params: PCADenoiseParams) -> State:
        X = spectra.X
        n, p = X.shape

        # Centring leaves at most n - 1 components with variance; a component beyond that is an
        # arbitrary direction of the null space and would change new spectra at random
        n_max = min(n - 1, p)
        if params.n_components > n_max:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "n_components", "reason": "constraint", "value": params.n_components},
            )

        # Step 1: Centre X with the training mean. Step 2: Full SVD (scikit-learn), keep the
        # first A loadings (p x A)
        from sklearn.decomposition import PCA as SklearnPCA  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        pca: Any = SklearnPCA(n_components=params.n_components, svd_solver="full")
        pca.fit(X)
        return State(
            {"n_components": params.n_components, "n_train": n, "axis_unit": spectra.axis.unit},
            {
                "mean": np.asarray(pca.mean_, dtype=np.float64),
                "loadings": np.asarray(pca.components_.T, dtype=np.float64),
                "axis": spectra.axis.values,
            },
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: PCADenoiseParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
    ) -> SpectralDataset:
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)
        mean, loadings = state.arrays["mean"], state.arrays["loadings"]

        # Step 3: Project onto the A training components and reconstruct
        reconstructed = mean + ((spectra.X - mean) @ loadings) @ loadings.T

        step = f"PCADenoise(n_components={state.values['n_components']}, rows={state.values['n_train']})"
        return spectra.with_X(reconstructed, step=step)
