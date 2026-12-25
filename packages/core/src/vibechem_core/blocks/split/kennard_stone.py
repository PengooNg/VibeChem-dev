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
from typing import Protocol

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.split import (
    SPLIT_OUTPUTS,
    SplitOutputs,
    SplitParams,
    holdout,
    n_test_units,
    require_two_groups,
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
class PanelSplitParams(SplitParams):
    """``SplitParams`` with Block Panel metadata (DATA_MODEL.md §9.4); same values and rules."""

    size_by: str = Param(
        "fraction", choices=("fraction", "count"), essential=True, control="segmented", preview=True
    )
    test_fraction: float = Param(
        0.25,
        min=0.0,
        max=1.0,
        visible_if=("size_by", ("fraction",)),
        essential=True,
        control="slider",
        preview=True,
    )
    n_test: int = Param(
        1, min=1, visible_if=("size_by", ("count",)), essential=True, control="slider", preview=True
    )
    group_aware: bool = Param(True, preview=True)


@dataclass(frozen=True)
class KennardStoneParams(PanelSplitParams):
    start: str = Param("most_distant", choices=("most_distant", "nearest_mean"), preview=True)
    space: str = Param("x", choices=("x", "pca"), preview=True)
    variance: float = Param(
        0.99,
        min=0.01,
        max=1.0,
        visible_if=("space", ("pca",)),
        control="slider",
        preview=True,
    )


class SpaceParams(Protocol):
    """Parameter objects with ``space`` and ``variance`` for :func:`distance_space`."""

    @property
    def space(self) -> str: ...
    @property
    def variance(self) -> float: ...


def distance_space(X: NDArray[np.float64], params: SpaceParams) -> NDArray[np.float64]:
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

# Values within tie_tol of the best count as tied (lowest index wins), in the NumPy path
# and in the native kernel alike, so the two backends and different CPUs make the same
# split (R76): at least TIE_RTOL of the spread, and above the worst-case rounding of the
# Gram identity, 2 sqrt((p + 2) eps) of the spread (8e-8 at p = 6, 2e-6 at p = 4000)
TIE_RTOL = 1e-6


def tie_tol(to_mean: NDArray[np.float64], p: int) -> float:
    """Tie tolerance of one selection on ``p`` columns; ``max(to_mean)`` is at least half
    the largest distance (triangle inequality through the mean)."""
    if not to_mean.size:
        return 0.0
    rounding = 2.0 * float(np.sqrt((p + 2) * np.finfo(np.float64).eps))
    return max(TIE_RTOL, rounding) * float(to_mean.max())


def first_max(v: NDArray[np.float64], tol: float) -> int:
    """Lowest index whose value is within ``tol`` of the largest."""
    return int(np.argmax(v >= v.max() - tol))


def gram_rows(Z: NDArray[np.float64]) -> tuple[Rows, NDArray[np.float64], Gram]:
    """Distance rows of ``Z`` by the Gram identity, each row's distance to the mean, and
    the arrays behind the rows (for the native kernel).

    Integer-valued data (counts, scores) is used as it is: the identity is then exact and
    tied distances stay exactly tied (lowest index wins, as on the full matrix). Other data
    is centred first, so the identity does not cancel on spectra with a large baseline, and
    rows that are exactly equal are given distance 0. Distances between different rows that
    differ by less than about 1e-7 of the spread are below the rounding of the identity;
    the selection treats values within ``tie_tol`` as tied, so that noise does not decide.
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


def _farthest_numpy(rows: Rows, n: int, tol: float = 0.0) -> tuple[float, int, int]:
    """Largest distance and the first position (i, j) in row-major order whose distance
    is within ``tol`` of it."""
    chunks = _chunks(n)
    tops = [float(rows(c).max()) for c in chunks]
    best = max(tops)
    # the first chunk holding a tied pair (the chunk of the maximum always qualifies)
    c = next(c for c, top in zip(chunks, tops, strict=True) if top >= best - tol)
    a = int(np.argmax(rows(c).ravel() >= best - tol))
    return best, int(c[0]) + a // n, a % n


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
        # C++ exceptions arrive as these; the reference gives the same value up to rounding
        except (RuntimeError, ValueError, TypeError) as exc:
            logger.warning(
                "native ks_farthest failed, using the NumPy reference: %r", exc, exc_info=True
            )
    return _farthest_numpy(rows, n)


def _kernel_inputs(
    gram: Gram, Y: NDArray[np.float64] | None, n: int
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.intp], NDArray[np.float64]]:
    same = np.arange(n, dtype=np.intp) if gram.same is None else gram.same
    return gram.Zc, gram.sq, same, np.empty((n, 0)) if Y is None else Y


def ks_order(
    D: NDArray[np.float64] | Rows, to_mean: NDArray[np.float64], start: str, p: int
) -> NDArray[np.intp]:
    """Kennard-Stone selection order (ties, within ``tie_tol(to_mean, p)``: lowest index).

    ``D`` is a distance matrix or a function giving the distance rows for an index array.
    ``to_mean`` is each row's distance to the mean, used by ``start = nearest_mean`` and,
    with the column count ``p`` of the distance space, for the tie tolerance.
    """
    n = int(to_mean.shape[0])
    rows: Rows = D if callable(D) else lambda idx: D[idx]
    if n <= 2:
        return np.arange(n, dtype=np.intp)
    tol = tie_tol(to_mean, p)
    first = ks_start(rows, to_mean, start, tol)
    order = np.empty(n, dtype=np.intp)
    order[: len(first)] = first
    min_d: NDArray[np.float64] = rows(np.asarray(first, dtype=np.intp)).min(axis=0)
    min_d[first] = -np.inf
    for k in range(len(first), n):
        nxt = first_max(min_d, tol)
        order[k] = nxt
        np.minimum(min_d, rows(np.array([nxt]))[0], out=min_d)
        min_d[nxt] = -np.inf
    return order


def ks_start(rows: Rows, to_mean: NDArray[np.float64], start: str, tol: float) -> list[int]:
    """Start rows (n > 2): the most distant pair (first pair in row-major order within
    ``tol`` of the maximum; all distances 0: rows 0 and 1) or the row nearest the mean
    (lowest index within ``tol``)."""
    if start == "most_distant":
        _, i, j = _farthest_numpy(rows, int(to_mean.shape[0]), tol)
        return [i, j] if i != j else [0, 1]
    return [first_max(-to_mean, tol)]


def ks_select(
    rows: Rows,
    to_mean: NDArray[np.float64],
    start: str,
    n_select: int,
    gram: Gram,
    Y: NDArray[np.float64] | None = None,
    scale: tuple[float, float] = (1.0, 1.0),
) -> tuple[NDArray[np.intp], str]:
    """The first ``n_select`` rows of the Kennard-Stone order of ``d = d_x / scale[0] +
    d_y / scale[1]`` (``rows`` gives ``d``; ``gram`` and ``Y`` give ``d_x`` and ``d_y``),
    and the backend that made the order (``"native"`` or ``"numpy"``).

    Uses the native kernel when it is built, else (or when the kernel raises, logged)
    ``ks_order``. Both give the same order up to rounding: values within ``tie_tol``
    count as tied in both (T3.04 equivalence tests, R76).
    """
    n, p = int(to_mean.shape[0]), int(gram.Zc.shape[1])
    if vibechem_native is not None and vibechem_native.BACKEND == "native" and n > 2:
        tol = tie_tol(to_mean, p)
        try:
            inputs = (*_kernel_inputs(gram, Y, n), *scale)
            if start == "most_distant":
                _, i, j = vibechem_native.ks_farthest(*inputs, tie=tol)
                first = [i, j] if i != j else [0, 1]
            else:
                first = [first_max(-to_mean, tol)]
            if n_select <= len(first):
                return np.asarray(first[:n_select], dtype=np.intp), "native"
            return vibechem_native.ks_order(*inputs, first, n_select, tie=tol), "native"
        # C++ exceptions arrive as these; the reference gives the same order up to rounding
        except (RuntimeError, ValueError, TypeError) as exc:
            logger.warning(
                "native Kennard-Stone failed, using the NumPy reference: %r", exc, exc_info=True
            )
    return ks_order(rows, to_mean, start, p)[:n_select], "numpy"


class KennardStone(Block):
    block_id = "split.kennard_stone"
    version = "1.1.0"  # R76 tie rule can change the selection (R105 a)
    icon = "glyph-kennard-stone"
    references = ("kennard1969", "daszykowski2002", "esbensen2010validation")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = SPLIT_OUTPUTS
    params_type = KennardStoneParams

    def apply(self, spectra: SpectralDataset, params: KennardStoneParams) -> SplitOutputs:
        units = sampling_units(spectra, params.group_aware)
        X = unit_means(spectra.X, units)
        require_two_groups(X.shape[0], params.group_aware and spectra.group_ids is not None)
        n_test = n_test_units(params, X.shape[0])

        # Step 1: Distance space z (raw X or PCA scores of all split rows)
        z = distance_space(X, params)

        # Step 2: Euclidean distances, a few rows at a time (memory O(n p), not n x n)
        rows, to_mean, gram = gram_rows(z)

        # Step 3 + 4: Start (most distant pair or nearest the mean), then the max-min loop
        # up to n_train units (native kernel when built)
        train, backend = ks_select(rows, to_mean, params.start, X.shape[0] - n_test, gram)

        # Step 5: The first n_train units of the order form the training set
        test_units = np.ones(X.shape[0], dtype=bool)
        test_units[train] = False
        step = f"KennardStone(start={params.start}, space={params.space}, backend={backend})"
        return holdout(spectra, test_units, units, params.group_aware, None, step)
