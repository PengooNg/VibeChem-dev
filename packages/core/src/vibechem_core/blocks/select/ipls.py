# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/ipls.py
"""
Block:          Interval PLS, forward and backward
Class:          select
Ports:          in  -> spectra   : Spectra (requires y)
                out -> spectra   : Spectra
                out -> scores    : Table
                out -> transform : Transform
Reference:      Nørgaard et al. (2000); Leardi & Nørgaard (2004)
METHODS:        docs/METHODS.md#ipls, #subset-scorer, #vip-selection
Implementation: own code on the shared SubsetScorer
Fitted:         Yes (selected intervals and LV count learned in ``fit``)
Reviewer:       Quan

The variables are cut into contiguous intervals; intervals are added (forward) or
removed (backward) by the RMSECV of a PLS model on their union. ``scores`` has one row
per input variable: ``axis``, ``score`` (RMSECV of the variable's interval alone; lower
is better), ``selected`` and ``interval`` (0-based interval index). A PLS2 response is
allowed (RMSECV pooled over y columns).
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
    require_y,
    selection_state,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError

DIRECTIONS = ("forward", "backward")


@dataclass(frozen=True)
class IPLSParams(SelectionParams):
    n_intervals: int = Param(20, min=2, essential=True, control="slider")
    direction: str = Param("forward", choices=DIRECTIONS, essential=True, control="segmented")


class IPLS(Block):
    block_id = "select.ipls"
    version = "1.1.0"
    icon = "glyph-ipls"
    references = ("norgaard2000ipls", "leardi2004ipls", "wold2001pls")
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = (
        port("spectra", "Spectra"),
        port("scores", "Table"),
        port("transform", "Transform"),
    )
    params_type = IPLSParams

    def fit(self, spectra: SpectralDataset, params: IPLSParams) -> State:
        require_y(spectra)
        p = spectra.n_variables

        # Step 1: split the columns into intervals
        if params.n_intervals > p:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "n_intervals",
                    "reason": "constraint",
                    "constraint": f"n_intervals <= {p}",
                },
            )
        intervals = [
            np.asarray(cols, dtype=np.intp)
            for cols in np.array_split(np.arange(p, dtype=np.intp), params.n_intervals)
        ]
        scorer = SubsetScorer(
            spectra,
            params.n_segments,
            params.n_components,
            params.n_components_mode,
            warn_narrow=False,
        )

        # An interval of constant columns holds no information: it is scored, never chosen
        live = [
            j for j, columns in enumerate(intervals) if np.ptp(spectra.X[:, columns], axis=0).any()
        ]
        if not live:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "n_components", "reason": "constraint", "constraint": "rank(X) >= 1"},
            )

        # Step 2: score every interval alone
        score = np.zeros(p, dtype=np.float64)
        variable_interval = np.zeros(p, dtype=np.int64)
        interval_rmsecv = np.zeros(params.n_intervals, dtype=np.float64)
        interval_lv = np.zeros(params.n_intervals, dtype=np.int64)
        for j, columns in enumerate(intervals):
            interval_rmsecv[j], interval_lv[j] = scorer.score(columns)
            score[columns] = interval_rmsecv[j]
            variable_interval[columns] = j

        # Step 3: forward adds the best interval while RMSECV falls strictly; backward
        # removes the best interval while RMSECV does not rise, never the last one
        if params.direction == "forward":
            chosen = [min(live, key=lambda j: interval_rmsecv[j])]
            best_rmsecv = float(interval_rmsecv[chosen[0]])
            best_lv = int(interval_lv[chosen[0]])
            while len(chosen) < len(live):
                candidate_rmsecv = np.inf
                candidate_interval = -1
                candidate_lv = best_lv
                for j in live:
                    if j in chosen:
                        continue
                    columns = np.sort(np.concatenate([intervals[i] for i in [*chosen, j]]))
                    rmsecv, n_lv = scorer.score(columns)
                    if rmsecv < candidate_rmsecv:
                        candidate_rmsecv = rmsecv
                        candidate_interval = j
                        candidate_lv = n_lv
                if candidate_interval < 0 or candidate_rmsecv >= best_rmsecv:
                    break
                chosen.append(candidate_interval)
                best_rmsecv = candidate_rmsecv
                best_lv = candidate_lv
        else:
            chosen = live.copy()
            best_rmsecv, best_lv = scorer.score(np.concatenate([intervals[j] for j in live]))
            while len(chosen) > 1:
                candidate_rmsecv = np.inf
                candidate_interval = -1
                candidate_lv = best_lv
                for j in chosen:
                    kept = [i for i in chosen if i != j]
                    columns = np.sort(np.concatenate([intervals[i] for i in kept]))
                    rmsecv, n_lv = scorer.score(columns)
                    if rmsecv < candidate_rmsecv:
                        candidate_rmsecv = rmsecv
                        candidate_interval = j
                        candidate_lv = n_lv
                if candidate_interval < 0 or candidate_rmsecv > best_rmsecv:
                    break
                chosen.remove(candidate_interval)
                best_rmsecv = candidate_rmsecv
                best_lv = candidate_lv

        # Step 4: keep = ascending columns of the chosen intervals, n_lv of that subset
        keep = np.sort(np.concatenate([intervals[j] for j in chosen])).astype(np.int64)
        return selection_state(
            spectra,
            "ipls",
            best_lv,
            keep,
            {"score": score, "interval": variable_interval},
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: IPLSParams,
        state: State,
    ) -> dict[str, Any]:
        keep = state.arrays["keep"]
        n_lv = cast(int, state.values["n_lv"])
        step = (
            f"IPLS(direction={params.direction}, n_intervals={params.n_intervals}, "
            f"n_lv={n_lv}, keep={keep.size}/{state.arrays['axis'].size})"
        )
        return apply_selection(spectra, state, step=step, extra=("interval",))
