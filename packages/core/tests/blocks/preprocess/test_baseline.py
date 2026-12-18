# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_baseline.py
"""Tests for ``preprocess.baseline`` (docs/METHODS.md#baseline)."""

from __future__ import annotations

from typing import cast

import numpy as np
import pytest
from numpy.typing import ArrayLike, NDArray
from pybaselines import Baseline as PyBaseline  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.preprocess.baseline import BaselineCorrection, BaselineParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError
from vibechem_core.testing import assert_close, assert_reference

LAM = np.linspace(400.0, 2500.0, 600)
U = 2.0 * (LAM - LAM.min()) / (LAM.max() - LAM.min()) - 1.0
# A smooth known baseline and two positive Gaussian peaks (height 1.0 and 0.8).
BASELINE = 0.20 + 0.30 * U + 0.15 * U**2
PEAKS = 1.0 * np.exp(-0.5 * ((LAM - 1200.0) / 18.0) ** 2) + 0.8 * np.exp(
    -0.5 * ((LAM - 1700.0) / 25.0) ** 2
)
PEAK_HEIGHT = float(PEAKS.max())


def make_dataset(X: ArrayLike, axis: ArrayLike) -> SpectralDataset:
    x: NDArray[np.float64] = np.asarray(X, dtype=np.float64)
    n = int(x.shape[0])
    return SpectralDataset(
        x,
        Axis(axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def run(X: ArrayLike, axis: ArrayLike, **params: object) -> NDArray[np.float64]:
    return BaselineCorrection().apply(make_dataset(X, axis), parse_params(BaselineParams, params)).X


def recovered_baseline(method: str, **params: object) -> NDArray[np.float64]:
    y = BASELINE + PEAKS
    return y - run(y[None, :], LAM, method=method, **params)[0]


def test_metadata_and_history() -> None:
    meta = BaselineCorrection.metadata()
    assert meta.fitted is False
    assert meta.to_detail_dict()["implementation"] == {
        "library": "vibechem",
        "function": "vibechem_core.blocks.preprocess.baseline.BaselineCorrection",
    }
    out = (
        BaselineCorrection()
        .apply(
            make_dataset([[1.0, 3.0, 2.0, 5.0, 4.0]], [1.0, 2.0, 3.0, 4.0, 5.0]),
            parse_params(BaselineParams, {"method": "polynomial", "poly_order": 2}),
        )
        .history
    )
    assert out == ("Baseline(method=polynomial)",)


def test_polynomial_recovers_a_polynomial_of_its_order_exactly() -> None:
    coefs = [0.5, 2e-3, -1e-6, 3e-10]  # degree 3 in lambda
    y = sum((c * LAM**d for d, c in enumerate(coefs)), np.zeros_like(LAM))
    out = run(y[None, :], LAM, method="polynomial", poly_order=3)[0]
    assert_close(out, np.zeros_like(y), rtol=0.0, atol=1e-10, name="polynomial baseline")


def test_polynomial_known_baseline_and_peaks() -> None:
    err = float(np.abs(recovered_baseline("polynomial", poly_order=5) - BASELINE).max())
    # one least-squares fit: the peaks pull it up by a few percent of their height
    assert err <= 0.15 * PEAK_HEIGHT
    assert_reference(
        method="Baseline polynomial (max abs baseline error)",
        dataset="600-point quadratic baseline + 2 Gaussian peaks",
        actual=err,
        expected=0.0,
        rtol=0.0,
        atol=0.15 * PEAK_HEIGHT,
        source="known synthetic baseline (METHODS.md#baseline)",
    )


@pytest.mark.parametrize(
    ("method", "tolerance"),
    [("als", 0.05), ("airpls", 0.10), ("snip", 0.01), ("rubberband", 0.01), ("linear", 0.20)],
)
def test_known_baseline_and_peaks(method: str, tolerance: float) -> None:
    err = float(np.abs(recovered_baseline(method) - BASELINE).max())
    assert err <= tolerance * PEAK_HEIGHT
    assert_reference(
        method=f"Baseline {method} (max abs baseline error)",
        dataset="600-point quadratic baseline + 2 Gaussian peaks",
        actual=err,
        expected=0.0,
        rtol=0.0,
        atol=tolerance * PEAK_HEIGHT,
        source="known synthetic baseline (METHODS.md#baseline)",
    )


def test_linear_goes_through_the_first_and_last_point() -> None:
    x = np.array([0.0, 1.0, 2.0, 3.0])
    y = np.array([1.0, 5.0, 2.0, 3.0])
    out = run(y[None, :], x, method="linear")[0]
    # baseline = 1 + 2x/3 (osp edge_baseline through x[0] and x[-1])
    assert_close(
        out, np.array([0.0, 10.0 / 3.0, -1.0 / 3.0, 0.0]), rtol=0.0, atol=1e-12, name="linear"
    )


def test_rubberband_is_the_lower_convex_hull() -> None:
    x = np.array([0.0, 1.0, 2.0, 3.0, 4.0])
    y = np.array([2.0, 3.0, 0.0, 3.0, 2.0])
    # hull vertices (0, 2), (2, 0), (4, 2): baseline [2, 1, 0, 1, 2]
    assert_close(
        run(y[None, :], x, method="rubberband")[0],
        np.array([0.0, 2.0, 0.0, 2.0, 0.0]),
        rtol=0.0,
        atol=1e-12,
        name="rubber-band",
    )


def test_rubberband_agrees_with_pybaselines_hull() -> None:
    y = BASELINE + PEAKS
    ours = y - run(y[None, :], LAM, method="rubberband")[0]
    fitter = PyBaseline(x_data=LAM)  # pyright: ignore[reportUnknownVariableType]
    theirs = cast(  # pyright: ignore[reportUnknownArgumentType]
        NDArray[np.float64],
        fitter.rubberband(y)[0],  # pyright: ignore[reportUnknownMemberType]
    )
    assert_close(ours, theirs, rtol=1e-10, atol=1e-12, name="rubber-band vs pybaselines")


def test_rubberband_leaves_a_convex_spectrum_flat() -> None:
    y = (LAM - LAM.mean()) ** 2  # every point is a hull vertex
    assert_close(
        run(y[None, :], LAM, method="rubberband")[0],
        np.zeros_like(y),
        rtol=0.0,
        atol=1e-12,
        name="rubber-band of a convex spectrum",
    )


def test_rubberband_uses_the_edge_line_when_the_hull_is_flat() -> None:
    # three collinear points: ConvexHull raises QhullError; the hull is the edge line
    out = run([[1.0, 2.0, 3.0]], [0.0, 1.0, 2.0], method="rubberband")[0]
    assert_close(out, np.zeros(3), rtol=0.0, atol=1e-12, name="flat hull")


@pytest.mark.parametrize("method", ["polynomial", "als", "airpls", "snip", "rubberband", "linear"])
def test_axis_direction_gives_the_same_result(method: str) -> None:
    y = BASELINE + PEAKS
    forward = run(y[None, :], LAM, method=method)
    backward = run(y[None, ::-1], LAM[::-1], method=method)
    assert_close(backward[:, ::-1], forward, rtol=1e-9, atol=1e-11, name=f"{method} reversed axis")


@pytest.mark.parametrize("method", ["polynomial", "als", "airpls", "snip", "rubberband", "linear"])
def test_a_constant_spectrum_gives_zero(method: str) -> None:
    y = np.full(120, 5.0)
    assert_close(
        run(y[None, :], np.linspace(0.0, 1.0, 120), method=method)[0],
        np.zeros_like(y),
        rtol=0.0,
        atol=1e-6,  # AsLS/airPLS stop at their iteration tolerance, ~1e-7 of the level
        name=f"{method} constant spectrum",
    )


@pytest.mark.parametrize(("method", "tolerance"), [("linear", 1e-12), ("rubberband", 1e-12)])
def test_a_straight_background_is_recovered_exactly(method: str, tolerance: float) -> None:
    # the edge line and the lower hull of a line plus peaks are that line, so the peaks come back
    line = 0.20 + 0.30 * U
    corrected = run((line + PEAKS)[None, :], LAM, method=method)[0]
    assert_close(corrected, PEAKS, rtol=0.0, atol=tolerance, name=f"{method} straight background")


@pytest.mark.parametrize("method", ["polynomial", "als", "airpls", "snip"])
def test_rows_are_corrected_independently(method: str) -> None:
    X = np.vstack((BASELINE + PEAKS, 3.0 * BASELINE + 0.5 * PEAKS))
    together = run(X, LAM, method=method)
    for row in range(X.shape[0]):
        assert_close(
            together[row], run(X[row : row + 1], LAM, method=method)[0], rtol=0.0, atol=0.0,
            name=f"{method} row {row}",
        )  # fmt: skip


def test_poly_order_must_be_below_the_point_count() -> None:
    with pytest.raises(ParamError) as info:
        run([[1.0, 2.0, 4.0, 8.0]], [1.0, 2.0, 3.0, 4.0], method="polynomial", poly_order=4)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "poly_order",
        "reason": "constraint",
        "value": 4,
        "max_allowed": 3,
    }


def test_snip_window_must_fit_the_spectrum() -> None:
    with pytest.raises(ParamError) as info:
        run([[1.0, 2.0, 4.0, 8.0, 4.0]], [1.0, 2.0, 3.0, 4.0, 5.0], method="snip", window=3)
    assert dict(info.value.params) == {
        "param_id": "window",
        "reason": "constraint",
        "value": 3,
        "max_allowed": 2,
    }


def test_als_needs_three_points() -> None:
    with pytest.raises(ParamError) as info:
        run([[1.0, 2.0]], [1.0, 2.0], method="als")
    assert dict(info.value.params) == {"param_id": "method", "reason": "constraint", "value": "als"}
