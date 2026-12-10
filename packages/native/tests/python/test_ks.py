# SPDX-License-Identifier: GPL-3.0-or-later
# packages/native/tests/python/test_ks.py
"""T3.04: the Kennard-Stone / SPXY kernel gives the same start pair and selection order
as the NumPy reference in ``vibechem_core.blocks.split.kennard_stone``."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
import pytest
from numpy.typing import NDArray

import vibechem_native

# The reference lives in vibechem_core, which the cibuildwheel test environment does not
# install; the `check` jobs (3 OS, extension built from the same sources) run these tests.
pytest.importorskip("vibechem_core")

from vibechem_core.blocks.split.kennard_stone import (
    _farthest_numpy,  # pyright: ignore[reportPrivateUsage]
    direct_rows,
    gram_rows,
    ks_order,
    tie_tol,
)


def spectra(r: np.random.Generator, n: int = 400, p: int = 200) -> NDArray[np.float64]:
    """Three bands of random height, a slope and noise (as in scripts/bench.py): few
    latent factors, so the pivot pruning of the kernel skips most rows."""
    unit = np.linspace(0.0, 1.0, p)
    bands = np.exp(-(((unit[None, :] - np.array([0.2, 0.5, 0.75])[:, None]) / 0.04) ** 2))
    slope = r.uniform(0.0, 0.3, size=(n, 1)) * unit[None, :]
    return r.uniform(0.5, 1.5, size=(n, 3)) @ bands + slope + r.normal(0.0, 0.01, (n, p))


CASES: dict[str, Callable[[np.random.Generator], NDArray[np.float64]]] = {
    "random": lambda r: r.normal(size=(300, 40)),
    "baseline": lambda r: r.normal(size=(300, 40)) * 0.01 + 1000.0,
    "integer ties": lambda r: r.integers(0, 3, size=(120, 3)).astype(float),
    "integer grid": lambda r: r.integers(0, 6, size=(500, 5)).astype(float),
    "near duplicates": lambda r: (
        np.repeat(r.normal(size=(60, 20)), 3, axis=0) + r.normal(size=(180, 20)) * 1e-5
    ),
    "duplicate rows": lambda r: np.repeat(r.normal(size=(40, 6)), 3, axis=0),
    # R76: copies that differ by rounding only, as PCA scores of duplicated spectra do
    "rounding-noise copies": lambda r: (
        np.repeat(r.normal(size=(40, 6)), 3, axis=0) * (1.0 + r.normal(size=(120, 6)) * 1e-15)
    ),
    "rounding-noise spectra": lambda r: (  # many columns: the largest Gram rounding
        np.repeat(spectra(r, 30, 3000), 3, axis=0) * (1.0 + r.normal(size=(90, 3000)) * 1e-15)
    ),
    "spectra": spectra,
    "one column": lambda r: r.normal(size=(50, 1)),
}


def reference(
    X: NDArray[np.float64], Y: NDArray[np.float64] | None, start: str
) -> tuple[list[int], tuple[float, int, int], tuple[float, float], float]:
    """The T3.03 NumPy path: order, start pair, the SPXY divisors and the tie tolerance."""
    n = X.shape[0]
    x_rows, to_mean, _ = gram_rows(X)
    if Y is None:
        tol = tie_tol(to_mean, X.shape[1])
        far = _farthest_numpy(x_rows, n, tol)
        return ks_order(x_rows, to_mean, start, X.shape[1]).tolist(), far, (1, 1), tol
    y_rows = direct_rows(Y)
    max_x, max_y = _farthest_numpy(x_rows, n)[0], _farthest_numpy(y_rows, n)[0]

    def d_xy(idx: NDArray[np.intp]) -> NDArray[np.float64]:
        return x_rows(idx) / max_x + y_rows(idx) / max_y

    to_mean = to_mean / max_x + np.linalg.norm(Y - Y.mean(axis=0), axis=1) / max_y
    tol = tie_tol(to_mean, X.shape[1])
    far = _farthest_numpy(d_xy, n, tol)
    return ks_order(d_xy, to_mean, start, X.shape[1]).tolist(), far, (max_x, max_y), tol


def test_extension_is_built() -> None:
    assert vibechem_native.BACKEND == "native"


@pytest.mark.parametrize("name", list(CASES))
@pytest.mark.parametrize("spxy", [False, True], ids=["ks", "spxy"])
@pytest.mark.parametrize("start", ["most_distant", "nearest_mean"])
def test_kernel_matches_the_reference(name: str, spxy: bool, start: str) -> None:
    rng = np.random.default_rng(11)
    X = CASES[name](rng)
    n = X.shape[0]
    y: NDArray[np.float64] | None = None
    if spxy:
        ties = "integer" in name
        y = rng.integers(0, 5, (n, 1)).astype(float) if ties else rng.normal(size=(n, 2))
    order, (_, i, j), (max_x, max_y), tol = reference(X, y, start)
    _, _, gram = gram_rows(X)
    same = np.arange(n, dtype=np.intp) if gram.same is None else gram.same
    Y_in = np.empty((n, 0)) if y is None else y
    first = order[: 2 if start == "most_distant" else 1]
    for n_threads in (1, 3, 8):
        if y is not None:  # max_x is the kernel's own farthest pair on x alone
            far_x = vibechem_native.ks_farthest(gram.Zc, gram.sq, same, np.empty((n, 0)), 1, 1)
            assert far_x[0] == pytest.approx(max_x, rel=1e-12)
        far = vibechem_native.ks_farthest(
            gram.Zc, gram.sq, same, Y_in, max_x, max_y, n_threads, tie=tol
        )
        assert (far[1], far[2]) == (min(i, j), max(i, j))
        got = vibechem_native.ks_order(
            gram.Zc, gram.sq, same, Y_in, max_x, max_y, first, n - 5, n_threads, tie=tol
        )
        assert got.tolist() == order[: n - 5]


def test_rejects_bad_input() -> None:
    Zc, sq, same, Y = np.zeros((3, 2)), np.zeros(3), np.arange(3), np.empty((3, 0))
    with pytest.raises(ValueError, match="start rows are equal"):
        vibechem_native.ks_order(Zc, sq, same, Y, 1, 1, [0, 0], 3)
    with pytest.raises(ValueError, match="order size"):
        vibechem_native.ks_order(Zc, sq, same, Y, 1, 1, [0], 4)
    with pytest.raises(ValueError, match="same rows"):
        vibechem_native.ks_order(Zc, sq[:2], same, Y, 1, 1, [0], 2)
    with pytest.raises(ValueError, match="finite"):
        vibechem_native.ks_farthest(np.full((3, 2), np.nan), sq, same, Y, 1, 1)
    with pytest.raises(ValueError, match="at least two rows"):
        vibechem_native.ks_farthest(Zc[:1], sq[:1], same[:1], Y[:1], 1, 1)
    with pytest.raises(ValueError, match="n_threads"):
        vibechem_native.ks_farthest(Zc, sq, same, Y, 1, 1, n_threads=0)
    with pytest.raises(ValueError, match="tie"):
        vibechem_native.ks_order(Zc, sq, same, Y, 1, 1, [0], 2, tie=-1.0)
