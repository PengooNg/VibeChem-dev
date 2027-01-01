# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/lda.py
"""
Block:          Linear discriminant analysis (LDA), binary and multi-class
Class:          model
Ports:          in  -> spectra     : Spectra (requires classes)
                in  -> y          : Table (optional; classes by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Fisher (1936), Ann. Eugen. 7, 179-188; Pedregosa et al. (2011),
                JMLR 12, 2825-2830 (scikit-learn)
METHODS:        docs/METHODS.md#classification-metrics
Implementation: scikit-learn ``sklearn.discriminant_analysis.LinearDiscriminantAnalysis``
Fitted:         Yes (linear class coefficients, intercepts, priors and class means)
Reviewer:       Quan

Each spectrum gets one linear score per class; ``apply`` predicts the class with the largest
score (ties go to the lowest class index, classes sorted by label). Predictions have the
columns ``row_index``, ``sample_id``, ``class_pred`` and ``score_<class>`` (DATA_MODEL.md
§4.2 ``Results``). With two classes the stored coefficients are ``±0.5`` of scikit-learn's
binary coefficient vector, so ``score_<second> - score_<first>`` equals its decision value.
Every solver scores from the training mean, so scores can be compared between rows (AUC);
``shrinkage = auto`` needs ``lsqr`` or ``eigen``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, ClassVar

from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.model._classify import (
    class_data,
    classifier_state,
    fit_linear,
    predict_classifier_table,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.data import SpectralDataset


@dataclass(frozen=True)
class LDAParams:
    solver: str = Param(
        "svd", choices=("svd", "lsqr", "eigen"), essential=True, control="segmented"
    )
    shrinkage: str = Param(
        "none",
        choices=("none", "auto"),
        visible_if=("solver", ("lsqr", "eigen")),
        essential=True,
        control="segmented",
    )


class LDA(Block):
    block_id = "model.lda"
    version = "1.0.1"
    icon = "glyph-lda"
    references = ("fisher1936lda", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("classes",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = LDAParams
    implementation = (
        "scikit-learn",
        "sklearn.discriminant_analysis.LinearDiscriminantAnalysis",
    )
    tuning_param: ClassVar[str | None] = None

    def fit(
        self, spectra: SpectralDataset, params: LDAParams, y: SpectralDataset | Table | None = None
    ) -> State:
        spectra = attach_external_y(spectra, y, target="classes")
        # Step 1: Check class labels, finite X and at least two samples per class
        X, codes, names, _ = class_data(spectra, min_per_class=2)
        G = len(names)

        # Step 2: Fit scikit-learn LDA (singular covariance -> typed error)
        coef, intercept, priors, means = fit_linear(X, codes, G, params.solver, params.shrinkage)

        # Step 3: Store per-class linear scores (two-class split for exact decision values)
        return classifier_state(
            spectra,
            names,
            model_type="lda",
            tuning_param=None,
            n_components=1,
            arrays={
                "coef": coef,
                "intercept": intercept,
                "priors": priors,
                "means": means,
            },
            extra_values={"solver": params.solver, "shrinkage": params.shrinkage},
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: LDAParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        # Step 4: Score each row by all linear discriminants and take the max rule
        return predict_classifier_table(state, spectra)
