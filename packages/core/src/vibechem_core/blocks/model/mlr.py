# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/mlr.py
"""
Block:          Multiple linear regression (MLR)
Class:          model
Ports:          in  -> spectra     : Spectra (requires y)
                in  -> y          : Table (optional; y by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Draper & Smith (1998); Martens & Naes (1989)
METHODS:        docs/METHODS.md#mlr (choice N35)
Implementation: ``model.pcr`` fit with A = p (scikit-learn ``PCA(svd_solver="full")``);
                no extra dependency
Fitted:         Yes (means, loadings, scores, Y loadings and coefficients learned in ``fit``)
Reviewer:       Quan

Ordinary least squares of Y on every X variable, with an intercept, computed as PCR with all
p components (same PCR state layout, value ``tuning_param`` = null). The centred training X
must have rank p; otherwise the block raises ``BLOCK_MLR_UNDERDETERMINED`` with the fix to
select variables first. The predictions table has the columns ``row_index``, ``sample_id``
and ``y_pred_<column>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, NoParams, State, port
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.blocks.model.pcr import (
    _fit_pca,  # pyright: ignore[reportPrivateUsage]
    _pcr_state,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.model.pls import (
    _checked_X,  # pyright: ignore[reportPrivateUsage]
    _no_nan,  # pyright: ignore[reportPrivateUsage]
    _response,  # pyright: ignore[reportPrivateUsage]
    _table,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError

# Node error: the centred training X has rank below p (``n_train``, ``n_variables``, ``rank``).
BLOCK_MLR_UNDERDETERMINED = "BLOCK_MLR_UNDERDETERMINED"


class MLR(Block):
    block_id = "model.mlr"
    version = "1.0.0"
    icon = "glyph-mlr"
    references = ("draper1998regression", "martens1989", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("y",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = NoParams
    implementation = ("scikit-learn", "sklearn.decomposition.PCA")
    tuning_param: ClassVar[str | None] = None

    def fit(
        self,
        spectra: SpectralDataset,
        params: NoParams,  # noqa: ARG002
        y: SpectralDataset | Table | None = None,
    ) -> State:
        spectra = attach_external_y(spectra, y, target="y")
        Y = _response(spectra)
        X = _no_nan(spectra.X, Y)
        n, p = X.shape
        if n < 2:
            raise BlockInputError(
                BLOCK_MLR_UNDERDETERMINED,
                {"n_train": n, "n_variables": p, "rank": 0},
            )

        # Step 1: Centre X and Y with the training means
        # Step 2: SVD of X0 and its numerical rank r (the PCR rule)
        pca, rank = _fit_pca(X)

        # Step 3: r < p -> least squares has no unique solution
        if rank < p:
            raise BlockInputError(
                BLOCK_MLR_UNDERDETERMINED,
                {"n_train": n, "n_variables": p, "rank": rank},
            )
        if bool((np.ptp(Y, axis=0) == 0).all()):
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})

        # Step 4: PCR fit with A = p, plus state value tuning_param = null (no LV sweep)
        pcr = _pcr_state(spectra, pca, p)
        return State(
            {**pcr.values, "tuning_param": None},
            pcr.arrays,
            fitted_rows=pcr.fitted_rows,
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: NoParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        X = _checked_X(spectra, state)
        a = state.arrays

        # Step 5: y = y_mean + (x - x_mean) B
        y_pred = a["y_mean"] + (X - a["x_mean"]) @ a["coefficients"]
        return _table(spectra, state, y_pred)
