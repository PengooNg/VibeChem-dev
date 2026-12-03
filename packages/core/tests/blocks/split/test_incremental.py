# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/split/test_incremental.py
"""T3.03: the row-wise Kennard-Stone / SPXY selection equals the dense n x n version
(the pre-T3.03 code, kept here as the oracle) and never builds the n x n matrix."""

from __future__ import annotations

import tracemalloc
from collections.abc import Callable
from typing import Any

import numpy as np
import pytest
from numpy.typing import NDArray
from scipy.spatial.distance import pdist, squareform

from vibechem_core.blocks.split import n_test_units, sampling_units, unit_means
from vibechem_core.blocks.split.kennard_stone import (
    KennardStone,
    KennardStoneParams,
    distance_space,
    ks_order,
)
from vibechem_core.blocks.split.spxy import SPXY
from vibechem_core.data import Axis, SpectralDataset


def dense_order(
    z: NDArray[np.float64], start: str, y: NDArray[np.float64] | None = None
) -> list[int]:
    """The pre-T3.03 algorithm: full matrices from ``pdist``, one ``ks_order`` call."""
    dist: NDArray[np.float64] = squareform(pdist(z))
    to_mean: NDArray[np.float64] = np.sqrt(((z - z.mean(axis=0)) ** 2).sum(axis=1))
    if y is not None:
        d_y: NDArray[np.float64] = squareform(pdist(y))
        to_mean = (
            to_mean / dist.max() + np.sqrt(((y - y.mean(axis=0)) ** 2).sum(axis=1)) / d_y.max()
        )
        dist = dist / dist.max() + d_y / d_y.max()
    return ks_order(dist, to_mean, start, z.shape[1]).tolist()


def dataset(X: Any, y: Any = None, groups: list[str] | None = None) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = 0 if y is None else np.asarray(y).shape[1]
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        group_ids=groups,
        y=y,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def selected(out: Any) -> list[int]:
    return sorted(int(r) for r in out["folds"].folds[0].validation)


def dense_test_set(X: Any, params: KennardStoneParams, y: Any = None) -> list[int]:
    n_test = n_test_units(params, len(X))
    order = dense_order(distance_space(np.asarray(X, float), params), params.start, y)
    return sorted(order[len(X) - n_test :])


CASES: dict[str, Callable[[np.random.Generator], NDArray[np.float64]]] = {
    "random": lambda r: r.normal(size=(300, 40)),
    "baseline": lambda r: r.normal(size=(300, 40)) * 0.01 + 1000.0,  # big offset, small spread
    "integer ties": lambda r: r.integers(0, 3, size=(120, 3)).astype(float),
    "integer grid": lambda r: r.integers(0, 6, size=(500, 5)).astype(float),
    "near duplicates": lambda r: (
        np.repeat(r.normal(size=(60, 20)), 3, axis=0) + r.normal(size=(180, 20)) * 1e-5
    ),
    "duplicate rows": lambda r: np.repeat(r.normal(size=(40, 6)), 3, axis=0),
    "more rows than a chunk": lambda r: r.normal(size=(700, 5)),
}


@pytest.mark.parametrize("name", list(CASES))
@pytest.mark.parametrize("start", ["most_distant", "nearest_mean"])
@pytest.mark.parametrize("space", ["x", "pca"])
def test_ks_and_spxy_match_the_dense_selection(name: str, start: str, space: str) -> None:
    if space == "pca" and "integer" in name:
        pytest.skip("PCA scores of tied integer rows differ by rounding noise: no exact ties")
    rng = np.random.default_rng(7)
    X = CASES[name](rng)
    y = (
        rng.integers(0, 5, size=(len(X), 1)).astype(float)
        if "ties" in name
        else rng.normal(size=(len(X), 2))
    )
    params = KennardStoneParams(start=start, space=space)
    assert selected(KennardStone().apply(dataset(X), params)) == dense_test_set(X, params)
    assert selected(SPXY().apply(dataset(X, y), params)) == dense_test_set(X, params, y)


def test_rounding_noise_does_not_decide_near_ties() -> None:
    # R76: native and NumPy distances differ by rounding; below the tie tolerance the
    # lowest index wins, so noise of 1e-9 must give the order of the exact ties
    rng = np.random.default_rng(3)
    z = np.repeat(rng.normal(size=(20, 4)), 3, axis=0)
    exact: NDArray[np.float64] = squareform(pdist(z))
    noise = rng.uniform(0.0, 1e-9, exact.shape)
    noisy = exact + noise + noise.T
    np.fill_diagonal(noisy, 0.0)
    to_mean = np.linalg.norm(z - z.mean(axis=0), axis=1)
    for start in ("most_distant", "nearest_mean"):
        expected = ks_order(exact, to_mean, start, 4).tolist()
        noisy_mean = to_mean + rng.uniform(0.0, 1e-12, 60)
        assert ks_order(noisy, noisy_mean, start, 4).tolist() == expected


def test_group_means_match_the_dense_selection() -> None:
    rng = np.random.default_rng(5)
    X = rng.normal(size=(120, 8))
    groups = [f"g{i // 4}" for i in range(120)]
    params = KennardStoneParams()
    data = dataset(X, groups=groups)
    units = sampling_units(data, True)
    means = unit_means(data.X, units)
    expected = set(dense_test_set(means, params))
    out = KennardStone().apply(data, params)
    got = {int(r) // 4 for r in out["folds"].folds[0].validation}
    assert got == expected


def test_peak_memory_has_no_n_by_n_matrix() -> None:
    # 5,000 rows: the dense matrix alone was 200 MB (and about 300 MB with pdist).
    rng = np.random.default_rng(0)
    data = dataset(rng.normal(size=(5000, 50)), rng.normal(size=(5000, 1)))
    params = KennardStoneParams(start="nearest_mean")
    for block in (KennardStone(), SPXY()):
        tracemalloc.start()
        block.apply(data, params)
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        assert peak < 50e6, f"{block.block_id}: {peak / 1e6:.0f} MB"
