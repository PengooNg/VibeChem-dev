# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/explore/pca.py
"""
Block:          PCA with Hotelling T², Q (SPE) and leverage
Class:          explore
Ports:          in  -> spectra : Spectra
                out -> scores  : Table
                out -> model   : Model (kind projection)
Reference:      Wold, Esbensen & Geladi (1987), Chemom. Intell. Lab. Syst. 2, 37-52;
                Jackson & Mudholkar (1979), Technometrics 21(3), 341-349 (Q limit);
                Tracy, Young & Mason (1992), J. Qual. Technol. 24(2), 88-95 (T² limits);
                Box (1954), Ann. Math. Stat. 25(2), 290-302 (Q-limit fallback)
METHODS:        docs/METHODS.md#pca (choices N33, N34)
Implementation: scikit-learn ``PCA(svd_solver="full")``, wrapped; T², Q, leverage and their
                limits ported from pengoo ``_plot_outlier_diagnostics`` with its limit
                defects fixed (TECH_STACK.md §11.2)
Fitted:         Yes (means, loadings, eigenvalues and limits learned in ``fit``)
Reviewer:       Quan

The block centres X with the training means and does not scale it (N33). ``n_components``
above n_max = min(n_train - 2, p - 1) is capped with warning ``BLOCK_PCA_COMPONENTS_CAPPED``.
The state keeps two T² limits: ``t2_limit_calibration`` (Beta) for the rows the model was
fitted on and ``t2_limit_new`` (F) for new rows; the scores table cannot tell them apart, so
its consumer picks one. The scores table has the columns ``row_index``, ``sample_id``,
``pc_1`` ... ``pc_A``, ``t2``, ``q`` and ``leverage``.
"""

from __future__ import annotations

import math
import warnings
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.preprocess import check_axis
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning

# Warning: n_components was above n_max = min(n_train - 2, p - 1) and was capped (``from``, ``to``).
BLOCK_PCA_COMPONENTS_CAPPED = "BLOCK_PCA_COMPONENTS_CAPPED"
# Warning: Jackson-Mudholkar is undefined (``h0`` <= 0); the Q limit is Box's g chi-square.
BLOCK_PCA_Q_LIMIT_APPROXIMATED = "BLOCK_PCA_Q_LIMIT_APPROXIMATED"


@dataclass(frozen=True)
class PCAParams:
    n_components: int = Param(10, min=1, essential=True, control="slider")
    confidence: float = Param(0.95, min=0.5, max=0.9999)


