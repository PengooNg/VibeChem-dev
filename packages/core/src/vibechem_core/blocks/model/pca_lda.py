# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/pca_lda.py
"""
Block:          PCA-LDA (principal component analysis followed by linear discriminant analysis)
Class:          model
Ports:          in  -> spectra     : Spectra (requires classes)
                in  -> y          : Table (optional; classes by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Pedregosa et al. (2011), JMLR 12, 2825-2830 (scikit-learn);
                Wold, Esbensen & Geladi (1987), Chemom. Intell. Lab. Syst. 2, 37-52
METHODS:        docs/METHODS.md#classification-metrics
Implementation: scikit-learn ``sklearn.decomposition.PCA`` + ``LinearDiscriminantAnalysis``
Fitted:         Yes (PCA loadings and one LDA fit per component count 1 ... A)
Reviewer:       Quan

X is centred and projected on A sign-fixed PCA loadings; an LDA is fitted on the first
``k = 1 ... A`` scores and its linear coefficients are stored for every ``k``. ``apply``
uses all A components; ``predict_sweep`` gives the scores of the prior baseline and every
``k = 1 ... A``. ``n_components`` above ``n_min = min(n - 1, p, rank(X))`` is capped with
warning ``BLOCK_PCA_LDA_COMPONENTS_CAPPED`` in ``search_max`` mode and is a ``ParamError``
in ``fixed`` mode. Predictions have the columns ``row_index``, ``sample_id``,
``class_pred`` and ``score_<class>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.model._classify import (
    class_data,
    class_priors,
    classifier_state,
    fit_linear,
    predict_classifier_table,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.blocks.model.pcr import _fit_pca  # pyright: ignore[reportPrivateUsage]
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError, VibeChemWarning

# Warning: n_components was above n_min = min(n - 1, p, rank(X)) and was capped (``from``, ``to``).
BLOCK_PCA_LDA_COMPONENTS_CAPPED = "BLOCK_PCA_LDA_COMPONENTS_CAPPED"


@dataclass(frozen=True)
class PCALDAParams:
    n_components: int = Param(10, min=1, essential=True, control="slider")
    n_components_mode: str = Param(
        "search_max", choices=("search_max", "fixed"), essential=True, control="segmented"
    )
    solver: str = Param("svd", choices=("svd", "lsqr", "eigen"), control="segmented")
    shrinkage: str = Param(
        "none",
        choices=("none", "auto"),
        visible_if=("solver", ("lsqr", "eigen")),
        control="segmented",
    )


class PCALDA(Block):
    block_id = "model.pca_lda"
    version = "1.0.0"
    icon = "glyph-pca-lda"
    references = ("fisher1936lda", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("classes",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = PCALDAParams
    implementation = (
        "scikit-learn",
        "sklearn.decomposition.PCA + LinearDiscriminantAnalysis",
    )
    tuning_param: ClassVar[str | None] = "n_components"

    def fit(
        self,
        spectra: SpectralDataset,
        params: PCALDAParams,
        y: SpectralDataset | Table | None = None,
    ) -> State:
        spectra = attach_external_y(spectra, y, target="classes")
        # Step 1: Check class labels, finite X and at least two samples per class
        X, codes, names, _ = class_data(spectra, min_per_class=2)
        n, p = X.shape
        G = len(names)

        # Step 2: Full-SVD PCA and the component cap n_min = min(n - 1, p, rank(X))
        pca, rank = _fit_pca(X)
        n_min = min(n - 1, p, rank)
        if n_min < 1:
            raise _param_invalid("n_train >= 2 and rank(X) >= 1")
        a = params.n_components
        if a > n_min and params.n_components_mode == "fixed":
            raise _param_invalid(f"1 <= n_components <= {n_min}")
        if a > n_min:
            warnings.warn(
                VibeChemWarning(BLOCK_PCA_LDA_COMPONENTS_CAPPED, {"from": a, "to": n_min}),
                stacklevel=2,
            )
            a = n_min

        # Step 3: Sign-fixed PCA loadings and centred scores of the training rows
        x_mean = np.asarray(pca.mean_, dtype=np.float64)
        loadings = np.asarray(pca.components_[:a].T, dtype=np.float64).copy()
        loadings *= np.sign(loadings[np.abs(loadings).argmax(axis=0), np.arange(a)])
        scores = (X - x_mean) @ loadings

        # Step 4: LDA on the first k PCA scores for every k = 1 ... A
        sweep_coef = np.zeros((a, G, a), dtype=np.float64)
        sweep_intercept = np.zeros((a, G), dtype=np.float64)
        priors = class_priors(codes, G)
        for k in range(1, a + 1):
            coef, intercept, priors, _ = fit_linear(
                scores[:, :k], codes, G, params.solver, params.shrinkage
            )
            sweep_coef[k - 1, :, :k] = coef
            sweep_intercept[k - 1] = intercept

        return classifier_state(
            spectra,
            names,
            model_type="pca_lda",
            tuning_param="n_components",
            n_components=a,
            arrays={
                "x_mean": x_mean,
                "loadings": loadings,
                "sweep_coef": sweep_coef,
                "sweep_intercept": sweep_intercept,
                "priors": priors,
            },
            extra_values={
                "n_components_mode": params.n_components_mode,
                "solver": params.solver,
                "shrinkage": params.shrinkage,
            },
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: PCALDAParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        # Step 5: PCA scores -> stored LDA at all fitted components -> max rule
        return predict_classifier_table(state, spectra)


def _param_invalid(constraint: str) -> ParamError:
    return ParamError(
        BLOCK_PARAM_INVALID,
        {"param_id": "n_components", "reason": "constraint", "constraint": constraint},
    )
