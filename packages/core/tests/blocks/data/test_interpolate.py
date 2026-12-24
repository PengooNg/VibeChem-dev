# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/data/test_interpolate.py
"""Tests for ``data.interpolate`` (docs/METHODS.md#interpolate)."""

from __future__ import annotations

from typing import cast

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_AXIS_MISMATCH, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.data.interpolate import Interpolate, InterpolateParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


def make_dataset(axis: list[float], rows: list[list[float]]) -> SpectralDataset:
    return SpectralDataset(
        np.array(rows, dtype=np.float64),
        Axis(axis, "index"),
        signal_unit="counts",
        sample_ids=[f"s{i}" for i in range(len(rows))],
        row_index=list(range(len(rows))),
        source_id="ds_test",
    )


def axis_dataset(values: list[float]) -> SpectralDataset:
    return make_dataset(values, [[0.0] * len(values)])


def interp(
    data: SpectralDataset, target_ds: SpectralDataset | None, **values: object
) -> SpectralDataset:
    params = parse_params(InterpolateParams, values)
    if target_ds is None:
        return Interpolate().apply(data, params)
    return Interpolate().apply(data, params, target_axis=target_ds)


DATA = make_dataset([0.0, 1.0, 2.0, 3.0], [[0.0, 10.0, 20.0, 30.0], [0.0, 1.0, 4.0, 9.0]])


def test_metadata_second_input_is_optional() -> None:
    meta = Interpolate.metadata()
    assert meta.fitted is False
    assert [(p.port_id, p.required) for p in meta.inputs] == [
        ("spectra", True),
        ("target_axis", False),
    ]
    assert [name for name, _ in meta.params] == [
        "target",
        "start",
        "stop",
        "n_points",
        "kind",
        "fill_mode",
    ]


def test_linear_to_second_input_axis_matches_numpy_interp() -> None:
    target = axis_dataset([0.5, 1.5, 2.5])
    out = interp(DATA, target)
    np.testing.assert_array_equal(out.axis.values, [0.5, 1.5, 2.5])
    for row in range(2):
        expected = cast(
            NDArray[np.float64], np.interp([0.5, 1.5, 2.5], DATA.axis.values, DATA.X[row])
        )
        np.testing.assert_allclose(out.X[row], expected)
    assert out.history[-1] == "Interpolate(target=second_input, kind=linear, fill=nan, points=3)"


def test_linspace_target_axis() -> None:
    out = interp(DATA, None, target="linspace", start=0.0, stop=3.0, n_points=7)
    np.testing.assert_allclose(out.axis.values, np.linspace(0, 3, 7))
    expected = cast(
        NDArray[np.float64], np.interp(np.linspace(0, 3, 7), DATA.axis.values, DATA.X[1])
    )
    np.testing.assert_allclose(out.X[1], expected)


def test_descending_input_axis_gives_the_same_result() -> None:
    flipped = make_dataset([3.0, 2.0, 1.0, 0.0], [[30.0, 20.0, 10.0, 0.0], [9.0, 4.0, 1.0, 0.0]])
    target = axis_dataset([0.5, 2.5])
    np.testing.assert_allclose(interp(flipped, target).X, interp(DATA, target).X, equal_nan=True)


def test_descending_target_axis_order_is_kept() -> None:
    target = axis_dataset([2.5, 0.5])
    out = interp(DATA, target)
    np.testing.assert_array_equal(out.axis.values, [2.5, 0.5])
    np.testing.assert_allclose(out.X[0], [25.0, 5.0])


@pytest.mark.parametrize(
    ("fill_mode", "expected"),
    [
        ("nan", [np.nan, 0.0, 30.0, np.nan]),
        ("edge", [0.0, 0.0, 30.0, 30.0]),
        ("extrapolate", [-10.0, 0.0, 30.0, 40.0]),
    ],
)
def test_fill_modes_outside_the_axis(fill_mode: str, expected: list[float]) -> None:
    target = axis_dataset([-1.0, 0.0, 3.0, 4.0])
    out = interp(DATA, target, fill_mode=fill_mode)
    np.testing.assert_allclose(out.X[0], expected, equal_nan=True)


def test_nan_gap_is_not_bridged_with_fill_nan() -> None:
    data = make_dataset([0.0, 1.0, 2.0, 3.0], [[0.0, 10.0, np.nan, 30.0]])
    target = axis_dataset([0.5, 1.5, 2.5, 3.0])
    out = interp(data, target, fill_mode="nan")
    np.testing.assert_allclose(out.X[0], [5.0, np.nan, np.nan, 30.0], equal_nan=True)


def test_nan_gap_edge_fill_uses_nearest_segment_edge() -> None:
    data = make_dataset([0.0, 1.0, 2.0, 3.0], [[0.0, 10.0, np.nan, 30.0]])
    target = axis_dataset([1.5, 2.5])
    out = interp(data, target, fill_mode="edge")
    np.testing.assert_allclose(out.X[0], [10.0, 30.0])


def test_cubic_falls_back_to_linear_on_a_short_segment() -> None:
    # Segments of 2-3 points cannot carry a cubic: linear inside them (METHODS.md#interpolate).
    data = make_dataset([0.0, 1.0, 2.0, 3.0], [[0.0, 10.0, np.nan, 30.0]])
    out = interp(data, axis_dataset([0.5, 0.75]), kind="cubic")
    np.testing.assert_allclose(out.X[0], [5.0, 7.5])


