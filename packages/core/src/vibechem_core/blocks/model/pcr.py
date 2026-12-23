# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/pcr.py
"""
Block:          Principal component regression (PCR)
Class:          model
Ports:          in  -> spectra     : Spectra (requires y)
                in  -> y          : Table (optional; y by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Massy (1965); Martens & Naes (1989); Mevik & Wehrens (2007)
METHODS:        docs/METHODS.md#pcr (choice N35)
Implementation: scikit-learn ``PCA(svd_solver="full")``, wrapped; Y loadings and explained
                variance own NumPy
Fitted:         Yes (means, loadings, scores, Y loadings and coefficients learned in ``fit``)
Reviewer:       Quan

``n_components`` A is the number of principal components kept (default 20);
``n_components_mode`` works as in ``model.pls``: ``search_max`` caps A at
n_min = min(n_train - 1, p, rank(X)) with warning ``BLOCK_PCR_COMPONENTS_CAPPED``; ``fixed``
above n_min does not run. X and Y are mean-centred only (N35). The state uses the
``model.pls`` layout, so :func:`predict_sweep` and :func:`truncate` of ``model.pls`` give the
predictions for every component count 1 ... A. The predictions table has the columns
``row_index``, ``sample_id`` and ``y_pred_<column>`` (DATA_MODEL.md §4.2 ``Results``).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_PARAM_INVALID,
    Block,
    FittedRows,
    Param,
    State,
    port,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.blocks.model.pls import (
    _checked_X,  # pyright: ignore[reportPrivateUsage]
    _no_nan,  # pyright: ignore[reportPrivateUsage]
    _response,  # pyright: ignore[reportPrivateUsage]
    _table,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning

# Warning: the searched maximum component count was above n_min and was capped (``from``, ``to``).
BLOCK_PCR_COMPONENTS_CAPPED = "BLOCK_PCR_COMPONENTS_CAPPED"


@dataclass(frozen=True)
class PCRParams:
    n_components: int = Param(20, min=1, essential=True, control="slider")
    n_components_mode: str = Param(
        "search_max", choices=("search_max", "fixed"), essential=True, control="segmented"
    )


class PCR(Block):
    block_id = "model.pcr"
    version = "1.0.1"
    icon = "glyph-pcr"
    references = ("massy1965pcr", "martens1989", "mevik2007pls", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("y",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = PCRParams
    implementation = ("scikit-learn", "sklearn.decomposition.PCA")
    tuning_param: ClassVar[str | None] = "n_components"

    def fit(
        self, spectra: SpectralDataset, params: PCRParams, y: SpectralDataset | Table | None = None
    ) -> State:
        spectra = attach_external_y(spectra, y, target="y")
        Y = _response(spectra)
        X = _no_nan(spectra.X, Y)
        n, p = X.shape
        if n < 2:
            raise _param_invalid("n_train >= 2 and rank(X) >= 1")

        # Step 1: Centre X and Y with the training means; Step 2: full SVD of X0
        pca, rank = _fit_pca(X)
        n_min = min(n - 1, p, rank)
        if n_min < 1:
            raise _param_invalid("n_train >= 2 and rank(X) >= 1")
        a = params.n_components
        if a > n_min and params.n_components_mode == "fixed":
            raise _param_invalid(f"1 <= n_components <= {n_min}")
        if bool((np.ptp(Y, axis=0) == 0).all()):
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
        if a > n_min:
            warnings.warn(
                VibeChemWarning(BLOCK_PCR_COMPONENTS_CAPPED, {"from": a, "to": n_min}),
                stacklevel=2,
            )
            a = n_min

        # Steps 3-4: Y loadings on the orthogonal scores, then store the PCR state
        return _pcr_state(spectra, pca, a, params.n_components_mode)

    def apply(
        self,
        spectra: SpectralDataset,
        params: PCRParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        X = _checked_X(spectra, state)
        a = state.arrays

        # Step 5: y = y_mean + (x - x_mean) B
        y_pred = a["y_mean"] + (X - a["x_mean"]) @ a["coefficients"]
        return _table(spectra, state, y_pred)


def _fit_pca(X: NDArray[np.float64]) -> tuple[Any, int]:
    """Scikit-learn full-SVD PCA of ``X`` and its numerical rank (the ``explore.pca`` rule)."""
    from sklearn.decomposition import PCA as SklearnPCA  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

    pca: Any = SklearnPCA(svd_solver="full")
    # A constant X has zero total variance: sklearn's explained_variance_ratio_ (unused here)
    # divides 0/0; the rank below is 0 and the caller raises the typed error instead
    with np.errstate(divide="ignore", invalid="ignore"):
        pca.fit(X)
    singular = np.asarray(pca.singular_values_, dtype=np.float64)
    # Centring leaves rounding noise relative to the raw X (a baseline offset), not to s_1
    noise = float(np.linalg.norm(X)) * max(X.shape) * np.finfo(np.float64).eps
    return pca, int((singular > noise).sum())


def _pcr_state(spectra: SpectralDataset, pca: Any, n_lv: int, mode: str = "fixed") -> State:
    """Steps 1-4 of METHODS.md#pcr: PCR state in the ``model.pls`` array layout."""
    y = _response(spectra)
    X = _no_nan(spectra.X, y)
    p = X.shape[1]
    x_mean = np.asarray(pca.mean_, dtype=np.float64)
    y_mean = y.mean(axis=0)
    x0, y0 = X - x_mean, y - y_mean

    # Step 3: Loadings V_A (largest-|v| element of each loading positive, N16), scores
    # T = X0 V_A, and Y-loadings q_a = Y0' t_a / (t_a' t_a)
    loadings = np.asarray(pca.components_[:n_lv].T, dtype=np.float64).copy()
    loadings *= np.sign(loadings[np.abs(loadings).argmax(axis=0), np.arange(n_lv)])
    scores = x0 @ loadings
    tt = (scores**2).sum(axis=0)
    Q = ((scores.T @ y0) / tt[:, None]).T
    B = loadings @ Q.T

    # Step 4: Store means, V_A, T, Q, B and the explained X/Y variance per component
    arrays: dict[str, NDArray[np.float64]] = {
        "x_mean": x_mean,
        "y_mean": y_mean,
        "x_std": np.ones(p, dtype=np.float64),
        "y_std": np.ones(y.shape[1], dtype=np.float64),
        "weights": loadings,
        "loadings": loadings,
        "rotations": loadings,
        "y_loadings": Q,
        "scores": scores,
        "coefficients": B,
        "x_explained": tt * (loadings**2).sum(axis=0) / (x0**2).sum(),
        "y_explained": tt * (Q**2).sum(axis=0) / (y0**2).sum(),
        "axis": spectra.axis.values,
    }
    return State(
        {
            "n_components": n_lv,
            "n_components_mode": mode,
            "y_columns": list(spectra.y_columns),
            "axis_unit": spectra.axis.unit,
            "y_transform": False,
        },
        arrays,
        fitted_rows=FittedRows.from_spectra(spectra),
    )


def _param_invalid(constraint: str) -> ParamError:
    return ParamError(
        BLOCK_PARAM_INVALID,
        {"param_id": "n_components", "reason": "constraint", "constraint": constraint},
    )
