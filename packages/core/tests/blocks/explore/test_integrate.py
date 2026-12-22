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

    # Single point in range -> zero area, peak height = value, peak position = x
    single_area = block.apply(
        ds, parse_params(IntegrateParams, {"method": "area_baseline", "ranges": [[102.0, 102.0]]})
    )
    assert_close(single_area["area_baseline_102"], [0.0, 0.0], rtol=1e-12, atol=1e-12)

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
