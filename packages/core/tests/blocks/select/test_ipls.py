# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_ipls.py
"""Tests for ``select.ipls`` (docs/METHODS.md#ipls)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.select.ipls import IPLS, IPLSParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, y: Any) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    y2 = None if y is None else np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = 0 if y2 is None else y2.shape[1]
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),  # type: ignore[arg-type]
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y2,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def params(**values: Any) -> IPLSParams:
    return parse_params(IPLSParams, values)


def synthetic_spectra(
    n: int = 48, p: int = 60, seed: int = 11
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    grid = np.linspace(0.0, 1.0, p)
    c1 = rng.uniform(0.0, 1.0, n)
    c2 = rng.uniform(0.0, 1.0, n)
    c3 = rng.uniform(0.0, 1.0, n)
    band1 = np.exp(-0.5 * ((grid - 0.22) / 0.04) ** 2)
    band2 = np.exp(-0.5 * ((grid - 0.75) / 0.04) ** 2)
    band3 = np.exp(-0.5 * ((grid - 0.50) / 0.05) ** 2)
    X = (
        c1[:, None] * band1
        + c2[:, None] * band2
        + 1.2 * c3[:, None] * band3
        + 0.02 * rng.normal(size=(n, p))
    )
    y = (2.0 * c1 + 2.0 * c2 + 0.02 * rng.normal(size=n))[:, None]
    return X, y, grid


def sklearn_fixed_rmsecv(
    X: np.ndarray[Any, Any],
    y: np.ndarray[Any, Any],
    columns: list[int],
    n_components: int,
    n_segments: int,
) -> float:
    n = len(X)
    folds = min(n_segments, n)
    total = 0.0
    count = 0
    for m in range(folds):
        rows = np.arange(n)
        val = np.flatnonzero(rows % folds == m)
        train = np.flatnonzero(rows % folds != m)
        sk: Any = PLSRegression(n_components=n_components, scale=False, max_iter=10_000, tol=1e-20)
        sk.fit(X[train][:, columns], y[train])
        pred = np.asarray(sk.predict(X[val][:, columns]), dtype=np.float64).reshape(
            len(val), y.shape[1]
        )
        total += float(((pred - y[val]) ** 2).sum())
        count += int(y[val].size)
    return float(np.sqrt(total / count))


def test_interval_alone_rmsecv_matches_independent_sklearn_loop() -> None:
    X, y, _ = synthetic_spectra(n=24, p=24, seed=2)
    data = make_dataset(X, y)
    block = IPLS()
    p = params(
        n_components=2,
        n_components_mode="fixed",
        n_segments=4,
        n_intervals=4,
        direction="forward",
    )
    state = block.fit(data, p)
    intervals = np.array_split(np.arange(24), 4)
    expected = np.zeros(24)
    expected_interval = np.zeros(24, dtype=np.int64)
    for j, cols in enumerate(intervals):
        value = sklearn_fixed_rmsecv(X, y, cols.tolist(), 2, 4)
        expected[cols] = value
        expected_interval[cols] = j
    assert_close(state.arrays["score"], expected, rtol=1e-10, atol=1e-12, name="interval RMSECV")
    np.testing.assert_array_equal(state.arrays["interval"], expected_interval)
    assert_reference(
        method="iPLS interval RMSECV",
        dataset="synthetic spectra, interval 0, 2 LVs, 4 segments",
        actual=float(state.arrays["score"][0]),
        expected=float(expected[0]),
        rtol=1e-10,
        atol=1e-12,
        source="independent scikit-learn PLSRegression(scale=False) loop on the same segments",
    )


def test_forward_and_backward_find_both_informative_bands() -> None:
    X, y, grid = synthetic_spectra(seed=5)
    data = make_dataset(X, y)
    band1 = np.abs(grid - 0.22) <= 0.08
    band2 = np.abs(grid - 0.75) <= 0.08
    block = IPLS()
    for direction in ("forward", "backward"):
        p = params(
            n_components=3,
            n_components_mode="fixed",
            n_segments=5,
            n_intervals=6,
            direction=direction,
        )
        state = block.fit(data, p)
        keep = state.arrays["keep"]
        assert state.values["method"] == "ipls"
        assert state.values["n_lv"] == 3
        assert keep.dtype == np.int64
        assert keep.tolist() == sorted(keep.tolist())
        assert set(np.flatnonzero(band1).tolist()).intersection(keep.tolist()), direction
        assert set(np.flatnonzero(band2).tolist()).intersection(keep.tolist()), direction
        out = block.apply(data, p, state)
        scores = out["scores"]
        assert list(scores) == ["axis", "score", "selected", "interval"]
        assert scores["interval"].dtype == np.int64
        assert bool(scores["selected"][keep].all())
        assert out["spectra"].history[-1].startswith("IPLS(")


def test_n_intervals_above_variable_count_is_a_param_error() -> None:
    X, y, _ = synthetic_spectra(n=12, p=6, seed=3)
    block = IPLS()
    p = params(n_components=1, n_components_mode="fixed", n_segments=3, n_intervals=7)
    with pytest.raises(ParamError) as error:
        block.fit(make_dataset(X, y), p)
    assert error.value.code == BLOCK_PARAM_INVALID
    assert dict(error.value.params) == {
        "param_id": "n_intervals",
        "reason": "constraint",
        "constraint": "n_intervals <= 6",
    }


def test_block_metadata() -> None:
    meta = IPLS.metadata()
    assert meta.block_id == "select.ipls"
    assert meta.block_class == "select"
    assert meta.version == "1.1.0"
    assert meta.icon == "glyph-ipls"
    assert meta.fitted
    assert meta.cost == "heavy"
    assert [(p.port_id, p.port_type) for p in meta.inputs] == [("spectra", "Spectra")]
    assert meta.inputs[0].requires == ("y",)
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [
        ("spectra", "Spectra"),
        ("scores", "Table"),
        ("transform", "Transform"),
    ]
    assert [name for name, _ in meta.params] == [
        "n_components",
        "n_components_mode",
        "n_segments",
        "n_intervals",
        "direction",
    ]


@pytest.mark.parametrize("direction", ["forward", "backward"])
def test_a_flat_interval_is_scored_but_never_chosen(direction: str) -> None:
    """Audit F32: one interval of zeros stopped the block with a message on n_components."""
    rng = np.random.default_rng(0)
    X = rng.normal(size=(30, 40))
    X[:, 8:16] = 0.0
    noise = rng.normal(size=30)  # nothing to find: the mean alone may be the best model
    for y in (X[:, 20:24].sum(axis=1), noise):
        ds = SpectralDataset(
            X, Axis(np.arange(40.0), "nm"), signal_unit="absorbance",
            sample_ids=[f"s{i}" for i in range(30)], row_index=np.arange(30), source_id="t",
            y=y[:, None], y_columns=["c"], y_units=["u"],
        )  # fmt: skip
        params = parse_params(IPLSParams, {"n_intervals": 5, "direction": direction})
        state = IPLS().fit(ds, params)
        keep = state.arrays["keep"]
        assert keep.size
        assert not set(keep.tolist()) & set(range(8, 16))
        assert np.isfinite(state.arrays["score"]).all()
    flat = SpectralDataset(
        np.ones((30, 40)), ds.axis, signal_unit="absorbance", sample_ids=ds.sample_ids,
        row_index=ds.row_index, source_id="t", y=ds.y, y_columns=["c"], y_units=["u"],
    )  # fmt: skip
    with pytest.raises(ParamError) as info:
        IPLS().fit(flat, params)
    assert info.value.params["constraint"] == "rank(X) >= 1"