def test_cubic_matches_cubic_polynomial_between_knots() -> None:
    x = np.array([0.0, 1.0, 2.0, 3.0, 4.0])
    y = x**3 - 2.0 * x**2 + x + 1.0
    data = make_dataset(x.tolist(), [y.tolist()])
    xt = np.array([0.5, 1.5, 2.5, 3.5])
    out = interp(data, axis_dataset(xt.tolist()), kind="cubic")
    expected = xt**3 - 2.0 * xt**2 + xt + 1.0
    np.testing.assert_allclose(out.X[0], expected, atol=1e-12)


def test_nearest_kind_picks_closest_source_point() -> None:
    out = interp(DATA, axis_dataset([0.2, 1.8, 2.9]), kind="nearest")
    np.testing.assert_allclose(out.X[0], [0.0, 20.0, 30.0])
    np.testing.assert_allclose(out.X[1], [0.0, 4.0, 9.0])


def test_single_point_target_axis_is_rejected() -> None:
    with pytest.raises(ParamError) as info:
        interp(DATA, axis_dataset([0.5]))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "target", "reason": "constraint"}


@pytest.mark.parametrize("fill_mode", ["nan", "edge", "extrapolate"])
def test_mixed_finite_and_nan_rows_match_per_row_results(fill_mode: str) -> None:
    data = make_dataset(
        [0.0, 1.0, 2.0, 3.0],
        [[0.0, 10.0, 20.0, 30.0], [0.0, 10.0, np.nan, 30.0], [1.0, 2.0, 3.0, 4.0]],
    )
    target = axis_dataset([-0.5, 0.5, 1.5, 2.5, 3.5])
    batch = interp(data, target, fill_mode=fill_mode)
    for row in range(data.n_samples):
        single = interp(data.subset([row]), target, fill_mode=fill_mode)
        np.testing.assert_allclose(batch.X[row], single.X[0], equal_nan=True)


def test_cubic_passes_through_every_knot() -> None:
    data = make_dataset([0.0, 1.0, 2.0, 3.0, 4.0], [[0.0, 1.0, 8.0, 27.0, 64.0]])
    out = interp(data, axis_dataset([0.0, 1.0, 2.0, 3.0, 4.0]), kind="cubic")
    np.testing.assert_allclose(out.X[0], [0.0, 1.0, 8.0, 27.0, 64.0])


def test_missing_second_input_is_a_param_error() -> None:
    with pytest.raises(ParamError) as info:
        Interpolate().apply(DATA, InterpolateParams())
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "target", "reason": "constraint"}


def test_unit_mismatch_with_second_input() -> None:
    target = SpectralDataset(
        np.zeros((1, 2)),
        Axis([0.5, 1.5], "nm"),
        signal_unit="counts",
        sample_ids=["t"],
        row_index=[0],
        source_id="ds_other",
    )
    with pytest.raises(BlockInputError) as info:
        interp(DATA, target)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH
    assert info.value.params["port_id"] == "target_axis"


def test_linspace_with_equal_start_and_stop_is_rejected() -> None:
    with pytest.raises(ParamError) as info:
        interp(DATA, None, target="linspace", start=1.0, stop=1.0, n_points=3)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "target", "reason": "constraint"}


def test_n_points_below_two_is_rejected_by_parse_params() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(InterpolateParams, {"target": "linspace", "n_points": 1})
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "n_points",
        "reason": "below_min",
        "value": 1,
    }


@pytest.mark.parametrize("fill_mode", ["nan", "edge", "extrapolate"])
@pytest.mark.parametrize("kind", ["linear", "nearest", "cubic"])
def test_an_end_point_off_by_a_rounding_error_is_the_end(kind: str, fill_mode: str) -> None:
    """Audit F06: the whole last column became NaN."""
    source = make_dataset(
        [400.0, 1000.0, 2000.0, 3000.0, 4000.0],
        [[1.0, 2.0, 5.0, 3.0, 7.0], [1.0, np.nan, 5.0, 3.0, 7.0]],  # fast path, NaN path
    )
    target = axis_dataset([np.nextafter(400.0, 0.0), 2000.0, 4000.0 * (1 + 5e-10)])
    out = interp(source, target, kind=kind, fill_mode=fill_mode)
    np.testing.assert_allclose(out.X, [[1.0, 5.0, 7.0]] * 2, rtol=1e-12)
    np.testing.assert_array_equal(out.axis.values, target.axis.values)


def test_an_end_at_zero_has_a_tolerance_too() -> None:
    """Audit R7: a relative tolerance is 0 there, so -1e-17 gave NaN."""
    out = interp(make_dataset([0.0, 1.0, 2.0], [[3.0, 4.0, 5.0]]), axis_dataset([-1e-17, 1.0, 2.0]))
    np.testing.assert_array_equal(out.X, [[3.0, 4.0, 5.0]])


def test_a_point_further_out_than_a_rounding_error_stays_nan() -> None:
    source = make_dataset([400.0, 4000.0], [[1.0, 7.0]])
    out = interp(source, axis_dataset([400.0 * (1 - 1e-8), 4000.0 * (1 + 1e-8)]))
    assert np.isnan(out.X).all()
