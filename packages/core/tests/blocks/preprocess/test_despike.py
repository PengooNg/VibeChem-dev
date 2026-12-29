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


def test_coca_lopez_auto_prominence_leaves_pure_noise_quiet_and_catches_spikes() -> None:
    # Default prominence = 0 uses 7 * each spectrum's own noise (MAD of second differences):
    # pure noise changes << 1% of points, while >=10x-noise spikes are still removed.
    rng = np.random.default_rng(42)
    n, p = 100, 400
    axis = np.arange(p, dtype=np.float64)
    noise = rng.normal(0.0, 1.0, size=(n, p))

    clean_out = run(noise, axis, method="coca_lopez", width=5.0).X
    changed_rate = float(np.count_nonzero(clean_out != noise)) / noise.size
    assert changed_rate < 0.005, f"expected <0.5% changed on pure noise, got {changed_rate:.4%}"

    spiked = noise.copy()
    spiked[:, 200] += 10.0  # 10x noise spike
    repaired = run(spiked, axis, method="coca_lopez", width=5.0).X
    detected_rate = float(np.count_nonzero(np.abs(repaired[:, 200] - noise[:, 200]) < 4.0)) / n
    assert detected_rate >= 0.95, f"expected >=95% spike detection, got {detected_rate:.2%}"


def test_coca_lopez_auto_prominence_is_seven_times_the_second_difference_noise() -> None:
    # Hand formula (Quan 2026-12-25): 7 * 1.4826 * MAD(second differences) / sqrt(6), on steep
    # bands, whose slope a first-difference estimate would count as noise
    rng = np.random.default_rng(3)
    axis = np.arange(600, dtype=np.float64)
    bands = 100.0 * np.sin(axis / 12.0)
    X = bands + rng.normal(size=(20, 600))
    spikes = rng.integers(5, 595, size=(20, 12))
    np.put_along_axis(X, spikes, np.take_along_axis(X, spikes, 1) + rng.uniform(5, 25, (20, 12)), 1)
    for row in X:
        d = np.diff(row, 2)
        noise = float(1.4826 * np.median(np.abs(d - np.median(d))) / np.sqrt(6.0))
        assert 0.8 < noise < 1.5  # the true noise SD is 1; the bands do not inflate it
        auto = run(row, axis, method="coca_lopez", width=5.0).X
        typed = run(row, axis, method="coca_lopez", width=5.0, prominence=7.0 * noise).X
        assert np.array_equal(auto, typed)


def test_coca_lopez_auto_prominence_on_spectra_without_measurable_noise() -> None:
    kw: dict[str, Any] = {"method": "coca_lopez", "width": 5.0}
    axis = np.arange(50, dtype=np.float64)
    flat = np.full(50, 3.0)
    assert np.array_equal(run(flat, axis, **kw).X[0], flat)
    # more than half of the second differences are equal (MAD = 0): no lower limit
    spiked = flat.copy()
    spiked[20] += 1.0
    assert np.array_equal(run(spiked, axis, **kw).X[0], flat)
    # noise is estimated per spectrum: a noisy neighbour does not hide the small spike
    noisy = np.random.default_rng(0).normal(scale=100.0, size=50)
    assert np.array_equal(run([spiked, noisy], axis, **kw).X[0], flat)
    for n in (1, 2, 3):
        short = np.arange(n, dtype=np.float64)
        assert np.array_equal(run(short, axis[:n], **kw).X[0], short)


def test_coca_lopez_takes_no_rounding_step_for_a_spike() -> None:
    # Noise of 0.3 rounding steps: most neighbours are equal, so no noise can be measured
    rng = np.random.default_rng(11)
    axis = np.arange(400, dtype=np.float64)
    X = 0.5 + 0.01 * np.round(rng.normal(scale=0.3, size=(50, 400)))
    kw: dict[str, Any] = {"method": "coca_lopez", "width": 5.0}
    assert np.mean(run(X, axis, **kw).X != X) < 0.002  # 13 % without the rule
    spiked = X.copy()
    spiked[:, 200] = 0.5 + 0.01 * 5
    assert (run(spiked, axis, **kw).X[:, 200] < 0.5 + 0.01 * 2.5).all()  # five steps are a spike


def test_coca_lopez_explicit_prominence_is_unchanged() -> None:
    # A small explicit positive prominence still overrides the automatic 7x-noise floor
    rng = np.random.default_rng(7)
    axis = np.arange(100, dtype=np.float64)
    row = rng.normal(0.0, 1.0, size=(1, 100))
    auto_out = run(row, axis, method="coca_lopez", width=5.0, prominence=0.0).X
    low_out = run(row, axis, method="coca_lopez", width=5.0, prominence=0.5).X
    assert int(np.count_nonzero(auto_out != row)) < 5
    assert int(np.count_nonzero(low_out != row)) > 20


def test_metadata_and_defaults() -> None:
    meta = Despike.metadata()
    assert meta.fitted is False
    assert meta.version == "1.2.0"
    entries = {p["param_id"]: p for p in meta.to_detail_dict()["params"]}  # type: ignore[union-attr]
    assert entries["method"]["default"] == "whitaker_hayes"
    assert entries["threshold"]["default"] == 7.0
    assert entries["window"]["default"] == 5
    assert entries["width"]["visible_if"] == {"param_id": "method", "values": ["coca_lopez"]}
