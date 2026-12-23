# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/elastic_net.py
"""
Block:          Elastic Net regression (mixed L1 and L2 penalty)
Class:          model
Ports:          in  -> spectra     : Spectra (requires y)
                in  -> y          : Table (optional; y by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Zou & Hastie (2005); Pedregosa et al. (2011)
METHODS:        docs/METHODS.md#elastic-net (choice N36)
Implementation: scikit-learn ``ElasticNet``, wrapped
Fitted:         Yes (means and coefficients learned in ``fit``)
Reviewer:       Quan

Least squares with a mixed L1 and L2 penalty on the coefficients, fitted with an
intercept: for each Y column b = argmin ||y0 - X0 b||^2 / (2n) + alpha l1_ratio ||b||_1
+ alpha (1 - l1_ratio) ||b||^2 / 2 on mean-centred X0 and Y0 (X is not scaled, Q4).
``alpha`` is the penalty strength and ``l1_ratio`` in [0.01, 1] sets the L1 share
(1 is the Lasso); tune both as model options of the grid search or nested CV search
space. Coordinate descent uses the fixed ``tol`` = 1e-6 and cyclic selection; a fit
that reaches ``max_iter`` warns ``BLOCK_SOLVER_NOT_CONVERGED`` and keeps its last
coefficients. The predictions table has the columns ``row_index``, ``sample_id`` and
``y_pred_<column>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.blocks.model.lasso import (
    TOL,  # pyright: ignore[reportPrivateUsage]
    _warn_if_not_converged,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.model.pls import (
    _checked_X,  # pyright: ignore[reportPrivateUsage]
    _no_nan,  # pyright: ignore[reportPrivateUsage]
    _response,  # pyright: ignore[reportPrivateUsage]
    _table,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.model.ridge import _linear_state  # pyright: ignore[reportPrivateUsage]
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError


@dataclass(frozen=True)
class ElasticNetParams:
    alpha: float = Param(0.001, min=1e-10, essential=True, control="slider")
    l1_ratio: float = Param(0.5, min=0.01, max=1.0, essential=True, control="slider")
    max_iter: int = Param(10000, min=1, advanced=True)


class ElasticNet(Block):
    block_id = "model.elastic_net"
    version = "1.0.0"
    icon = "glyph-elastic-net"
    references = ("zou2005elasticnet", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("y",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = ElasticNetParams
    implementation = ("scikit-learn", "sklearn.linear_model.ElasticNet")
    tuning_param: ClassVar[str | None] = None

    def fit(
        self,
        spectra: SpectralDataset,
        params: ElasticNetParams,
        y: SpectralDataset | Table | None = None,
    ) -> State:
        spectra = attach_external_y(spectra, y, target="y")
        from sklearn.linear_model import ElasticNet as SklearnElasticNet  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        Y = _response(spectra)
        X = _no_nan(spectra.X, Y)
        if bool((np.ptp(Y, axis=0) == 0).all()):
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
        x_mean = X.mean(axis=0)
        y_mean = Y.mean(axis=0)

        # Step 1: Centre X and Y with the training means
        X0, Y0 = X - x_mean, Y - y_mean

        # Step 2: Coordinate descent, each Y column on its own (scikit-learn ElasticNet),
        # with a warning if a fit reaches max_iter
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            model: Any = SklearnElasticNet(
                alpha=float(params.alpha),
                l1_ratio=float(params.l1_ratio),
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
        params: ElasticNetParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        X = _checked_X(spectra, state)
        a = state.arrays

        # Step 4: y = y_mean + (x - x_mean) B
        y_pred = a["y_mean"] + (X - a["x_mean"]) @ a["coefficients"]
        return _table(spectra, state, y_pred)
