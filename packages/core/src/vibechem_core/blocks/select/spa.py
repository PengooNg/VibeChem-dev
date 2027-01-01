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
Implementation: own NumPy code on the shared SubsetScorer; the chains of many starts are
                built together, then one QR per chain and segment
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

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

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

# Numbers held for the chains that are built together (64 MB), and the most starts per block
_BLOCK_VALUES = 8_000_000
_BLOCK_STARTS = 512
# Rounding margin of an updated squared norm (relative to the largest squared column norm)
# and of a directly computed norm (relative to the largest column norm)
_NEAR_SQUARED = 1e-12
_NEAR = 1e-13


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


def projection_chains(
    Xc: NDArray[np.float64], starts: NDArray[np.intp], length: int
) -> Iterator[NDArray[np.intp]]:
    """``projection_chain`` of every start in ``starts``, built in blocks of starts.

    One matrix product per step updates the squared remaining norms of all columns for all
    starts of a block, so no deflated copy of ``Xc`` is made. A choice that rounding could
    turn (equal columns, a remainder near the stop limit) is left to ``projection_chain``.
    """
    squared = np.asarray((Xc**2).sum(axis=0), dtype=np.float64)
    top = float(np.sqrt(squared.max(initial=0.0)))
    n, p = Xc.shape
    size = min(_BLOCK_STARTS, max(1, _BLOCK_VALUES // (length * n + 4 * p)))
    for first in range(0, starts.size, size):
        block = starts[first : first + size]
        rows = np.arange(block.size)
        chains = np.zeros((block.size, length), dtype=np.intp)
        chains[:, 0] = block
        sizes = np.ones(block.size, dtype=np.intp)
        unsure = np.zeros(block.size, dtype=bool)
        basis = np.zeros((block.size, length, n), dtype=np.float64)
        left = np.tile(squared, (block.size, 1))  # squared norm that remains of each column
        for step in range(1, length):
            if rows.size == 0:
                break
            # the newest variable of each chain, made orthogonal to the ones before it
            last = chains[rows, step - 1]
            q = _remainder(Xc[:, last].T[:, :, None], basis[rows, : step - 1])[:, :, 0]
            q /= np.linalg.norm(q, axis=1, keepdims=True)
            basis[rows, step - 1] = q
            left[rows] -= (q @ Xc) ** 2
            left[rows, last] = -np.inf
            now = left[rows]
            nxt = np.argmax(now, axis=1)
            near = now >= (now[np.arange(rows.size), nxt] - _NEAR_SQUARED * top**2)[:, None]
            going = np.ones(rows.size, dtype=bool)
            for i in np.flatnonzero((near.sum(axis=1) > 1) | (now.max(axis=1) <= 1e-9 * top**2)):
                # too close for the updated norms: compute those of the near columns directly
                row = rows[i]
                columns = np.flatnonzero(near[i])
                rest = _remainder(Xc[:, columns], basis[row, :step])
                norms = np.linalg.norm(rest, axis=0)
                best = int(np.argmax(norms))
                gap = _NEAR * top
                limit = 1e-10 * top
                if norms[best] <= limit - gap:
                    going[i] = False
                elif norms[best] <= limit + gap or (norms >= norms[best] - gap).sum() > 1:
                    going[i], unsure[row] = False, True
                nxt[i] = columns[best]
            rows = rows[going]
            chains[rows, step] = nxt[going]
            sizes[rows] += 1
        for row, start in enumerate(block):
            if unsure[row]:
                yield projection_chain(Xc, int(start), length)
            else:
                yield chains[row, : sizes[row]]


def _remainder(columns: NDArray[np.float64], basis: NDArray[np.float64]) -> NDArray[np.float64]:
    """``columns`` without their part along the orthonormal rows of ``basis`` (removed twice,
    so that what remains is orthogonal to working precision)."""
    for _ in range(2):
        columns = columns - np.swapaxes(basis, -1, -2) @ (basis @ columns)
    return columns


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
        from scipy.linalg import solve_triangular  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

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
        starts = np.flatnonzero(norms_x)
        for start, chain in zip(starts.tolist(), projection_chains(Xc, starts, M), strict=True):
            length = int(chain.size)
            X_chain = X[:, chain]
            squared = np.zeros(length, dtype=np.float64)
            valid_max = length
            for train_pos, val_pos in scorer.segments:
                A_train = np.column_stack([np.ones(int(train_pos.size)), X_chain[train_pos]])
                A_val = np.column_stack([np.ones(int(val_pos.size)), X_chain[val_pos]])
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
