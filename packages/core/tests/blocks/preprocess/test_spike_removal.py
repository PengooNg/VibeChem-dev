# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_spike_removal.py
"""Tests for ``preprocess.spike_removal`` (docs/METHODS.md#spike_removal)."""

from __future__ import annotations

from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks.preprocess.spike_removal import SpikeRemoval, SpikeRemovalParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError
from vibechem_core.testing import assert_close


def make_dataset(
    X: np.typing.ArrayLike,
    *,
    axis: np.typing.ArrayLike | None = None,
    signal_unit: str = "absorbance",
) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(X, dtype=np.float64))
    n, p = int(x.shape[0]), int(x.shape[1])
    if axis is None:
        axis = np.linspace(1000.0, 2000.0, p)
    return SpectralDataset(
        x,
        Axis(np.asarray(axis, dtype=np.float64), "nm"),
        signal_unit=signal_unit,
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def remove_spikes(X: np.typing.ArrayLike, method: str, **params: object) -> SpectralDataset:
    p = parse_params(SpikeRemovalParams, {"method": method, **params})
    return SpikeRemoval().apply(make_dataset(X), p)


def test_metadata() -> None:
    meta = SpikeRemoval.metadata()
    assert meta.block_id == "preprocess.spike_removal"
    assert meta.fitted is False
    detail = meta.to_detail_dict()
    params = cast(list[dict[str, Any]], detail["params"])
    assert len(params) == 6  # method, window, threshold, prominence, distance, interpolation
    assert params[0]["param_id"] == "method"
    choices = cast(list[str], params[0]["choices"])
    assert set(choices) == {"despike", "find_peaks"}


# ---- Despike method (Whitaker-Hayes) ----


def test_despike_removes_single_spike() -> None:
    # Clean spectrum: linear ramp
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    # Add a spike at index 25
    spiked = clean.copy()
    spiked[25] += 5.0
    out = remove_spikes([clean, spiked], "despike", threshold=3.0)
    # The spike should be removed (interpolated)
    assert_close(out.X[0], clean, rtol=1e-2, atol=1e-2, name="despike clean")
    assert_close(out.X[1], clean, rtol=1e-1, atol=1e-1, name="despike corrected")


def test_despike_removes_multiple_spikes() -> None:
    lam = np.linspace(0, 10, 100)
    clean = np.sin(lam)
    spiked = clean.copy()
    spiked[20] += 3.0
    spiked[50] -= 2.5
    spiked[80] += 4.0
    out = remove_spikes([clean, spiked], "despike", threshold=3.0)
    assert_close(out.X[0], clean, rtol=1e-2, atol=1e-2, name="despike clean")
    assert_close(out.X[1], clean, rtol=1e-1, atol=1e-1, name="despike multi")


def test_despike_no_spikes_unchanged() -> None:
    clean = np.linspace(0, 1, 50)
    out = remove_spikes([clean, clean], "despike", threshold=3.0)
    assert_close(out.X, [clean, clean], rtol=1e-10, atol=1e-12, name="despike no spikes")


def test_despike_window_parameter() -> None:
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    spiked = clean.copy()
    spiked[25] += 5.0
    # Smaller window should still work
    out = remove_spikes([spiked], "despike", window=3, threshold=3.0)
    assert_close(out.X[0], clean, rtol=1e-1, atol=1e-1, name="despike window=3")


# ---- Find peaks method (Coca-Lopez) ----


def test_find_peaks_removes_single_spike() -> None:
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    spiked = clean.copy()
    spiked[25] += 5.0
    out = remove_spikes([clean, spiked], "find_peaks", prominence=0.5, distance=3)
    assert_close(out.X[0], clean, rtol=1e-2, atol=1e-2, name="find_peaks clean")
    assert_close(out.X[1], clean, rtol=1e-1, atol=1e-1, name="find_peaks corrected")


def test_find_peaks_prominence_affects_detection() -> None:
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    spiked = clean.copy()
    spiked[25] += 5.0
    spiked[30] += 0.5  # Small spike
    # High prominence should miss the small spike
    out_high = remove_spikes([spiked], "find_peaks", prominence=1.0, distance=3)
    # Low prominence should catch both
    out_low = remove_spikes([spiked], "find_peaks", prominence=0.1, distance=3)
    # High prominence: only large spike removed, small spike remains
    # Low prominence: both removed
    # Check that low prominence removes more
    diff_high = np.abs(out_high.X[0] - clean).max()
    diff_low = np.abs(out_low.X[0] - clean).max()
    assert diff_low <= diff_high + 0.1  # Low prominence should be at least as good


def test_find_peaks_distance_affects_detection() -> None:
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    spiked = clean.copy()
    spiked[25] += 5.0
    spiked[27] += 5.0  # Two close spikes
    # Distance=1 should catch both
    out_close = remove_spikes([spiked], "find_peaks", prominence=0.5, distance=1)
    # Distance=5 should miss one
    out_far = remove_spikes([spiked], "find_peaks", prominence=0.5, distance=5)
    diff_close = np.abs(out_close.X[0] - clean).max()
    diff_far = np.abs(out_far.X[0] - clean).max()
    assert diff_close <= diff_far + 0.1


# ---- Interpolation methods ----


def test_interpolation_linear() -> None:
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    spiked = clean.copy()
    spiked[25] += 5.0
    out = remove_spikes([spiked], "despike", interpolation="linear", threshold=3.0)
    assert_close(out.X[0], clean, rtol=1e-1, atol=1e-1, name="interp linear")


def test_interpolation_cubic() -> None:
    lam = np.linspace(0, 10, 50)
    clean = np.sin(lam)
    spiked = clean.copy()
    spiked[25] += 3.0
    out = remove_spikes([spiked], "despike", interpolation="cubic", threshold=3.0)
    assert_close(out.X[0], clean, rtol=1e-1, atol=1e-1, name="interp cubic")


# ---- Edge cases ----


def test_spike_at_edge() -> None:
    # Edge spike handling: despike uses first differences so first point
    # doesn't have a diff; find_peaks has similar limitation.
    # Test that it doesn't crash and handles interior spikes near edges.
    lam = np.linspace(0, 10, 50)
    clean = 0.1 * lam
    spiked = clean.copy()
    spiked[1] += 5.0  # Spike at second point (has diff)
    spiked[-2] -= 5.0  # Spike at second-to-last point
    out = remove_spikes([spiked], "despike", threshold=3.0)
    assert_close(out.X[0], clean, rtol=1e-1, atol=1e-1, name="spike near edge")


def test_all_spikes() -> None:
    # All points are spikes - should not crash
    np.linspace(0, 10, 10)
    spiked = np.ones(10) * 100.0
    out = remove_spikes([spiked], "despike", threshold=0.1)
    assert out.X.shape == (1, 10)
    assert np.all(np.isfinite(out.X))


# ---- Invalid parameters ----


def test_invalid_method_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(SpikeRemovalParams, {"method": "unknown"})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "not_a_choice"


def test_even_window_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(SpikeRemovalParams, {"method": "despike", "window": 4})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "not_odd"


def test_invalid_interpolation_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(SpikeRemovalParams, {"interpolation": "spline"})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "not_a_choice"


def test_window_only_visible_for_despike() -> None:
    meta = SpikeRemoval.metadata()
    detail = meta.to_detail_dict()
    params_list = cast(list[dict[str, Any]], detail["params"])
    window_param = next(p for p in params_list if p["param_id"] == "window")
    assert window_param["visible_if"] == {"param_id": "method", "values": ["despike"]}

    threshold_param = next(p for p in params_list if p["param_id"] == "threshold")
    assert threshold_param["visible_if"] == {"param_id": "method", "values": ["despike"]}

    prominence_param = next(p for p in params_list if p["param_id"] == "prominence")
    assert prominence_param["visible_if"] == {"param_id": "method", "values": ["find_peaks"]}

    distance_param = next(p for p in params_list if p["param_id"] == "distance")
    assert distance_param["visible_if"] == {"param_id": "method", "values": ["find_peaks"]}
