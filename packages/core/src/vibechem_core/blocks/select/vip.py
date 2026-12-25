# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/vip.py
"""
Block:          Variable selection by VIP threshold
Class:          select
Ports:          in  -> spectra   : Spectra (requires y)
                out -> spectra   : Spectra
                out -> scores    : Table
                out -> transform : Transform
Reference:      Wold, Johansson & Cocchi (1993); Chong & Jun (2005);
                Mehmood et al. (2012)
METHODS:        docs/METHODS.md#vip-selection, #subset-scorer, #vip
Implementation: own NumPy code; the fixed-segment PLS cross-validation reuses the
                ``model.pls`` block and :func:`vibechem_core.blocks.model.pls.vip`
Fitted:         Yes (scores, selected columns and LV count learned in ``fit``)
Reviewer:       Quan

Keeps the variables whose VIP score is above ``threshold`` (strict); a PLS2 model is
allowed and uses the VIP that sums over all Y columns (METHODS.md Q9). ``algorithm`` is that of
the PLS fit, whose weights make the scores: NIPALS gives the VIP of Wold et al., SIMPLS that of
MATLAB ``plsregress``. ``scores`` has
one row per input variable: ``axis``, ``score`` and ``selected``; the state keeps the
training axis, ``keep``, ``score``, the method name and the LV count. An empty
selection is the node error ``BLOCK_SELECTION_EMPTY``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.model.pls import vip
from vibechem_core.blocks.select._base import (
    SelectionParams,
    SubsetScorer,
    apply_selection,
    check_selection,
    fit_pls,
    require_y,
    selection_state,
)
from vibechem_core.data import SpectralDataset


@dataclass(frozen=True)
class VIPParams(SelectionParams):
    n_segments: int = Param(
        10,
        min=2,
        visible_if=("n_components_mode", ("search_max",)),
        control="slider",
    )
    threshold: float = Param(1.0, min=0.0, essential=True, control="slider")
    algorithm: str = Param(
        "simpls", choices=("nipals", "simpls"), essential=True, control="segmented"
    )


class VIP(Block):
    block_id = "select.vip"
    version = "1.1.0"
    icon = "glyph-vip"
    references = ("wold1993vip", "chong2005vip", "mehmood2012review")
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = (
        port("spectra", "Spectra"),
        port("scores", "Table"),
        port("transform", "Transform"),
    )
    params_type = VIPParams

    def fit(self, spectra: SpectralDataset, params: VIPParams) -> State:
        require_y(spectra)
        p = spectra.n_variables
        # Step 1: LV count: scorer.score(all columns) in search_max, else n_components;
        # fit the PLS model on all training rows at that count
        if params.n_components_mode == "search_max":
            scorer = SubsetScorer(
                spectra,
                params.n_segments,
                params.n_components,
                params.n_components_mode,
                algorithm=params.algorithm,
            )
            _, n_lv = scorer.score(np.arange(p, dtype=np.intp))
        else:
            n_lv = params.n_components
        pls_state = fit_pls(spectra, n_lv, params.algorithm)

        # Step 2: VIP of every variable from the fitted PLS, selected when above threshold
        scores = vip(pls_state)
        keep = np.flatnonzero(scores > params.threshold).astype(np.int64)
        check_selection(keep, "vip")
        return selection_state(spectra, "vip", n_lv, keep, {"score": scores})

    def apply(
        self,
        spectra: SpectralDataset,
        params: VIPParams,
        state: State,
    ) -> dict[str, Any]:
        keep = state.arrays["keep"]
        n_lv = cast(int, state.values["n_lv"])
        step = (
            f"VIP(algorithm={params.algorithm}, threshold={params.threshold:g}, n_lv={n_lv}, "
            f"keep={keep.size}/{state.arrays['axis'].size})"
        )
        return apply_selection(spectra, state, step=step)
