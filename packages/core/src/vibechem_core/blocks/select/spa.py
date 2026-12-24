# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/spa.py
# Ported from pengoo variable_selection.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""
Block:          Successive projections algorithm (SPA)
Class:          select
Ports:          in  -> spectra   : Spectra (requires y)
                out -> spectra   : Spectra (one y column only)
                out -> scores    : Table
                out -> transform : Transform
Reference:      Araújo et al. (2001)
METHODS:        docs/METHODS.md#spa, #subset-scorer, #vip-selection
Implementation: own NumPy code on the shared SubsetScorer; one QR per chain and segment
Fitted:         Yes (selected chain and its order learned in ``fit``)
Reviewer:       Quan

Chains of minimally collinear variables are built by orthogonal projections from every
start variable, and the start and chain length are chosen by the cross-validated MLR
error on fixed segments. ``scores`` has one row per input variable: ``axis``, ``score``
(``|b_j| · s_j`` of the final MLR, 0 when not selected), ``selected`` and ``order``
(1-based position in the chain, 0 when not selected). The state has no ``n_lv``. An
empty selection is the node error ``BLOCK_SELECTION_EMPTY``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray
from scipy.linalg import solve_triangular  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.select._base import (
    SubsetScorer,
    apply_selection,
    check_selection,
    require_single_y,
    selection_state,
)
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE, BLOCK_MISSING_VALUES
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


@dataclass(frozen=True)
class SPAParams:
    n_segments: int = Param(10, min=2, essential=True, control="slider")
    max_variables: int = Param(20, min=1, essential=True, control="slider")


def projection_chain(Xc: NDArray[np.float64], start: int, length: int) -> NDArray[np.intp]:
    """SPA chain of at most ``length`` columns from ``start`` (METHODS.md#spa)."""
    norms = np.linalg.norm(Xc, axis=0)
    limit = 1e-10 * float(norms.max(initial=0.0))
    deflated = np.array(Xc, dtype=np.float64, copy=True)
    chosen = [int(start)]
    while len(chosen) < length:
        vk = deflated[:, chosen[-1]]
        denom = float(vk @ vk)
        if denom <= 0.0:
            break
        deflated = deflated - np.outer(vk, (vk @ deflated) / denom)
        remaining = np.linalg.norm(deflated, axis=0)
        remaining[chosen] = -1.0
        nxt = int(np.argmax(remaining))
        if remaining[nxt] <= limit:
            break
        chosen.append(nxt)
    return np.asarray(chosen, dtype=np.intp)


class SPA(Block):
    block_id = "select.spa"
    version = "1.1.0"
    icon = "glyph-spa"
    references = ("araujo2001spa",)
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = (
        port("spectra", "Spectra"),
        port("scores", "Table"),
        port("transform", "Transform"),
    )
    params_type = SPAParams

    def fit(self, spectra: SpectralDataset, params: SPAParams) -> State:
        y = require_single_y(spectra)[:, 0]
        # SPA fits MLR itself, so it needs the entry checks the PLS-based blocks get from PLS
        if np.isnan(spectra.X).any() or np.isnan(y).any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
        if np.ptp(y) == 0:
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
        scorer = SubsetScorer(spectra, params.n_segments, 1, "fixed")
        if params.n_segments > spectra.n_samples:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "n_segments",
                    "reason": "constraint",
                    "constraint": f"n_segments <= {spectra.n_samples}",
                    "value": params.n_segments,
                },
            )
        p = spectra.n_variables
        M = min(params.max_variables, p, scorer.min_train_size - 1)

        # Step 1: centre X with the training column means
        if M < 1:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "max_variables",
                    "reason": "constraint",
                    "constraint": "n_train >= 2",
                },
            )
        X = spectra.X
        Xc = X - X.mean(axis=0)
        norms_x = np.linalg.norm(Xc, axis=0)
        total_rows = int(sum(int(val.size) for _, val in scorer.segments))

        # Step 2: build one chain per start variable (skip a zero-norm start)
        # Step 3: cross-validate every prefix by MLR (one QR per chain and segment)
        best_key = (np.inf, 0, 0)
        best_chain: list[int] = []
        for start in range(p):
            if norms_x[start] == 0.0:
                continue
            chain = projection_chain(Xc, start, M)
            length = int(chain.size)
            squared = np.zeros(length, dtype=np.float64)
            valid_max = length
            for train_pos, val_pos in scorer.segments:
                A_train = np.column_stack([np.ones(int(train_pos.size)), X[train_pos][:, chain]])
                A_val = np.column_stack([np.ones(int(val_pos.size)), X[val_pos][:, chain]])
                Q, R = np.linalg.qr(A_train, mode="reduced")
                diag = np.abs(np.diag(R))
                top = float(diag.max()) if diag.size else 0.0
                good = diag > 1e-10 * top
                r = int(diag.size) if bool(good.all()) else int(np.argmin(good))
                if r <= 1:
                    valid_max = 0
                    break
                Z: NDArray[np.float64] = np.asarray(
                    cast(Any, solve_triangular)(R[:r, :r], A_val[:, :r].T, trans="T").T,
                    dtype=np.float64,
                )
                preds = np.cumsum(Z * (Q.T @ y[train_pos])[:r], axis=1)
                diff = preds[:, 1:r] - y[val_pos][:, None]
                squared[: r - 1] += (diff**2).sum(axis=0)
                valid_max = min(valid_max, r - 1)
            for m in range(1, valid_max + 1):
                rmsecv = float(np.sqrt(squared[m - 1] / total_rows))
                key = (rmsecv, m, start)
                if key < best_key:
                    best_key = key
                    best_chain = [int(col) for col in chain[:m]]

        # Step 4: choose the smallest RMSECV, ties by fewer variables then lower start
        if not best_chain:
            check_selection(np.empty(0, dtype=np.int64), "spa")
        selected = np.asarray(best_chain, dtype=np.intp)
        keep = np.sort(selected).astype(np.int64)

        # Step 5: refit MLR on all training rows for the scores
        order = np.zeros(p, dtype=np.int64)
        for position, column in enumerate(best_chain, start=1):
            order[column] = position
        design = np.column_stack([np.ones(spectra.n_samples), X[:, selected]])
        coefficients = np.linalg.lstsq(design, y, rcond=None)[0]
        sd = X[:, selected].std(axis=0, ddof=1)
        score = np.zeros(p, dtype=np.float64)
        score[selected] = np.abs(coefficients[1:]) * sd
        return selection_state(spectra, "spa", None, keep, {"score": score, "order": order})

    def apply(
        self,
        spectra: SpectralDataset,
        params: SPAParams,
        state: State,
    ) -> dict[str, Any]:
        keep = state.arrays["keep"]
        step = (
            f"SPA(n_segments={params.n_segments}, max_variables={params.max_variables}, "
            f"keep={keep.size}/{state.arrays['axis'].size})"
        )
        return apply_selection(spectra, state, step=step, extra=("order",))
