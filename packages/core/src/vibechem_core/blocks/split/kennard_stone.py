# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/split/kennard_stone.py
"""
Block:          Kennard-Stone hold-out split
Class:          split
Ports:          in  -> spectra : Spectra
                out -> folds   : Folds
                out -> train   : Spectra
                out -> test    : Spectra
Reference:      Kennard & Stone (1969), Technometrics 11(1), 137-148;
                Daszykowski, Walczak & Massart (2002), Anal. Chim. Acta 468, 91-103
METHODS:        docs/METHODS.md#kennard-stone, #group-aware-split
Implementation: port of pengoo ``_ks_order`` (vectorised min-distance update from one
                distance row per selected unit, no n x n matrix), PCA scores by NumPy SVD; cross-checked against the ``kennard-stone`` package
Fitted:         No (row selection is a design step; nothing is fitted on test rows)
Reviewer:       Quan

The first n_train units of the selection order form the training set. With
``group_aware`` and ``group_ids``, each group is replaced by its mean spectrum
before Step 1 and the selected groups are expanded back to their rows.
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.split import (
    SPLIT_OUTPUTS,
    SplitOutputs,
    SplitParams,
    holdout,
    n_test_units,
    sampling_units,
    unit_means,
)
from vibechem_core.data import SpectralDataset

try:  # optional C++ kernel (TECH_STACK.md §5); ks_order below is its reference
    import vibechem_native
except ImportError:
    vibechem_native = None

logger = logging.getLogger(__name__)

Rows = Callable[[NDArray[np.intp]], NDArray[np.float64]]


@dataclass(frozen=True)
class Gram:
    """The arrays behind ``gram_rows``: rows ``Zc``, squared norms ``sq``, and labels
    ``same`` (equal label = equal row; ``None`` for integer data)."""

    Zc: NDArray[np.float64]
    sq: NDArray[np.float64]
    same: NDArray[np.intp] | None


@dataclass(frozen=True)
class KennardStoneParams(SplitParams):
    start: str = Param("most_distant", choices=("most_distant", "nearest_mean"))
    space: str = Param("x", choices=("x", "pca"))
    variance: float = Param(0.99, min=0.01, max=1.0, visible_if=("space", ("pca",)))


def distance_space(X: NDArray[np.float64], params: KennardStoneParams) -> NDArray[np.float64]:
    """Raw rows, or PCA scores of the centred rows with the fewest components whose
    explained variance exceeds ``variance`` (scikit-learn's rule; all components at 1)."""
    if params.space == "x":
        return X
    U, s, _ = np.linalg.svd(X - X.mean(axis=0), full_matrices=False)
    ratio = np.cumsum(s**2) / max(float(np.sum(s**2)), np.finfo(float).tiny)
    k = (
        s.size
        if params.variance >= 1
        else int(np.searchsorted(ratio, params.variance, "right")) + 1
    )
    return U[:, : min(k, s.size)] * s[: min(k, s.size)]


CHUNK = 256  # rows of distances held at once: CHUNK x n doubles, never n x n


def gram_rows(Z: NDArray[np.float64]) -> tuple[Rows, NDArray[np.float64], Gram]:
    """Distance rows of ``Z`` by the Gram identity, each row's distance to the mean, and
    the arrays behind the rows (for the native kernel).

    Integer-valued data (counts, scores) is used as it is: the identity is then exact and
    tied distances stay exactly tied (lowest index wins, as on the full matrix). Other data
    is centred first, so the identity does not cancel on spectra with a large baseline, and
    rows that are exactly equal are given distance 0. Distances between different rows that
    differ by less than about 1e-7 of the spread are below the rounding of the identity;
    ties between non-integer distances are decided by rounding noise, as with ``pdist``.
    """
    to_mean = np.linalg.norm(Z - Z.mean(axis=0), axis=1)
    exact = bool(np.all(np.round(Z) == Z)) and float(np.abs(Z).max()) ** 2 * Z.shape[1] < 2**50
    Zc = Z if exact else Z - Z.mean(axis=0)
    sq = np.einsum("ij,ij->i", Zc, Zc)
    same: NDArray[np.intp] | None = None
    if not exact:
        first_seen: dict[bytes, int] = {}
        same = np.array(
            [
                first_seen.setdefault(hashlib.blake2b(r.tobytes()).digest(), i)
                for i, r in enumerate(Zc)
            ],
            dtype=np.intp,
        )

    def rows(idx: NDArray[np.intp]) -> NDArray[np.float64]:
        d2 = sq[idx, None] + sq - 2.0 * (Zc[idx] @ Zc.T)
        np.maximum(d2, 0.0, out=d2)
        if same is not None:
            d2[same[idx, None] == same] = 0.0
        return np.sqrt(d2)

    return rows, to_mean, Gram(Zc, sq, same)


def direct_rows(Y: NDArray[np.float64]) -> Rows:
    """Exact distance rows by differences, for the few response columns of y."""
    return lambda idx: np.sqrt(((Y[idx, None] - Y[None]) ** 2).sum(axis=2))


def _chunks(n: int) -> list[NDArray[np.intp]]:
    return [np.arange(s, min(s + CHUNK, n), dtype=np.intp) for s in range(0, n, CHUNK)]


def max_dist(rows: Rows, n: int) -> float:
    return _farthest_numpy(rows, n)[0]


def _farthest_numpy(rows: Rows, n: int) -> tuple[float, int, int]:
    """Largest distance and its first position (i, j) in row-major order."""
    best, i, j = -np.inf, 0, 0
    for c in _chunks(n):
        B: NDArray[np.float64] = rows(c)
        a = int(np.argmax(B))  # first maximum in row-major order, as on the full matrix
        top = float(B.ravel()[a])
        if top > best:
            best, i, j = top, int(c[0]) + a // n, a % n
    return best, i, j


def farthest(
    rows: Rows,
    n: int,
    gram: Gram,
    Y: NDArray[np.float64] | None = None,
    scale: tuple[float, float] = (1.0, 1.0),
) -> tuple[float, int, int]:
    """Largest distance ``d_x / scale[0] + d_y / scale[1]`` and its first pair (i, j) in
    row-major order: the native kernel when it is built, else (or when the kernel
    raises, logged) the chunked NumPy search over ``rows``. Needs n >= 2."""
    if vibechem_native is not None and vibechem_native.BACKEND == "native" and n >= 2:
        try:
            return vibechem_native.ks_farthest(*_kernel_inputs(gram, Y, n), *scale)
        # C++ exceptions arrive as these; the reference gives the same pair
        except (RuntimeError, ValueError, TypeError) as exc:
            logger.warning("native ks_farthest failed, using the NumPy reference: %r", exc)
    return _farthest_numpy(rows, n)


def _kernel_inputs(
    gram: Gram, Y: NDArray[np.float64] | None, n: int
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.intp], NDArray[np.float64]]:
    same = np.arange(n, dtype=np.intp) if gram.same is None else gram.same
    return gram.Zc, gram.sq, same, np.empty((n, 0)) if Y is None else Y


