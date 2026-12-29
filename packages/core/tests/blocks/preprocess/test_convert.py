# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_convert.py
"""Tests for ``preprocess.convert`` and ``preprocess.shift_scale`` (docs/METHODS.md#convert,
#shift-scale)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.preprocess import BLOCK_VALUES_NOT_POSITIVE
from vibechem_core.blocks.preprocess.convert import Convert, ConvertParams
from vibechem_core.blocks.preprocess.shift_scale import ShiftScale, ShiftScaleParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

LOG2 = 0.30102999566398120  # log10(2)


def make_dataset(values: np.typing.ArrayLike) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(values, dtype=np.float64))
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.linspace(1100.0, 2500.0, p), "nm"),
        signal_unit="transmittance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def convert(values: np.typing.ArrayLike, conversion: str) -> SpectralDataset:
    params = parse_params(ConvertParams, {"conversion": conversion})
    return Convert().apply(make_dataset(values), params)


# Hand calculations (METHODS.md#convert)
CASES: list[tuple[str, list[float], list[float], str]] = [
    ("transmittance_to_absorbance", [0.1, 0.5, 1.0, 2.0], [1.0, LOG2, 0.0, -LOG2], "absorbance"),
    ("absorbance_to_transmittance", [1.0, LOG2, 0.0, -1.0], [0.1, 0.5, 1.0, 10.0], "transmittance"),
    ("reflectance_to_log_inverse", [0.01, 0.5, 1.0, 4.0], [2.0, LOG2, 0.0, -2 * LOG2], "log(1/R)"),
    (
        "reflectance_to_kubelka_munk",
        [0.5, 0.25, 1.0, 0.1],
        [0.25, 1.125, 0.0, 4.05],
        "kubelka_munk",
    ),
]


@pytest.mark.parametrize(("conversion", "given", "expected", "unit"), CASES)
def test_conversion_matches_hand_calculation(
    conversion: str, given: list[float], expected: list[float], unit: str
) -> None:
    out = convert([given], conversion)
    assert_reference(
        method=f"signal conversion {conversion} (second value)",
        dataset="hand calculation 1x4",
        actual=float(out.X[0, 1]),
        expected=expected[1],
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#convert)",
    )
    assert_close(out.X, [expected], rtol=1e-10, atol=1e-12, name=conversion)
    assert out.signal_unit == unit
    assert out.history[-1] == f"Convert(conversion={conversion})"


def test_absorbance_round_trip() -> None:
    t = np.array([[0.02, 0.3, 0.9, 1.0]])
    a = convert(t, "transmittance_to_absorbance").X
    assert_close(convert(a, "absorbance_to_transmittance").X, t, rtol=1e-10, atol=1e-12, name="T")


@pytest.mark.parametrize(
    "conversion",
    ["transmittance_to_absorbance", "reflectance_to_log_inverse", "reflectance_to_kubelka_munk"],
)
def test_zero_or_negative_value_is_a_typed_error_not_inf(conversion: str) -> None:
    with pytest.raises(BlockInputError) as info:
        convert([[0.5, 0.4], [0.5, 0.0], [0.3, 0.2], [-0.1, 0.5]], conversion)
    assert info.value.code == BLOCK_VALUES_NOT_POSITIVE
    assert dict(info.value.params) == {"rows": [1, 3]}


def test_absorbance_to_transmittance_accepts_any_value() -> None:
    out = convert([[-2.0, 0.0, 5.0]], "absorbance_to_transmittance")
    assert_close(out.X, [[100.0, 1.0, 1e-5]], rtol=1e-10, atol=1e-12, name="T")


def shift_scale(values: np.typing.ArrayLike, **params: Any) -> SpectralDataset:
    return ShiftScale().apply(make_dataset(values), parse_params(ShiftScaleParams, params))


def test_shift_scale_matches_hand_calculation() -> None:
    out = shift_scale([[85.0, 40.0], [0.0, 100.0]], scale=0.01, offset=0.5)
    assert_reference(
        method="shift and scale (0.01 * 85 + 0.5)",
        dataset="hand calculation 2x2",
        actual=float(out.X[0, 0]),
        expected=1.35,
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#shift-scale)",
    )
    assert_close(out.X, [[1.35, 0.9], [0.5, 1.5]], rtol=1e-10, atol=1e-12, name="shift/scale")
    assert out.signal_unit == "transmittance"
    assert out.history[-1] == "ShiftScale(offset=0.5, scale=0.01)"


def test_shift_scale_defaults_are_identity() -> None:
    x = [[1.5, -2.0, 3.25]]
    assert_close(shift_scale(x).X, x, rtol=0, atol=0, name="identity")


@pytest.mark.parametrize(("name", "value"), [("scale", 1e308), ("offset", 1.79e308)])
def test_a_shift_scale_beyond_the_number_range_names_the_parameter(name: str, value: float) -> None:
    """B32-B39: it was a ValueError about the data."""
    data = make_dataset([[1e307, 50.0]])
    with pytest.raises(ParamError) as err:
        ShiftScale().apply(data, parse_params(ShiftScaleParams, {name: value}))
    assert (err.value.params["param_id"], err.value.params["reason"]) == (name, "constraint")


@pytest.mark.parametrize(
    ("value", "conversion"),
    [(-400.0, "absorbance_to_transmittance"), (1e-320, "reflectance_to_kubelka_munk")],
)
def test_a_conversion_beyond_the_number_range_names_the_parameter(
    value: float, conversion: str
) -> None:
    """Audit F03: it was a ValueError without a code."""
    with pytest.raises(ParamError) as err:
        convert([[0.5, value]], conversion)
    assert err.value.code == BLOCK_PARAM_INVALID
    assert (err.value.params["param_id"], err.value.params["reason"]) == (
        "conversion",
        "constraint",
    )