class PCA(Block):
    block_id = "explore.pca"
    version = "1.0.0"
    icon = "glyph-pca"
    references = (
        "wold1987pca",
        "jackson1979q",
        "tracy1992t2",
        "box1954",
        "nomikos1995",
        "pedregosa2011sklearn",
    )
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("scores", "Table"), port("model", "Model"))
    params_type = PCAParams
    implementation = ("scikit-learn", "sklearn.decomposition.PCA")

    def fit(self, spectra: SpectralDataset, params: PCAParams) -> State:
        from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        X = _no_nan(spectra.X)
        n, p = X.shape
        n_max = min(n - 2, p - 1)
        if n_max < 1:
            raise _param_invalid("n_train >= 3 and p >= 2")

        # Step 1: Centre X with the training means. Step 2: Full SVD (scikit-learn), so the
        # eigenvalues lambda = s^2 / (n - 1) of every component are known for the Q limit
        # shortcut: the full SVD also builds U (n x min(n, p)); millions of unfolded pixels need
        # an eigh of the p x p covariance instead, when imaging blocks (P2) feed this block
        from sklearn.decomposition import PCA as SklearnPCA  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        pca: Any = SklearnPCA(svd_solver="full")
        pca.fit(X)
        singular = np.asarray(pca.singular_values_, dtype=np.float64)
        # Centring leaves rounding noise relative to the raw X (a baseline offset), not to s_1
        noise = float(np.linalg.norm(X)) * max(n, p) * np.finfo(np.float64).eps
        rank = int((singular > noise).sum())
        n_pc = min(params.n_components, n_max)
        if n_pc >= rank:
            raise _param_invalid(f"n_components < {rank}")
        if n_pc < params.n_components:
            warnings.warn(
                VibeChemWarning(
                    BLOCK_PCA_COMPONENTS_CAPPED, {"from": params.n_components, "to": n_pc}
                ),
                stacklevel=2,
            )
        eigenvalues = np.asarray(pca.explained_variance_, dtype=np.float64)

        # Step 3: Keep A loadings; the largest-|p| element of each one positive (as N16)
        loadings = np.asarray(pca.components_[:n_pc].T, dtype=np.float64)
        loadings *= np.sign(loadings[np.abs(loadings).argmax(axis=0), np.arange(n_pc)])

        # Step 4: T² limits, Beta for the calibration rows, F for new rows
        conf = params.confidence
        beta = float(stats.beta.ppf(conf, n_pc / 2, (n - n_pc - 1) / 2))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
        f = float(stats.f.ppf(conf, n_pc, n - n_pc))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]

        # Step 5: Q limit from all residual eigenvalues (Jackson-Mudholkar, or Box)
        return State(
            {
                "n_components": n_pc,
                "n_train": n,
                "confidence": conf,
                "axis_unit": spectra.axis.unit,
                "t2_limit_calibration": (n - 1) ** 2 / n * beta,
                "t2_limit_new": n_pc * (n - 1) * (n + 1) / (n * (n - n_pc)) * f,
                "q_limit": _q_limit(eigenvalues[n_pc:], conf),
            },
            {
                "mean": np.asarray(pca.mean_, dtype=np.float64),
                "loadings": loadings,
                "eigenvalues": eigenvalues,
                "explained_variance_ratio": np.asarray(
                    pca.explained_variance_ratio_, dtype=np.float64
                ),
                "axis": spectra.axis.values,
            },
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: PCAParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
    ) -> dict[str, NDArray[Any]]:
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)
        a = state.arrays
        n_pc, n = cast(int, state.values["n_components"]), cast(int, state.values["n_train"])

        # Step 6: Scores t = (x - mean) P
        centred = _no_nan(spectra.X) - a["mean"]
        scores = centred @ a["loadings"]
        # Step 7: T² = sum t_a^2 / lambda_a, Q = ||x0 - t P'||^2, leverage = 1/n + T²/(n - 1)
        t2 = (scores**2 / a["eigenvalues"][:n_pc]).sum(axis=1)
        q = ((centred - scores @ a["loadings"].T) ** 2).sum(axis=1)
        table: dict[str, NDArray[Any]] = {
            "row_index": spectra.row_index,
            "sample_id": np.array(spectra.sample_ids, dtype=np.str_),
        }
        for i in range(n_pc):
            table[f"pc_{i + 1}"] = scores[:, i]
        return {**table, "t2": t2, "q": q, "leverage": 1 / n + t2 / (n - 1)}


def _q_limit(residual: NDArray[np.float64], confidence: float) -> float:
    """Jackson & Mudholkar (1979); Box's g chi-square with a warning when h0 <= 0 (N34)."""
    from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    unit = float(residual.max())  # the limit scales with the eigenvalues: no under/overflow
    theta1, theta2, theta3 = (float(((residual / unit) ** i).sum()) for i in (1, 2, 3))
    h0 = 1 - 2 * theta1 * theta3 / (3 * theta2**2)
    if h0 > 0:
        z = float(stats.norm.ppf(confidence))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
        # (1 + delta)^(1/h0) through log1p: exact as h0 -> 0, where 1 + delta rounds to 1
        delta = h0 * (z * math.sqrt(2 * theta2) / theta1 + theta2 * (h0 - 1) / theta1**2)
        return unit * theta1 * math.exp(math.log1p(delta) / h0)
    warnings.warn(VibeChemWarning(BLOCK_PCA_Q_LIMIT_APPROXIMATED, {"h0": h0}), stacklevel=3)
    chi2 = float(stats.chi2.ppf(confidence, theta1**2 / theta2))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    return unit * theta2 / theta1 * chi2


def _param_invalid(constraint: str) -> ParamError:
    return ParamError(
        BLOCK_PARAM_INVALID,
        {"param_id": "n_components", "reason": "constraint", "constraint": constraint},
    )


def _no_nan(X: NDArray[np.float64]) -> NDArray[np.float64]:
    """``BLOCK_MISSING_VALUES`` for NaN (only direct API calls; the engine drops such rows, N1)."""
    if np.isnan(X).any():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    return X
