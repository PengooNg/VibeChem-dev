# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_smooth.py
"""Tests for ``preprocess.smooth`` (docs/METHODS.md#smooth)."""

from __future__ import annotations

import math
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks.preprocess.smooth import Smooth, SmoothParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.testing import assert_close, assert_reference

RNG = np.random.default_rng(7)
X = RNG.normal(size=(3, 40)).cumsum(axis=1)  # random-walk spectra, 40 points


def make_dataset(values: np.typing.ArrayLike) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(values, dtype=np.float64))
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.linspace(1100.0, 2500.0, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def run(values: np.typing.ArrayLike, **params: Any) -> SpectralDataset:
    return Smooth().apply(make_dataset(values), parse_params(SmoothParams, params))


def direct(values: np.ndarray, kernel: str, size: float) -> np.ndarray:
    """Independent reference: edge-padded spectrum, kernel written out, one window per point."""
    if kernel == "gaussian":
        r = int(4 * size + 0.5)
        k = np.arange(-r, r + 1)
        weights = np.exp(-(k**2) / (2 * size**2))
        weights /= weights.sum()
    else:
        r = int(size) // 2
        weights = np.full(2 * r + 1, 1 / (2 * r + 1))
    out = np.empty_like(values)
    for i, row in enumerate(values):
        padded = np.concatenate([np.full(r, row[0]), row, np.full(r, row[-1])])
        for j in range(row.size):
            window = padded[j : j + 2 * r + 1]
            out[i, j] = np.median(window) if kernel == "median" else window @ weights
    return out


@pytest.mark.parametrize(
    ("method", "size"),
    [("gaussian", 2.5), ("gaussian", 10.0), ("moving_average", 7), ("median", 5)],
)
def test_matches_direct_convolution(method: str, size: float) -> None:
    key = "sigma" if method == "gaussian" else "window"
    out = run(X, method=method, **{key: size}).X
    expected = direct(X, method, size)
    assert_reference(
        method=f"{method} smoothing ({key}={size}, edge point)",
        dataset="random walk 3x40",
        actual=float(out[1, 0]),
        expected=float(expected[1, 0]),
        rtol=1e-10,
        atol=1e-12,
        source="direct convolution in NumPy (METHODS.md#smooth)",
    )
    assert_close(out, expected, rtol=1e-10, atol=1e-12, name=f"{method} smoothing")


@pytest.mark.parametrize("method", ["gaussian", "moving_average", "median"])
def test_constant_spectrum_unchanged_and_history(method: str) -> None:
    out = run(np.full((1, 9), 2.5), method=method, window=11)  # window longer than p
    assert_close(out.X, np.full((1, 9), 2.5), rtol=1e-10, atol=1e-12, name="constant")
    assert out.signal_unit == "absorbance"
    assert out.history[-1].startswith(f"Smooth(method={method}")


def test_metadata_and_defaults() -> None:
    meta = Smooth.metadata()
    assert meta.fitted is False
    entries = cast(list[dict[str, Any]], meta.to_detail_dict()["params"])
    params = {p["param_id"]: p for p in entries}
    assert params["method"]["default"] == "gaussian"
    assert math.isclose(params["sigma"]["default"], 10.0)
    assert params["sigma"]["visible_if"] == {"param_id": "method", "values": ["gaussian"]}
    assert params["window"]["default"] == 5
    assert params["window"]["odd_only"] is True