def ks_order(
    D: NDArray[np.float64] | Rows, to_mean: NDArray[np.float64], start: str
) -> NDArray[np.intp]:
    """Kennard-Stone selection order (ties: lowest index).

    ``D`` is a distance matrix or a function giving the distance rows for an index array.
    ``to_mean`` is each row's distance to the mean, used by ``start = nearest_mean``.
    """
    n = int(to_mean.shape[0])
    rows: Rows = D if callable(D) else lambda idx: D[idx]
    if n <= 2:
        return np.arange(n, dtype=np.intp)
    first = ks_start(rows, to_mean, start)
    order = np.empty(n, dtype=np.intp)
    order[: len(first)] = first
    min_d: NDArray[np.float64] = rows(np.asarray(first, dtype=np.intp)).min(axis=0)
    min_d[first] = -np.inf
    for k in range(len(first), n):
        nxt = int(np.argmax(min_d))
        order[k] = nxt
        np.minimum(min_d, rows(np.array([nxt]))[0], out=min_d)
        min_d[nxt] = -np.inf
    return order


def ks_start(rows: Rows, to_mean: NDArray[np.float64], start: str) -> list[int]:
    """Start rows (n > 2): the most distant pair (first maximum in row-major order; all
    distances 0: rows 0 and 1) or the row nearest the mean."""
    if start == "most_distant":
        _, i, j = _farthest_numpy(rows, int(to_mean.shape[0]))
        return [i, j] if i != j else [0, 1]
    return [int(np.argmin(to_mean))]


def ks_select(
    rows: Rows,
    to_mean: NDArray[np.float64],
    start: str,
    n_select: int,
    gram: Gram,
    Y: NDArray[np.float64] | None = None,
    scale: tuple[float, float] = (1.0, 1.0),
) -> NDArray[np.intp]:
    """The first ``n_select`` rows of the Kennard-Stone order of ``d = d_x / scale[0] +
    d_y / scale[1]`` (``rows`` gives ``d``; ``gram`` and ``Y`` give ``d_x`` and ``d_y``).

    Uses the native kernel when it is built, else (or when the kernel raises, logged)
    ``ks_order``; both give the same order (T3.04 equivalence tests).
    """
    n = int(to_mean.shape[0])
    if vibechem_native is not None and vibechem_native.BACKEND == "native" and n > 2:
        if start == "most_distant":
            _, i, j = farthest(rows, n, gram, Y, scale)
            first = [i, j] if i != j else [0, 1]
        else:
            first = [int(np.argmin(to_mean))]
        if n_select <= len(first):
            return np.asarray(first[:n_select], dtype=np.intp)
        try:
            return vibechem_native.ks_order(*_kernel_inputs(gram, Y, n), *scale, first, n_select)
        # C++ exceptions arrive as these; the reference gives the same order
        except (RuntimeError, ValueError, TypeError) as exc:
            logger.warning("native ks_order failed, using the NumPy reference: %r", exc)
    return ks_order(rows, to_mean, start)[:n_select]


class KennardStone(Block):
    block_id = "split.kennard_stone"
    version = "1.0.0"
    icon = "glyph-kennard-stone"
    references = ("kennard1969", "daszykowski2002", "esbensen2010validation")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = SPLIT_OUTPUTS
    params_type = KennardStoneParams

    def apply(self, spectra: SpectralDataset, params: KennardStoneParams) -> SplitOutputs:
        units = sampling_units(spectra, params.group_aware)
        X = unit_means(spectra.X, units)
        n_test = n_test_units(params, X.shape[0])

        # Step 1: Distance space z (raw X or PCA scores of all split rows)
        z = distance_space(X, params)

        # Step 2: Euclidean distances, a few rows at a time (memory O(n p), not n x n)
        rows, to_mean, gram = gram_rows(z)

        # Step 3 + 4: Start (most distant pair or nearest the mean), then the max-min loop
        # up to n_train units (native kernel when built)
        train = ks_select(rows, to_mean, params.start, X.shape[0] - n_test, gram)

        # Step 5: The first n_train units of the order form the training set
        test_units = np.ones(X.shape[0], dtype=bool)
        test_units[train] = False
        step = f"KennardStone(start={params.start}, space={params.space})"
        return holdout(spectra, test_units, units, params.group_aware, None, step)
