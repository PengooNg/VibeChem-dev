# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/explore/test_integrate.py
"""Tests for ``explore.integrate`` (docs/METHODS.md#integrate)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.explore.integrate import BandIntegration, IntegrateParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, axis: Any, unit: str = "cm-1") -> SpectralDataset:
    arr = np.asarray(X, dtype=np.float64)
    n = int(arr.shape[0])
    return SpectralDataset(
        arr,
        Axis(np.asarray(axis, dtype=np.float64), unit),  # type: ignore[arg-type]
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


# Hand-worked spectra on x = [100, 101, 102, 103, 104]:
# s0 = [2, 4, 8, 4, 2]: baseline=2, above=[0,2,6,2,0] -> area_zero=18, area_base=10, peak_base=6 at 102
# s1 = [1, 0, 3, 6, 5]: edge baseline=[1,2,3,4,5], above=[0,-2,0,2,0] -> area_base=0, area_abs=4, peak_base=2 at 103
AXIS = [100.0, 101.0, 102.0, 103.0, 104.0]
SPECTRA = [[2.0, 4.0, 8.0, 4.0, 2.0], [1.0, 0.0, 3.0, 6.0, 5.0]]


@pytest.mark.parametrize(
    ("method", "expected"),
    [
        ("area_zero", [18.0, 12.0]),
        ("area_baseline", [10.0, 0.0]),
        ("area_baseline_abs", [10.0, 4.0]),
        ("peak_height_zero", [8.0, 6.0]),
        ("peak_height_baseline", [6.0, 2.0]),
        ("peak_position_zero", [102.0, 103.0]),
        ("peak_position_baseline", [102.0, 103.0]),
    ],
)
def test_integration_methods_match_hand_calculation(method: str, expected: list[float]) -> None:
    ds = make_dataset(SPECTRA, AXIS)
    out = BandIntegration().apply(
        ds, parse_params(IntegrateParams, {"method": method, "ranges": [[100.0, 104.0]]})
    )
    col = f"{method}_100_104"
    assert_close(out[col], expected, rtol=1e-10, atol=1e-12)
    if method in ("area_baseline", "area_baseline_abs", "area_zero"):
        idx = 1 if method == "area_baseline_abs" else 0
        assert_reference(
            method=f"Band integration ({method})",
            dataset=f"hand calculation, 5-point spectrum s{idx} on [100, 104]",
            actual=float(out[col][idx]),
            expected=expected[idx],
            rtol=1e-10,
            atol=1e-12,
            source="hand-calculated trapezoid rule, METHODS.md#integrate",
        )


def test_descending_wavenumber_axis_gives_identical_positive_areas() -> None:
    asc = make_dataset(SPECTRA, AXIS)
    desc = make_dataset([row[::-1] for row in SPECTRA], AXIS[::-1])
    params = parse_params(
        IntegrateParams,
        {"method": "area_baseline", "ranges": [[100.0, 104.0], [101.0, 103.0]]},
    )
    out_asc = BandIntegration().apply(asc, params)
    out_desc = BandIntegration().apply(desc, params)
    assert list(out_asc) == list(out_desc)
    for col in ("area_baseline_100_104", "area_baseline_101_103"):
        assert_close(out_desc[col], out_asc[col], rtol=1e-12, atol=1e-12)


def test_value_at_and_duplicate_ranges() -> None:
    ds = make_dataset(SPECTRA, AXIS)
    out = BandIntegration().apply(
        ds,
        parse_params(
            IntegrateParams,
            {"method": "value_at", "ranges": [[101.8, 101.8], [101.8, 101.8]]},
        ),
    )
    assert list(out) == ["row_index", "sample_id", "value_at_101.8", "value_at_101.8_2"]
    assert_close(out["value_at_101.8"], [8.0, 3.0], rtol=1e-12, atol=1e-12)
    assert_close(out["value_at_101.8_2"], [8.0, 3.0], rtol=1e-12, atol=1e-12)


def test_single_point_band_and_errors() -> None:
    ds = make_dataset(SPECTRA, AXIS)
    block = BandIntegration()

    # Single point in range -> peak height = value, peak position = x
    for method, expected in (("peak_height_zero", [8.0, 3.0]), ("peak_position_zero", [102.0] * 2)):
        single = block.apply(
            ds, parse_params(IntegrateParams, {"method": method, "ranges": [[102.0, 102.0]]})
        )
        assert_close(single[f"{method}_102"], expected, rtol=1e-12, atol=1e-12)

    # Empty band range -> BLOCK_PARAM_INVALID
    with pytest.raises(ParamError) as exc_empty:
        block.apply(
            ds, parse_params(IntegrateParams, {"method": "area_zero", "ranges": [[200.0, 300.0]]})
        )
    assert exc_empty.value.code == BLOCK_PARAM_INVALID

    # NaN in X -> BLOCK_MISSING_VALUES
    with pytest.raises(BlockInputError) as exc_nan:
        block.apply(
            make_dataset([[1.0, np.nan, 3.0, 4.0, 5.0]], AXIS),
            parse_params(IntegrateParams, {"method": "area_zero", "ranges": [[100.0, 104.0]]}),
        )
    assert exc_nan.value.code == BLOCK_MISSING_VALUES


def test_separate_baseline_matches_hand_calculation_and_validates_ranges() -> None:
    # On s0=[2,4,8,4,2] over [101,103]: chord baseline gives 4.0,
    # whereas separate baseline anchored at [100,104] (y=2) gives [2,6,2] -> area 8.0.
    # On s1=[1,0,3,6,5] over [102,104]: baseline through (100,1)-(104,5) is [3,4,5],
    # so y - b = [0,2,0] -> area 2.0.
    # Sub-grid baseline [100.5, 103.5] on s0 interpolates y=3 at both anchors -> [1,5,1] -> area 6.0.
    ds = make_dataset(SPECTRA, AXIS)
    block = BandIntegration()

    out_shared = block.apply(
        ds,
        parse_params(
            IntegrateParams,
            {
                "method": "area_separate_baseline",
                "ranges": [[101.0, 103.0], [102.0, 104.0]],
                "baseline_ranges": [[100.0, 104.0], [100.0, 104.0]],
            },
        ),
    )
    assert_close(out_shared["area_separate_baseline_101_103"], [8.0, 0.0], rtol=1e-10, atol=1e-12)
    assert_close(out_shared["area_separate_baseline_102_104"], [5.0, 2.0], rtol=1e-10, atol=1e-12)
    assert_reference(
        method="Band integration (area_separate_baseline)",
        dataset="hand calculation, shoulder band [101, 103] with baseline [100, 104]",
        actual=float(out_shared["area_separate_baseline_101_103"][0]),
        expected=8.0,
        rtol=1e-10,
        atol=1e-12,
        source="hand-calculated trapezoid above separate baseline, METHODS.md#integrate",
    )

    # Sub-grid anchor interpolation + 1:1 pairing
    out_sub = block.apply(
        ds,
        parse_params(
            IntegrateParams,
            {
                "method": "area_separate_baseline",
                "ranges": [[101.0, 103.0], [102.0, 104.0]],
                "baseline_ranges": [[100.5, 103.5], [100.0, 104.0]],
            },
        ),
    )
    assert_close(out_sub["area_separate_baseline_101_103"][0], 6.0, rtol=1e-10, atol=1e-12)
    assert_close(out_sub["area_separate_baseline_102_104"][1], 2.0, rtol=1e-10, atol=1e-12)

    # Descending axis gives identical result
    desc = make_dataset([row[::-1] for row in SPECTRA], AXIS[::-1])
    out_desc = block.apply(
        desc,
        parse_params(
            IntegrateParams,
            {
                "method": "area_separate_baseline",
                "ranges": [[101.0, 103.0]],
                "baseline_ranges": [[100.0, 104.0]],
            },
        ),
    )
    assert_close(out_desc["area_separate_baseline_101_103"], [8.0, 0.0], rtol=1e-12, atol=1e-12)

    # Mismatched count and empty baseline range raise BLOCK_PARAM_INVALID
    with pytest.raises(ParamError) as exc_len:
        block.apply(
            ds,
            parse_params(
                IntegrateParams,
                {
                    "method": "area_separate_baseline",
                    "ranges": [[100.0, 102.0], [101.0, 103.0], [102.0, 104.0]],
                    "baseline_ranges": [[100.0, 104.0], [100.0, 104.0]],
                },
            ),
        )
    assert exc_len.value.code == BLOCK_PARAM_INVALID
    assert exc_len.value.params["param_id"] == "baseline_ranges"

    with pytest.raises(ParamError) as exc_empty:
        block.apply(
            ds,
            parse_params(
                IntegrateParams,
                {
                    "method": "area_separate_baseline",
                    "ranges": [[101.0, 103.0]],
                    "baseline_ranges": [[200.0, 300.0]],
                },
            ),
        )
    assert exc_empty.value.code == BLOCK_PARAM_INVALID
    assert exc_empty.value.params["param_id"] == "baseline_ranges"


@pytest.mark.parametrize(
    "method", ["area_baseline", "area_baseline_abs", "area_separate_baseline", "area_zero"]
)
def test_an_area_needs_two_axis_points(method: str) -> None:
    """Audit F05: one point gave the area 0 without a word."""
    ds = make_dataset(SPECTRA, AXIS)
    with pytest.raises(ParamError) as err:
        BandIntegration().apply(
            ds, parse_params(IntegrateParams, {"method": method, "ranges": [[101.5, 102.5]]})
        )
    assert err.value.code == BLOCK_PARAM_INVALID
    assert err.value.params["param_id"] == "ranges"


@pytest.mark.parametrize("descending", [False, True])
def test_value_at_refuses_a_wavelength_outside_the_axis(descending: bool) -> None:
    """Audit F04: it silently used the end point."""
    step = -1 if descending else 1
    ds = make_dataset([row[::step] for row in SPECTRA], AXIS[::step])

    def value_at(x: float) -> Any:
        params = parse_params(IntegrateParams, {"method": "value_at", "ranges": [[x, x]]})
        return BandIntegration().apply(ds, params)[f"value_at_{x:g}"]

    # Up to one axis step (1 cm-1) outside is still the end point
    assert_close(value_at(99.0), [2.0, 1.0], rtol=0, atol=0)
    assert_close(value_at(105.0), [2.0, 5.0], rtol=0, atol=0)
    for x in (98.9, 105.1, 99999.0):
        with pytest.raises(ParamError) as err:
            value_at(x)
        assert err.value.code == BLOCK_PARAM_INVALID
        assert err.value.params["param_id"] == "ranges"


def test_value_at_on_a_one_point_axis() -> None:
    ds = make_dataset([[7.0]], [1000.0])
    params = {"method": "value_at", "ranges": [[1000.0, 1000.0]]}
    out = BandIntegration().apply(ds, parse_params(IntegrateParams, params))
    assert_close(out["value_at_1000"], [7.0], rtol=0, atol=0)
    with pytest.raises(ParamError):
        BandIntegration().apply(
            ds, parse_params(IntegrateParams, params | {"ranges": [[1010.0, 1010.0]]})
        )


def test_value_at_cuts_an_open_range_to_the_axis() -> None:
    """As ``plot.spectral_map``: the default range gives the middle of the axis, not its end."""
    ds = make_dataset([[1.0, 2.0, 3.0, 4.0, 5.0]], [100.0, 101.0, 102.0, 103.0, 104.0])
    for ranges, value in (([[-1e9, 1e9]], 3.0), ([[103.0, 1e9]], 4.0), ([[90.0, 102.0]], 2.0)):
        params = parse_params(IntegrateParams, {"method": "value_at", "ranges": ranges})
        table = BandIntegration().apply(ds, params)
        assert next(v[0] for k, v in table.items() if k.startswith("value_at")) == value


GAP_AXIS = [0.0, 1.0, 2.0, 3.0, 100.0, 101.0, 102.0, 103.0]


@pytest.mark.parametrize("descending", [False, True])
@pytest.mark.parametrize("method", ["area_zero", "area_separate_baseline", "area_baseline_abs"])
def test_an_area_leaves_out_the_gap_of_a_cut(method: str, descending: bool) -> None:
    """Audit R5: a flat signal of 1 on 0-3 and 100-103 had area 103 instead of 6."""
    level = 1.0 if method == "area_zero" else 0.0
    row = np.ones(8) if level else np.array([0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0])
    axis = np.array(GAP_AXIS)
    ds = make_dataset(
        row[None, ::-1] if descending else row[None], axis[::-1] if descending else axis
    )
    table = BandIntegration().apply(ds, IntegrateParams(method=method, ranges=((0.0, 103.0),)))
    column = next(k for k in table if k not in ("row_index", "sample_id"))
    assert float(table[column][0]) == pytest.approx(6.0 if level else 2.0, rel=1e-12)


def test_a_band_that_only_crosses_the_gap_has_no_area() -> None:
    ds = make_dataset([[1.0] * 8], GAP_AXIS)
    with pytest.raises(ParamError) as info:
        BandIntegration().apply(ds, IntegrateParams(method="area_zero", ranges=((3.0, 100.0),)))
    assert info.value.params["param_id"] == "ranges"


@pytest.mark.parametrize("descending", [False, True])
def test_value_at_refuses_a_wavelength_inside_the_gap(descending: bool) -> None:
    """Audit R5: 60 gave the value at 100."""
    axis = GAP_AXIS[::-1] if descending else GAP_AXIS
    ds = make_dataset([list(map(float, axis))], axis)
    for target, found in ((3.9, 3.0), (99.2, 100.0)):  # within one step of a kept point
        out = BandIntegration().apply(
            ds, IntegrateParams(method="value_at", ranges=((target, target),))
        )
        assert float(next(v for k, v in out.items() if k.startswith("value"))[0]) == found
    with pytest.raises(ParamError) as info:
        BandIntegration().apply(ds, IntegrateParams(method="value_at", ranges=((60.0, 60.0),)))
    assert info.value.params["constraint"] == "wavelength <= 3 or >= 100"
