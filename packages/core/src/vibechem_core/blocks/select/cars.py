# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/cars.py
# Ported from pengoo variable_selection.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""
Block:          Competitive adaptive reweighted sampling (CARS)
Class:          select
Ports:          in  -> spectra   : Spectra (requires y)
                out -> spectra   : Spectra (one y column only)
                out -> scores    : Table
                out -> transform : Transform
Reference:      Li et al. (2009)
METHODS:        docs/METHODS.md#cars, #subset-scorer, #vip-selection
Implementation: own NumPy code; one-column PLS from the ``model.pls`` block and the
                shared SubsetScorer
Fitted:         Yes (selected columns, weights and run history learned in ``fit``)
Reviewer:       Quan

Each of N Monte-Carlo runs fits a one-column PLS model on a without-replacement draw of
the sampling units, ranks the current columns by |b_j| / sum |b|, shrinks the pool with
the exponential decay r_i and draws columns with replacement by weight. The run with the
smallest RMSECV (ties: fewer variables, then earlier run) gives ``keep``. ``scores`` has
one row per input variable: ``axis``, ``score`` (w of the chosen run, 0 when not
selected) and ``selected``; the state also keeps ``run_n_variables``, ``run_rmsecv`` and
the ``seed`` used.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.select._base import (
    SelectionParams,
    SubsetScorer,
    apply_selection,
    fit_pls,
    require_single_y,
    restrict_columns,
    selection_state,
)
from vibechem_core.blocks.split import sampling_units
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError


@dataclass(frozen=True)
class CARSParams(SelectionParams):
    n_runs: int = Param(50, min=2, max=1000, essential=True, control="slider")
    sample_ratio: float = Param(0.8, min=0.5, max=1.0, essential=True, control="slider")
    seed: int = Param(0, min=0)


def decay_ratios(n_variables: int, n_runs: int) -> NDArray[np.float64]:
    """Exponential decay r_i = a * exp(-k * i), i = 1 ... N (METHODS.md#cars)."""
    a = (n_variables / 2.0) ** (1.0 / (n_runs - 1))
    k = np.log(n_variables / 2.0) / (n_runs - 1)
    i = np.arange(1, n_runs + 1, dtype=np.float64)
    return a * np.exp(-k * i)


class CARS(Block):
    block_id = "select.cars"
    version = "1.1.0"
    icon = "glyph-cars"
    references = ("li2009cars",)
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = (
        port("spectra", "Spectra"),
        port("scores", "Table"),
        port("transform", "Transform"),
    )
    params_type = CARSParams

    def fit(
        self,
        spectra: SpectralDataset,
        params: CARSParams,
        rng: np.random.Generator | None = None,
    ) -> State:
        require_single_y(spectra)
        p = spectra.n_variables
        if p < 2:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "n_runs",
                    "reason": "constraint",
                    "constraint": "n_variables >= 2",
                },
            )
        scorer = SubsetScorer(
            spectra,
            params.n_segments,
            params.n_components,
            params.n_components_mode,
            warn_narrow=False,
        )
        units = sampling_units(spectra, group_aware=True)
        n_units = int(units.max()) + 1
        n_draw = max(2, int(np.floor(params.sample_ratio * n_units + 0.5)))
        # An explicit Generator gives one drawn seed, so the recorded seed repeats the run
        seed = params.seed if rng is None else int(rng.integers(2**32))
        generator = np.random.default_rng(seed)
        ratios = decay_ratios(p, params.n_runs)
        run_n_variables = np.zeros(params.n_runs, dtype=np.int64)
        run_rmsecv = np.zeros(params.n_runs, dtype=np.float64)
        active = np.arange(p, dtype=np.intp)
        best_key = (np.inf, 0, 0)
        best_columns = np.empty(0, dtype=np.intp)
        best_lv = 1
        best_score = np.zeros(p, dtype=np.float64)

        for i in range(params.n_runs):
            # Step 1: draw max(2, round(sample_ratio * U)) of the U units without replacement
            drawn_units = generator.choice(n_units, size=n_draw, replace=False)
            unit_mask = np.zeros(n_units, dtype=bool)
            unit_mask[drawn_units] = True
            rows = np.flatnonzero(unit_mask[units])

            # Step 2: fit PLS on those rows and columns V with min(n_components, |V|,
            # rows - 1) LVs and compute w_j = |b_j| / sum |b|
            k_lv = min(params.n_components, int(active.size), int(rows.size) - 1)
            sampled = restrict_columns(spectra.subset(rows), active)
            pls_state = fit_pls(sampled, k_lv)
            b = pls_state.arrays["coefficients"][:, 0]
            total = float(np.abs(b).sum())
            w = np.abs(b) / total if total > 0 else np.full(active.size, 1.0 / active.size)

            # Step 3: keep the K_i = min(floor(r_i * p + 0.5), number of w_j > 0)
            # columns of largest w (ties: lower index)
            target = int(np.floor(ratios[i] * p + 0.5))
            k_keep = min(target, int((w > 0).sum()))
            ranked = np.lexsort((np.arange(w.size), -w))
            kept_local = ranked[:k_keep]
            kept_cols = active[kept_local]
            kept_w = w[kept_local]

            # Step 4: adaptive reweighted sampling: draw K_i times with replacement
            # with probability proportional to w among them; V = distinct columns drawn
            probabilities = kept_w / kept_w.sum()
            draws = generator.choice(kept_cols.size, size=k_keep, replace=True, p=probabilities)
            next_columns = np.unique(kept_cols[draws]).astype(np.intp)

            # Step 5: RMSECV and LV count of V on all training rows; keep the best run
            rmsecv, n_lv = scorer.score(next_columns)
            run_n_variables[i] = int(next_columns.size)
            run_rmsecv[i] = rmsecv
            key = (rmsecv, int(next_columns.size), i)
            if key < best_key:
                best_key = key
                best_columns = next_columns.copy()
                best_lv = n_lv
                weight_by_column = np.zeros(p, dtype=np.float64)
                weight_by_column[active] = w
                best_score = np.zeros(p, dtype=np.float64)
                best_score[next_columns] = weight_by_column[next_columns]
            active = next_columns

        keep = np.sort(best_columns).astype(np.int64)
        base = selection_state(
            spectra,
            "cars",
            best_lv,
            keep,
            {
                "score": best_score,
                "run_n_variables": run_n_variables,
                "run_rmsecv": run_rmsecv,
            },
        )
        return State(
            {**base.values, "seed": seed},
            dict(base.arrays),
            fitted_rows=base.fitted_rows,
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: CARSParams,
        state: State,
    ) -> dict[str, Any]:
        keep = state.arrays["keep"]
        n_lv = cast(int, state.values["n_lv"])
        step = (
            f"CARS(n_runs={params.n_runs}, sample_ratio={params.sample_ratio:g}, "
            f"seed={state.values['seed']}, n_lv={n_lv}, "
            f"keep={keep.size}/{state.arrays['axis'].size})"
        )
        return apply_selection(spectra, state, step=step)
