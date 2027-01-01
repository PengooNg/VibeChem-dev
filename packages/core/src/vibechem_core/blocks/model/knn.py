# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/knn.py
"""
Block:          k-nearest neighbours (kNN) classifier
Class:          model
Ports:          in  -> spectra     : Spectra (requires classes)
                in  -> y          : Table (optional; classes by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Fix & Hodges (1951), USAF School of Aviation Medicine; Cover & Hart (1967),
                IEEE Trans. Inf. Theory 13(1), 21-27; Pedregosa et al. (2011), JMLR 12,
                2825-2830 (scikit-learn)
METHODS:        docs/METHODS.md#classification-metrics
Implementation: scikit-learn ``sklearn.neighbors.KNeighborsClassifier``
Fitted:         Yes (training rows, class codes and priors)
Reviewer:       Quan

Scores are the class vote fractions (or inverse-distance weights) from
scikit-learn's ``predict_proba`` over the training rows; ``apply`` predicts the class with
the largest score (ties go to the lowest class index, classes sorted by label). Predictions
have the columns ``row_index``, ``sample_id``, ``class_pred`` and ``score_<class>``
(DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.model._classify import (
    BLOCK_CLASS_TOO_SMALL,
    class_data,
    class_priors,
    classifier_state,
    predict_classifier_table,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError


@dataclass(frozen=True)
class KNNParams:
    n_neighbors: int = Param(5, min=1, essential=True, control="slider")
    weights: str = Param(
        "uniform", choices=("uniform", "distance"), essential=True, control="segmented"
    )
    metric: str = Param(
        "euclidean",
        choices=("euclidean", "manhattan", "cosine"),
        essential=True,
        control="segmented",
    )


class KNN(Block):
    block_id = "model.knn"
    version = "1.0.0"
    icon = "glyph-knn"
    references = ("cover1967knn", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("classes",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = KNNParams
    implementation = ("scikit-learn", "sklearn.neighbors.KNeighborsClassifier")
    tuning_param: ClassVar[str | None] = None

    def fit(
        self, spectra: SpectralDataset, params: KNNParams, y: SpectralDataset | Table | None = None
    ) -> State:
        spectra = attach_external_y(spectra, y, target="classes")
        from sklearn.neighbors import KNeighborsClassifier  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        # Step 1: Check class labels, finite X and enough training rows for k neighbours
        X, codes, names, _ = class_data(spectra)
        n_train = X.shape[0]
        G = len(names)
        if params.n_neighbors > n_train:
            raise BlockInputError(
                BLOCK_CLASS_TOO_SMALL,
                {
                    "reason": "too_few_samples",
                    "minimum": params.n_neighbors,
                    "found": n_train,
                },
            )

        # Step 2: Fit scikit-learn KNeighborsClassifier to validate the neighbour settings
        model: Any = KNeighborsClassifier(
            n_neighbors=params.n_neighbors,
            weights=params.weights,
            metric=params.metric,
        )
        model.fit(X, codes)

        # Step 3: Store training rows, class codes and priors as plain arrays
        return classifier_state(
            spectra,
            names,
            model_type="knn",
            tuning_param=None,
            n_components=1,
            arrays={
                "X_train": X,
                "y_codes": codes.astype(np.int64),
                "priors": class_priors(codes, G),
            },
            extra_values={
                "n_neighbors": params.n_neighbors,
                "weights": params.weights,
                "metric": params.metric,
            },
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: KNNParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        # Step 4: Class vote fractions of the nearest training rows and the max rule
        return predict_classifier_table(state, spectra)
