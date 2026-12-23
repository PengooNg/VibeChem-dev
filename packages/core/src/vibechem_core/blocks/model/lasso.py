# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/lasso.py
"""
Block:          Lasso regression (L1 penalised least squares)
Class:          model
Ports:          in  -> spectra     : Spectra (requires y)
                in  -> y          : Table (optional; y by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Tibshirani (1996); Pedregosa et al. (2011)
METHODS:        docs/METHODS.md#lasso (choice N36)
Implementation: scikit-learn ``Lasso``, wrapped
Fitted:         Yes (means and coefficients learned in ``fit``)
Reviewer:       Quan

Least squares with an L1 penalty on the coefficients, fitted with an intercept:
for each Y column b = argmin ||y0 - X0 b||^2 / (2n) + alpha ||b||_1 on mean-centred
X0 and Y0 (X is not scaled, Q4). The penalty sets coefficients to exactly zero.
``alpha`` is the penalty strength; tune it as a model option of the grid search or
nested CV search space. Coordinate descent uses the fixed ``tol`` = 1e-6 and cyclic
selection; a fit that reaches ``max_iter`` warns ``BLOCK_SOLVER_NOT_CONVERGED`` and
keeps its last coefficients. The predictions table has the columns ``row_index``,
``sample_id`` and ``y_pred_<column>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.blocks.model.pls import (
    _checked_X,  # pyright: ignore[reportPrivateUsage]
    _no_nan,  # pyright: ignore[reportPrivateUsage]
    _response,  # pyright: ignore[reportPrivateUsage]
    _table,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.model.ridge import _linear_state  # pyright: ignore[reportPrivateUsage]
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning

# Warning: coordinate descent reached max_iter before meeting its tolerance (``max_iter``).
BLOCK_SOLVER_NOT_CONVERGED = "BLOCK_SOLVER_NOT_CONVERGED"
# Coordinate-descent stopping tolerance (N36; not a parameter).
TOL = 1e-6


@dataclass(frozen=True)
class LassoParams:
    alpha: float = Param(0.001, min=1e-10, essential=True, control="slider")
    max_iter: int = Param(10000, min=1, advanced=True)


class Lasso(Block):
    block_id = "model.lasso"
    version = "1.0.0"
    icon = "glyph-lasso"
    references = ("tibshirani1996lasso", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("y",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = LassoParams
    implementation = ("scikit-learn", "sklearn.linear_model.Lasso")
    tuning_param: ClassVar[str | None] = None

    def fit(
        self,
        spectra: SpectralDataset,
        params: LassoParams,
        y: SpectralDataset | Table | None = None,
    ) -> State:
        spectra = attach_external_y(spectra, y, target="y")
        from sklearn.linear_model import Lasso as SklearnLasso  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        Y = _response(spectra)
        X = _no_nan(spectra.X, Y)
        if bool((np.ptp(Y, axis=0) == 0).all()):
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
        x_mean = X.mean(axis=0)
        y_mean = Y.mean(axis=0)

        # Step 1: Centre X and Y with the training means
        X0, Y0 = X - x_mean, Y - y_mean

        # Step 2: Coordinate descent, each Y column on its own (scikit-learn Lasso), with
        # a warning if a fit reaches max_iter
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            model: Any = SklearnLasso(
                alpha=float(params.alpha),
                fit_intercept=False,
                max_iter=params.max_iter,
                tol=TOL,
                selection="cyclic",
            )
            model.fit(X0, Y0)
        _warn_if_not_converged(caught, params.max_iter)
        coefficients = np.asarray(model.coef_, dtype=np.float64).reshape(Y.shape[1], X.shape[1]).T

        # Step 3: Store xbar, ybar and B
        return _linear_state(spectra, x_mean, y_mean, coefficients)

    def apply(
        self,
        spectra: SpectralDataset,
        params: LassoParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        X = _checked_X(spectra, state)
        a = state.arrays

        # Step 4: y = y_mean + (x - x_mean) B
        y_pred = a["y_mean"] + (X - a["x_mean"]) @ a["coefficients"]
        return _table(spectra, state, y_pred)


def _warn_if_not_converged(caught: list[warnings.WarningMessage], max_iter: int) -> None:
    """Warn ``BLOCK_SOLVER_NOT_CONVERGED`` once; re-emit any other captured warning."""
    from sklearn.exceptions import ConvergenceWarning  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    not_converged = False
    for record in caught:
        if issubclass(record.category, ConvergenceWarning):
            not_converged = True
        else:
            warnings.warn(record.message, record.category, stacklevel=3)
    if not_converged:
        warnings.warn(
            VibeChemWarning(BLOCK_SOLVER_NOT_CONVERGED, {"max_iter": max_iter}),
            stacklevel=3,
        )
