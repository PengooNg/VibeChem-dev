# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/jackknife.py
# Ported from pengoo variable_selection.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""
Block:          Variable selection by the jackknife uncertainty test
Class:          select
Ports:          in  -> spectra   : Spectra (requires y)
                out -> spectra   : Spectra (one y column only)
                out -> scores    : Table
                out -> transform : Transform
Reference:      Martens & Martens (2000), Food Qual. Prefer. 11(1-2), 5-16
METHODS:        docs/METHODS.md#jackknife, #subset-scorer, #vip-selection
Implementation: own NumPy code; one-column PLS coefficients from the ``model.pls`` block
Fitted:         Yes (scores, selected columns and LV count learned in ``fit``)
Reviewer:       Quan

The jackknife test fits one PLS model per fixed segment (leave-one-segment-out; one
sample or one group per segment when the number of segments reaches the number of
units) and compares the segment coefficients ``b_m`` with the full-model coefficient
``b``: ``s_j = sqrt((M - 1) / M * sum_m (b_mj - b_j)^2)``. pengoo computed the
deviations from the mean of the segment coefficients; here they are taken from the
full-model coefficient (METHODS.md#jackknife). Exactly one y column is required;
``scores`` has one row per input variable with ``axis``, ``score`` (``|t|``),
``selected``, ``coefficient`` and ``std_error``. With ``iterative = true`` the
insignificant variables are removed at most 50 times while RMSECV does not increase.
An empty selection (including no significant variable in the first test) is the node
error ``BLOCK_SELECTION_EMPTY``.
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.select import BLOCK_SELECTION_INSIGNIFICANT_KEPT
from vibechem_core.blocks.select._base import (
    SelectionParams,
    SubsetScorer,
    apply_selection,
    check_selection,
    fit_pls,
    require_single_y,
    restrict_columns,
    selection_state,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import VibeChemWarning


@dataclass(frozen=True)
class JackknifeParams(SelectionParams):
    t_threshold: float = Param(2.0, min=0.0, essential=True, control="slider")
    iterative: bool = Param(False)


class Jackknife(Block):
    block_id = "select.jackknife"
    version = "1.0.0"
    icon = "glyph-jackknife"
    references = ("martens2000jackknife", "wold2001pls", "geladi1986pls")
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = (
        port("spectra", "Spectra"),
        port("scores", "Table"),
        port("transform", "Transform"),
    )
    params_type = JackknifeParams

    def fit(self, spectra: SpectralDataset, params: JackknifeParams) -> State:
        require_single_y(spectra)
        p = spectra.n_variables
        scorer = SubsetScorer(
            spectra, params.n_segments, params.n_components, params.n_components_mode
        )
        columns = np.arange(p, dtype=np.intp)
        if params.iterative:
            return _fit_iterative(spectra, params, scorer)
        if params.n_components_mode == "search_max":
            _, n_lv = scorer.score(columns)
        else:
            n_lv = params.n_components
        # Steps 1-4: full-model coefficient, leave-one-segment-out coefficients,
        # jackknife standard error and |t| test on all columns
        coefficient, std_error, score = _jackknife(spectra, scorer, n_lv, columns)
        keep = np.flatnonzero(score > params.t_threshold).astype(np.int64)
        check_selection(keep, "jackknife")
        return selection_state(
            spectra,
            "jackknife",
            n_lv,
            keep,
            {"score": score, "coefficient": coefficient, "std_error": std_error},
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: JackknifeParams,
        state: State,
    ) -> dict[str, Any]:
        keep = state.arrays["keep"]
        n_lv = cast(int, state.values["n_lv"])
        step = (
            f"Jackknife(t_threshold={params.t_threshold:g}, iterative={params.iterative}, "
            f"n_lv={n_lv}, keep={keep.size}/{state.arrays['axis'].size})"
        )
        return apply_selection(spectra, state, step=step, extra=("coefficient", "std_error"))


def _jackknife(
    spectra: SpectralDataset,
    scorer: SubsetScorer,
    n_lv: int,
    columns: NDArray[np.intp],
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.float64]]:
    """Full-model coefficients b, jackknife SE and |t| for ``columns`` at ``n_lv``."""
    restricted = restrict_columns(spectra, columns)
    # Step 1: b = coefficients of the full-data PLS (first y column)
    full = fit_pls(restricted, n_lv)
    b = full.arrays["coefficients"][:, 0]
    # Step 2: b_m = coefficients of a fit (same n_lv) on the rows outside segment m
    n_segments = scorer.n_folds
    b_jk = np.empty((n_segments, int(columns.size)), dtype=np.float64)
    for m, (train_pos, _) in enumerate(scorer.segments):
        train = restricted.subset(train_pos)
        state = fit_pls(train, n_lv)
        b_jk[m] = state.arrays["coefficients"][:, 0]
    # Step 3: s_j = sqrt((M - 1) / M * sum_m (b_mj - b_j)^2) from the FULL-model b
    std_error = np.sqrt((n_segments - 1) / n_segments * ((b_jk - b) ** 2).sum(axis=0))
    # Step 4: t_j = |b_j| / s_j; s_j = 0 -> inf if b_j != 0 else 0
    score = np.zeros(int(columns.size), dtype=np.float64)
    positive = std_error > 0
    score[positive] = np.abs(b[positive]) / std_error[positive]
    zero = ~positive
    score[zero] = np.where(b[zero] != 0, np.inf, 0.0)
    # A constant column carries no information: its b and s are rounding noise.
    score[np.ptp(restricted.X, axis=0) == 0] = 0.0
    return b, std_error, score


def _fit_iterative(
    spectra: SpectralDataset, params: JackknifeParams, scorer: SubsetScorer
) -> State:
    p = spectra.n_variables
    columns = np.arange(p, dtype=np.intp)
    rmsecv, n_lv = scorer.score(columns)
    best_rmsecv = rmsecv
    best_columns = columns.copy()
    score_full = np.zeros(p, dtype=np.float64)
    coefficient_full = np.zeros(p, dtype=np.float64)
    std_error_full = np.zeros(p, dtype=np.float64)
    # Step 5: iterative removal of insignificant variables while RMSECV does not increase
    for iteration in range(50):
        coefficient, std_error, score = _jackknife(spectra, scorer, n_lv, columns)
        score_full[columns] = score
        coefficient_full[columns] = coefficient
        std_error_full[columns] = std_error
        significant = score > params.t_threshold
        if significant.all():
            break
        if not significant.any():
            if iteration == 0:
                check_selection(np.empty(0, dtype=np.int64), "jackknife")
            break
        new_columns = columns[significant]
        new_rmsecv, new_n_lv = scorer.score(new_columns)
        if new_rmsecv <= best_rmsecv:
            best_rmsecv = new_rmsecv
            best_columns = new_columns.copy()
            columns = new_columns
            n_lv = new_n_lv
        else:
            break
    keep = np.sort(best_columns).astype(np.int64)
    failing = int((score_full[keep] <= params.t_threshold).sum())
    if failing:
        warnings.warn(
            VibeChemWarning(BLOCK_SELECTION_INSIGNIFICANT_KEPT, {"count": failing}), stacklevel=2
        )
    return selection_state(
        spectra,
        "jackknife",
        n_lv,
        keep,
        {
            "score": score_full,
            "coefficient": coefficient_full,
            "std_error": std_error_full,
        },
    )
