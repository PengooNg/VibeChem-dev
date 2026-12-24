# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/split/duplex.py
# Ported from pengoo model_metrics.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""
Block:          Duplex hold-out split (Snee 1977)
Class:          split
Ports:          in  -> spectra : Spectra
                out -> folds   : Folds
                out -> train   : Spectra
                out -> test    : Spectra
Reference:      Snee (1977), Technometrics 19(4), 415-428;
                Daszykowski, Walczak & Massart (2002), Anal. Chim. Acta 468, 91-103;
                Esbensen & Geladi (2010), J. Chemometrics 24, 168-187
METHODS:        docs/METHODS.md#duplex, #group-aware-split
Implementation: port of pengoo ``_duplex_order`` using chunked Gram distance rows
                (O(n p) memory, no n x n matrix) and ``tie_tol`` from ``split.kennard_stone``
Fitted:         No (row selection is a design step; nothing is fitted on test rows)
Reviewer:       Quan

The two most distant units start the training set, the next two most distant remaining
units start the test set, and the two sets then alternately take the remaining unit with
the largest minimum distance to their own members until either set reaches its target size.
With ``group_aware`` and ``group_ids``, each group is replaced by its mean spectrum first
and selected groups are expanded back to their rows.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.split import (
    SPLIT_OUTPUTS,
    SplitOutputs,
    holdout,
    n_test_units,
    require_two_groups,
    sampling_units,
    unit_means,
)
from vibechem_core.blocks.split.kennard_stone import (
    CHUNK,
    PanelSplitParams,
    Rows,
    distance_space,
    first_max,
    gram_rows,
    tie_tol,
)
from vibechem_core.data import SpectralDataset


@dataclass(frozen=True)
class DuplexParams(PanelSplitParams):
    space: str = Param("x", choices=("x", "pca"), essential=True, control="segmented", preview=True)
    variance: float = Param(
        0.99,
        min=0.01,
        max=1.0,
        visible_if=("space", ("pca",)),
        essential=True,
        control="slider",
        preview=True,
    )


def _farthest_in_pool(rows: Rows, pool: NDArray[np.intp], cap: int, tol: float) -> list[int]:
    """Up to ``cap`` (1 or 2) starting units from ``pool`` (chunked, never n x n)."""
    m = int(pool.size)
    if m == 1:
        return [int(pool[0])]
    chunks = [pool[s : min(s + CHUNK, m)] for s in range(0, m, CHUNK)]
    if cap == 1:
        # One slot only: pick the unit with the largest total distance to the rest of pool
        sums = np.concatenate([rows(c)[:, pool].sum(axis=1) for c in chunks])
        return [int(pool[first_max(sums, tol * m)])]
    tops = [float(rows(c)[:, pool].max()) for c in chunks]
    best = max(tops)
    if best <= tol:
        return [int(pool[0]), int(pool[1])]
    c = next(c for c, top in zip(chunks, tops, strict=True) if top >= best - tol)
    block = rows(c)[:, pool]
    flat = int(np.argmax(block.ravel() >= best - tol))
    i, j = int(c[flat // m]), int(pool[flat % m])
    return [i, j] if i != j else [int(pool[0]), int(pool[1])]


def duplex_order(
    D: NDArray[np.float64] | Rows, to_mean: NDArray[np.float64], n_test: int, p: int
) -> tuple[NDArray[np.intp], NDArray[np.intp]]:
    """Duplex selection order and test-unit indices (ties within ``tie_tol``: lowest index).

    ``D`` is a distance matrix or a row function as in :func:`ks_order`. Returns
    ``(order, test_indices)`` matching pengoo ``_duplex_order`` for all ``1 <= n_test < n``.
    """
    n = int(to_mean.shape[0])
    n_cal = n - n_test
    rows: Rows = D if callable(D) else lambda idx: D[idx]
    tol = tie_tol(to_mean, p)
    available = np.ones(n, dtype=bool)
    cal: list[int] = []
    test: list[int] = []
    order: list[int] = []

    # Step 2: Farthest pair -> training set
    cal_pick = _farthest_in_pool(rows, np.flatnonzero(available), min(2, n_cal), tol)
    available[cal_pick] = False
    cal.extend(cal_pick)
    order.extend(cal_pick)
    min_cal: NDArray[np.float64] = rows(np.asarray(cal_pick, dtype=np.intp)).min(axis=0)

    # Step 3: Farthest remaining pair -> test set
    test_pick = _farthest_in_pool(rows, np.flatnonzero(available), min(2, n_test), tol)
    available[test_pick] = False
    test.extend(test_pick)
    order.extend(test_pick)
    min_test: NDArray[np.float64] = rows(np.asarray(test_pick, dtype=np.intp)).min(axis=0)

    # Step 4: Alternate taking the remaining unit with the largest min-distance to its set
    turn = 0
    while len(cal) < n_cal and len(test) < n_test:
        if turn == 0:
            scores = np.where(available, min_cal, -np.inf)
            nxt = first_max(scores, tol)
            available[nxt] = False
            cal.append(nxt)
            np.minimum(min_cal, rows(np.array([nxt], dtype=np.intp))[0], out=min_cal)
        else:
            scores = np.where(available, min_test, -np.inf)
            nxt = first_max(scores, tol)
            available[nxt] = False
            test.append(nxt)
            np.minimum(min_test, rows(np.array([nxt], dtype=np.intp))[0], out=min_test)
        order.append(nxt)
        turn = 1 - turn

    # Step 5: Once either set reaches its target size, the remaining units go to the other set
    remaining = np.flatnonzero(available)
    if remaining.size:
        if len(test) >= n_test:
            cal.extend(remaining.tolist())
        else:
            test.extend(remaining.tolist())
        order.extend(remaining.tolist())

    return np.asarray(order, dtype=np.intp), np.asarray(test, dtype=np.intp)


class Duplex(Block):
    block_id = "split.duplex"
    version = "1.0.0"
    icon = "glyph-duplex"
    references = ("snee1977duplex", "daszykowski2002", "esbensen2010validation")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = SPLIT_OUTPUTS
    params_type = DuplexParams

    def apply(self, spectra: SpectralDataset, params: DuplexParams) -> SplitOutputs:
        units = sampling_units(spectra, params.group_aware)
        X = unit_means(spectra.X, units)
        require_two_groups(X.shape[0], params.group_aware and spectra.group_ids is not None)
        n_test = n_test_units(params, X.shape[0])

        # Step 1: Distance space z (raw X or PCA scores of all split rows) and chunked Gram rows
        z = distance_space(X, params)
        rows, to_mean, _ = gram_rows(z)

        # Steps 2-5: Duplex alternating selection on the unit distance space
        _, test_idx = duplex_order(rows, to_mean, n_test, z.shape[1])
        test_units = np.zeros(X.shape[0], dtype=bool)
        test_units[test_idx] = True
        step = f"Duplex(space={params.space})"
        return holdout(spectra, test_units, units, params.group_aware, None, step)
