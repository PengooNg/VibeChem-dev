# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/qda.py
"""
Block:          Quadratic discriminant analysis (QDA), binary and multi-class
Class:          model
Ports:          in  -> spectra     : Spectra (requires classes)
                in  -> y          : Table (optional; classes by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Pedregosa et al. (2011), JMLR 12, 2825-2830 (scikit-learn);
                Hastie, Tibshirani & Friedman (2009), The Elements of Statistical
                Learning, 2nd ed., §4.3
METHODS:        docs/METHODS.md#classification-metrics
Implementation: scikit-learn ``sklearn.discriminant_analysis.QuadraticDiscriminantAnalysis``
Fitted:         Yes (per-class means, rotations, scalings and priors)
Reviewer:       Quan

Each class gets a quadratic log-posterior score computed in NumPy from the stored rotations
and scalings; ``apply`` predicts the class with the largest score (ties go to the lowest
class index, classes sorted by label). Predictions have the columns ``row_index``,
``sample_id``, ``class_pred`` and ``score_<class>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.model._classify import (
    BLOCK_CLASS_TOO_SMALL,
    class_data,
    classifier_state,
    predict_classifier_table,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam


@dataclass(frozen=True)
class QDAParams:
    reg_param: float = Param(0.0, min=0.0, max=1.0, essential=True, control="slider")


def _singular_covariance(
    codes: NDArray[np.int64], names: list[str], n_variables: int, reg_param: float
) -> BlockInputError:
    """The typed error; names the smallest class if it has too few rows for the variables."""
    params: dict[str, ErrorParam] = {"reason": "singular_covariance"}
    counts = np.bincount(codes, minlength=len(names))
    g = int(counts.argmin())
    # n_g centred rows have rank n_g - 1; reg_param lifts the one zero singular value of
    # n_g = p rows, but not the p - n_g directions the rows do not span
    minimum = n_variables if reg_param > 0 else n_variables + 1
    if counts[g] < minimum:
        params |= {"class_name": names[g], "minimum": minimum, "found": int(counts[g])}
    error = BlockInputError(BLOCK_CLASS_TOO_SMALL, params)
    error.add_note(
        "QDA needs a full-rank covariance in every class: reduce variables first "
        "(for example PCA scores or variable selection before QDA)."
    )
    return error


class QDA(Block):
    block_id = "model.qda"
    version = "1.0.0"
    icon = "glyph-qda"
    references = ("pedregosa2011sklearn",)
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("classes",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = QDAParams
    implementation = (
        "scikit-learn",
        "sklearn.discriminant_analysis.QuadraticDiscriminantAnalysis",
    )
    tuning_param: ClassVar[str | None] = None

    def fit(
        self, spectra: SpectralDataset, params: QDAParams, y: SpectralDataset | Table | None = None
    ) -> State:
        spectra = attach_external_y(spectra, y, target="classes")
        from sklearn.discriminant_analysis import QuadraticDiscriminantAnalysis  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        # Step 1: Check class labels, finite X and at least two samples per class
        X, codes, names, _ = class_data(spectra, min_per_class=2)
        G = len(names)

        # Step 2: Fit scikit-learn QDA; collinearity warnings are replaced by the typed check
        qda: Any = QuadraticDiscriminantAnalysis(reg_param=params.reg_param, store_covariance=False)
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                qda.fit(X, codes)
        except (np.linalg.LinAlgError, ValueError) as exc:
            raise _singular_covariance(codes, names, X.shape[1], params.reg_param) from exc

        # Step 3: Store per-class means, rotations, scalings and priors as plain arrays
        arrays: dict[str, NDArray[np.float64]] = {
            "priors": np.asarray(qda.priors_, dtype=np.float64),
            "means": np.asarray(qda.means_, dtype=np.float64),
        }
        for g in range(G):
            R = np.asarray(qda.rotations_[g], dtype=np.float64)
            S = np.asarray(qda.scalings_[g], dtype=np.float64)
            if (
                S.size == 0
                or R.size == 0
                or np.any(~np.isfinite(R))
                or np.any(~np.isfinite(S))
                or np.any(S <= 0)
            ):
                raise _singular_covariance(codes, names, X.shape[1], params.reg_param)
            arrays[f"rotations_{g}"] = R
            arrays[f"scalings_{g}"] = S
        return classifier_state(
            spectra,
            names,
            model_type="qda",
            tuning_param=None,
            n_components=1,
            arrays=arrays,
            extra_values={"reg_param": params.reg_param},
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: QDAParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        # Step 4: Quadratic discriminant scores and the max rule
        return predict_classifier_table(state, spectra)
