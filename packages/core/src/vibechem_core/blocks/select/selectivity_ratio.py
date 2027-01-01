# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/selectivity_ratio.py
# Ported from pengoo model_metrics.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""
Block:          Variable selection by selectivity ratio (target projection)
Class:          select
Ports:          in  -> spectra   : Spectra (requires y)
                out -> spectra   : Spectra (one y column only)
                out -> scores    : Table
                out -> transform : Transform
Reference:      Rajalahti et al. (2009), Chemom. Intell. Lab. Syst. 95, 35-48
METHODS:        docs/METHODS.md#selectivity-ratio, #subset-scorer, #vip-selection
Implementation: own NumPy code; one-column PLS model from the ``model.pls`` block;
                F quantile from SciPy ``stats.f.ppf``
Fitted:         Yes (scores, selected columns and LV count learned in ``fit``)
Reviewer:       Quan

The selectivity ratio projects the centred training X on the normalised PLS
regression vector b of the first y column, then compares each variable's explained
sum of squares with its residual sum of squares. Variables are kept when SR is above
the F-test critical value ``f.ppf(1 - alpha, n - 2, n - 3)`` (``criterion = f_test``)
or above ``threshold`` (``criterion = threshold``). A constant column scores 0 and a
perfectly explained variable scores ``inf`` (so it is kept, not dropped as 0). Exactly
one y column is required; ``scores`` has one row per input variable with ``axis``,
``score`` and ``selected``. An empty selection is the node error
``BLOCK_SELECTION_EMPTY``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.select._base import (
    SelectionParams,
    SubsetScorer,
    apply_selection,
    check_selection,
    fit_pls,
    require_single_y,
    selection_state,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError


@dataclass(frozen=True)
class SelectivityRatioParams(SelectionParams):
    n_segments: int = Param(
        10,
        min=2,
        visible_if=("n_components_mode", ("search_max",)),
        control="slider",
    )
    criterion: str = Param(
        "f_test", choices=("f_test", "threshold"), essential=True, control="segmented"
    )
    alpha: float = Param(
        0.05,
        min=1e-6,
        max=0.5,
        visible_if=("criterion", ("f_test",)),
        essential=True,
        control="slider",
    )
    threshold: float = Param(
        1.0,
        min=0.0,
        visible_if=("criterion", ("threshold",)),
        essential=True,
        control="slider",
    )


class SelectivityRatio(Block):
    block_id = "select.selectivity_ratio"
    version = "1.1.0"
    icon = "glyph-selectivity-ratio"
    references = ("rajalahti2009selectivity", "geladi1986pls", "wold2001pls")
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = (
        port("spectra", "Spectra"),
        port("scores", "Table"),
        port("transform", "Transform"),
    )
    params_type = SelectivityRatioParams

    def fit(self, spectra: SpectralDataset, params: SelectivityRatioParams) -> State:
        from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        require_single_y(spectra)
        p = spectra.n_variables
        if params.n_components_mode == "search_max":
            scorer = SubsetScorer(
                spectra, params.n_segments, params.n_components, params.n_components_mode
            )
            _, n_lv = scorer.score(np.arange(p, dtype=np.intp))
        else:
            n_lv = params.n_components
        # Fit the one-column PLS model on all training rows at the chosen LV count
        pls_state = fit_pls(spectra, n_lv)

        # Step 1: centre X with the training column means
        X = spectra.X
        X_c = X - X.mean(axis=0)
        # Step 2: target projection direction w = b / |b|; |b| = 0 -> all scores 0
        b = pls_state.arrays["coefficients"][:, 0]
        norm_b = float(np.linalg.norm(b))
        scores = np.zeros(p, dtype=np.float64)
        if norm_b != 0:
            w = b / norm_b
            # Step 3: target projection scores t = X w and loadings p = X' t / (t' t)
            t = X_c @ w
            tt = float(t @ t)
            if tt != 0:
                loadings = X_c.T @ t / tt
                # Step 4: explained part X_hat = t p' and residual E = X - X_hat
                X_hat = np.outer(t, loadings)
                E = X_c - X_hat
                # Step 5: SR_j = sum(X_hat_j^2) / sum(E_j^2); constant column -> 0,
                # perfectly explained variable -> inf
                explained = (X_hat**2).sum(axis=0)
                residual = (E**2).sum(axis=0)
                total = (X_c**2).sum(axis=0)
                nonzero = np.ptp(X, axis=0) != 0
                perfect = nonzero & (residual <= 1e-12 * total)
                regular = nonzero & ~perfect
                scores[regular] = explained[regular] / residual[regular]
                scores[perfect] = np.inf
        # Step 6: threshold = F(1 - alpha; n - 2, n - 3) or the given SR value;
        # selected = SR > threshold
        if params.criterion == "f_test":
            n_rows = spectra.n_samples
            if n_rows < 4:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "criterion",
                        "reason": "constraint",
                        "constraint": "n_train >= 4",
                    },
                )
            cutoff = float(
                stats.f.ppf(1.0 - params.alpha, n_rows - 2, n_rows - 3)  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
            )
        else:
            cutoff = params.threshold
        keep = np.flatnonzero(scores > cutoff).astype(np.int64)
        check_selection(keep, "selectivity_ratio")
        return selection_state(spectra, "selectivity_ratio", n_lv, keep, {"score": scores})

    def apply(
        self,
        spectra: SpectralDataset,
        params: SelectivityRatioParams,
        state: State,
    ) -> dict[str, Any]:
        keep = state.arrays["keep"]
        n_lv = cast(int, state.values["n_lv"])
        if params.criterion == "f_test":
            detail = f"alpha={params.alpha:g}"
        else:
            detail = f"threshold={params.threshold:g}"
        step = (
            f"SelectivityRatio(criterion={params.criterion}, {detail}, n_lv={n_lv}, "
            f"keep={keep.size}/{state.arrays['axis'].size})"
        )
        return apply_selection(spectra, state, step=step)
