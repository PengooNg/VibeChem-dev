# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/ridge.py
"""
Block:          Ridge regression (L2 penalised least squares)
Class:          model
Ports:          in  -> spectra     : Spectra (requires y)
                in  -> y          : Table (optional; y by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Hoerl & Kennard (1970); Pedregosa et al. (2011)
METHODS:        docs/METHODS.md#ridge (choice N36)
Implementation: scikit-learn ``Ridge``, wrapped
Fitted:         Yes (means and coefficients learned in ``fit``)
Reviewer:       Quan

Least squares with an L2 penalty on the coefficients, fitted with an intercept:
B = (X0'X0 + alpha I)^-1 X0'Y0 on mean-centred X0 and Y0 (X is not scaled, Q4).
The intercept is not penalised. ``alpha`` is the penalty strength; tune it as a model
option of the grid search or nested CV search space. More variables than samples is
allowed. The predictions table has the columns ``row_index``, ``sample_id`` and
``y_pred_<column>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, FittedRows, Param, State, port
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.blocks.model.pls import (
    _checked_X,  # pyright: ignore[reportPrivateUsage]
    _no_nan,  # pyright: ignore[reportPrivateUsage]
    _response,  # pyright: ignore[reportPrivateUsage]
    _table,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError


@dataclass(frozen=True)
class RidgeParams:
    alpha: float = Param(0.001, min=1e-10, essential=True, control="slider")


class Ridge(Block):
    block_id = "model.ridge"
    version = "1.0.0"
    icon = "glyph-ridge"
    references = ("hoerl1970ridge", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("y",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = RidgeParams
    implementation = ("scikit-learn", "sklearn.linear_model.Ridge")
    tuning_param: ClassVar[str | None] = None

    def fit(
        self,
        spectra: SpectralDataset,
        params: RidgeParams,
        y: SpectralDataset | Table | None = None,
    ) -> State:
        spectra = attach_external_y(spectra, y, target="y")
        from sklearn.linear_model import Ridge as SklearnRidge  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        Y = _response(spectra)
        X = _no_nan(spectra.X, Y)
        if bool((np.ptp(Y, axis=0) == 0).all()):
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
        x_mean = X.mean(axis=0)
        y_mean = Y.mean(axis=0)

        # Step 1: Centre X and Y with the training means
        X0, Y0 = X - x_mean, Y - y_mean

        # Step 2: Solve the penalised least squares (scikit-learn Ridge)
        model: Any = SklearnRidge(alpha=float(params.alpha), fit_intercept=False)
        model.fit(X0, Y0)
        coefficients = np.asarray(model.coef_, dtype=np.float64).reshape(Y.shape[1], X.shape[1]).T

        # Step 3: Store xbar, ybar and B
        return _linear_state(spectra, x_mean, y_mean, coefficients)

    def apply(
        self,
        spectra: SpectralDataset,
        params: RidgeParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        X = _checked_X(spectra, state)
        a = state.arrays

        # Step 4: y = y_mean + (x - x_mean) B
        y_pred = a["y_mean"] + (X - a["x_mean"]) @ a["coefficients"]
        return _table(spectra, state, y_pred)


def _linear_state(
    spectra: SpectralDataset,
    x_mean: NDArray[np.float64],
    y_mean: NDArray[np.float64],
    coefficients: NDArray[np.float64],
) -> State:
    """Steps 1-3 of METHODS.md#ridge: shared state of Ridge, Lasso and Elastic Net."""
    p, k = coefficients.shape
    arrays: dict[str, NDArray[np.float64]] = {
        "x_mean": x_mean,
        "y_mean": y_mean,
        "x_std": np.ones(p, dtype=np.float64),
        "y_std": np.ones(k, dtype=np.float64),
        "coefficients": coefficients,
        "axis": spectra.axis.values,
    }
    return State(
        {
            "n_components": 1,
            "tuning_param": None,
            "y_columns": list(spectra.y_columns),
            "axis_unit": spectra.axis.unit,
            "y_transform": False,
        },
        arrays,
        fitted_rows=FittedRows.from_spectra(spectra),
    )
