# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_despike.py
"""Tests for ``preprocess.despike`` (docs/METHODS.md#despike)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import parse_params
from vibechem_core.blocks.preprocess.despike import Despike, DespikeParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.testing import assert_close, assert_reference

P = 80
INDEX: NDArray[np.float64] = np.arange(P, dtype=np.float64)
AXIS: NDArray[np.float64] = 1000.0 - 1.5 * INDEX  # descending, 1.5 axis units per point
BAND = np.exp(-(((INDEX - 40) / 9.0) ** 2)) + 0.4 * np.exp(-(((INDEX - 15) / 6.0) ** 2))
CLEAN = BAND + np.random.default_rng(11).normal(scale=0.004, size=(3, P))  # three spectra
# Coca-Lopez: a spike is a peak narrower than 3 axis units (two points); the prominence limit
# keeps the noise bumps (about 0.01) out of the detection
KW: dict[str, dict[str, float]] = {
    "whitaker_hayes": {},
    "coca_lopez": {"width": 3.0, "prominence": 0.05},
}


def make_dataset(values: np.typing.ArrayLike, axis: np.ndarray = AXIS) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(values, dtype=np.float64))
    n = int(x.shape[0])
    return SpectralDataset(
        x,
        Axis(axis, "cm-1"),
        signal_unit="counts",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def run(values: Any, axis: NDArray[np.float64] = AXIS, **kw: Any) -> SpectralDataset:
    return Despike().apply(make_dataset(values, axis), parse_params(DespikeParams, kw))


def with_spike(index: int, height: float, row: int = 1) -> np.ndarray:
    X = CLEAN.copy()
    X[row, index] += height
    return X


@pytest.mark.parametrize("method", ["whitaker_hayes", "coca_lopez"])
def test_clean_spectra_are_returned_unchanged(method: str) -> None:
    # Strong bands with steep flanks are not spikes (same-sign differences, wide peaks)
    out = run(CLEAN, method=method, **KW[method])  # type: ignore[call-arg]
    assert np.array_equal(out.X, CLEAN)
    assert out.history[-1].endswith("points=0)")


@pytest.mark.parametrize(
    ("method", "height"),
    [("whitaker_hayes", 1.5), ("whitaker_hayes", -0.8), ("coca_lopez", 0.5)],
)
def test_inserted_spike_is_removed_and_clean_points_are_unchanged(
    method: str, height: float
) -> None:
    X = with_spike(30, height)
    out = run(X, method=method, **KW[method]).X  # type: ignore[call-arg]
    assert np.array_equal(out[[0, 2]], CLEAN[[0, 2]])  # rows without a spike
    untouched = np.ones(P, dtype=bool)
    untouched[27:34] = False
    assert np.array_equal(out[1, untouched], CLEAN[1, untouched])
    assert abs(out[1, 30] - CLEAN[1, 30]) < 0.1  # back on the smooth band
    assert abs(out[1, 30] - X[1, 30]) > 0.4


def test_whitaker_hayes_replacement_is_the_window_mean_of_clean_points() -> None:
    # Ramp x_j = j + 1 with +3 added at j = 5 (value 9): d = 1 everywhere except +4 and -3.
    # median(d) = 1, MAD = 0, so both differences at the spike are outliers of opposite sign.
    x = np.array([[1.0, 2.0, 3.0, 4.0, 5.0, 9.0, 6.0, 7.0, 8.0, 9.0, 10.0]])
    out = run(x, INDEX[:11], method="whitaker_hayes", window=3, threshold=7.0)
    expected = np.mean([3.0, 4.0, 5.0, 6.0, 7.0, 8.0])  # clean points 2, 3, 4 and 6, 7, 8
    assert_reference(
        method="despike whitaker_hayes (replaced value)",
        dataset="hand calculation 1x11",
        actual=float(out.X[0, 5]),
        expected=float(expected),
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#despike)",
    )
    others = np.delete(np.arange(11), 5)
    assert np.array_equal(out.X[0, others], x[0, others])
    assert out.history[-1] == "Despike(method=whitaker_hayes, threshold=7, window=3, points=1)"


def test_whitaker_hayes_with_two_spikes_in_reach_of_each_other() -> None:
    # Spikes at 4 and 6, window 1: each has one clean point (3 resp. 7) plus point 5 in reach
    x = np.array([[0.0, 0.0, 0.0, 0.0, 9.0, 0.0, 9.0, 0.0, 0.0, 0.0, 0.0]])
    out = run(x, INDEX[:11], method="whitaker_hayes", window=1)
    assert np.array_equal(out.X, np.zeros((1, 11)))


def test_coca_lopez_ramp_is_repaired_by_linear_interpolation() -> None:
    # Ramp 0..19 with +30 at 10. The peak is 0.97 axis units wide (< 2); its flagged extent is
    # points 8..11 (int(left) - 1 .. int(right) + 1 at 80 % of the prominence), and the repair is
    # linear between the clean points 7 and 12, which reproduces the ramp exactly.
    ramp = np.arange(20, dtype=np.float64)
    x = ramp[None, :].copy()
    x[0, 10] += 30.0
    out = run(x, ramp, method="coca_lopez", width=2.0)
    assert_close(out.X, ramp[None, :], rtol=1e-10, atol=1e-10, name="coca_lopez ramp")


def test_coca_lopez_width_is_measured_in_axis_units() -> None:
    # A plateau two points wide: 2 axis units on a unit axis (< 3, a spike), 8 on a step-4 axis
    x = np.zeros((1, 30))
    x[0, 15:17] = 5.0
    unit = np.arange(30, dtype=np.float64)
    assert np.allclose(run(x, unit, method="coca_lopez", width=3.0).X, 0.0)
    assert np.array_equal(run(x, 4.0 * unit, method="coca_lopez", width=3.0).X, x)


def test_whitaker_hayes_never_flags_the_first_or_last_point() -> None:
    X = CLEAN.copy()
    X[1, 0] += 3.0
    X[2, -1] += 3.0
    assert np.array_equal(run(X, method="whitaker_hayes").X, X)


def test_metadata_and_defaults() -> None:
    meta = Despike.metadata()
    assert meta.fitted is False
    entries = {p["param_id"]: p for p in meta.to_detail_dict()["params"]}  # type: ignore[union-attr]
    assert entries["method"]["default"] == "whitaker_hayes"
    assert entries["threshold"]["default"] == 7.0
    assert entries["window"]["default"] == 5
    assert entries["width"]["visible_if"] == {"param_id": "method", "values": ["coca_lopez"]}
