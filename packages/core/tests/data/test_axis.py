# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/data/test_axis.py
"""Tests for ``vibechem_core.data.axis`` (DATA_MODEL.md §4.2 ``axis`` and ``spatial``)."""

import dataclasses

import numpy as np
import pytest

from vibechem_core.data.axis import AXIS_UNITS, Axis, AxisUnit, Spatial, draws_descending


def test_axis_holds_read_only_float64_copy() -> None:
    source = np.array([1100, 1102, 1104])
    axis = Axis(source, "nm")
    assert axis.values.dtype == np.float64
    assert axis.p == 3
    assert axis.unit == "nm"
    assert not axis.values.flags.writeable
    source[0] = 0
    assert axis.values[0] == 1100.0
    with pytest.raises(ValueError, match="read-only"):
        axis.values[0] = 5.0


def test_axis_accepts_decreasing_values() -> None:
    axis = Axis([4000.0, 3998.0, 3996.0], "cm-1")
    assert axis.values.tolist() == [4000.0, 3998.0, 3996.0]


@pytest.mark.parametrize(
    ("unit", "descending"),
    [
        ("cm-1", True),
        ("ppm", True),
        ("raman_cm-1", False),
        ("nm", False),
        ("um", False),
        ("min", False),
        ("s", False),
        ("mz", False),
        ("2theta", False),
        ("degC", False),
        ("eV", False),
    ],
)
def test_the_unit_gives_the_drawing_direction(unit: AxisUnit, descending: bool) -> None:
    for values in ([1.0, 2.0, 3.0], [3.0, 2.0, 1.0]):
        axis = Axis(values, unit)
        assert axis.unit == unit
        assert draws_descending(axis.unit, axis.values) is descending


def test_an_axis_without_a_unit_keeps_its_order() -> None:
    assert len(AXIS_UNITS) == 12
    assert AXIS_UNITS[0] == "index"
    assert draws_descending("index", np.array([3.0, 2.0])) is True
    assert draws_descending("index", np.array([2.0, 3.0])) is False


def test_axis_is_frozen() -> None:
    axis = Axis([1.0, 2.0], "index")
    with pytest.raises(dataclasses.FrozenInstanceError):
        axis.unit = "nm"  # type: ignore[misc]


@pytest.mark.parametrize(
    "values",
    [[1.0, 1.0, 2.0], [1.0, 3.0, 2.0], [1.0, np.nan], [1.0, np.inf], [], [[1.0, 2.0]]],
    ids=["repeated", "not-monotonic", "nan", "inf", "empty", "2-d"],
)
def test_axis_rejects_invalid_values(values: list[float]) -> None:
    with pytest.raises(ValueError, match="axis"):
        Axis(values, "nm")


def test_axis_rejects_unknown_unit() -> None:
    with pytest.raises(ValueError, match="unit"):
        Axis([1.0, 2.0], "nanometre")  # type: ignore[arg-type]


def test_single_point_axis_is_allowed() -> None:
    assert Axis([1500.0], "nm").p == 1


def test_axis_equality_compares_values() -> None:
    assert Axis([1.0, 2.0], "nm") == Axis(np.array([1.0, 2.0]), "nm")
    assert Axis([1.0, 2.0], "nm") != Axis([1.0, 2.0], "cm-1")
    assert Axis([1.0, 2.0], "nm") != Axis([1.0, 3.0], "nm")


def test_spatial_holds_read_only_int64_pixels() -> None:
    spatial = Spatial(height=2, width=3, pixel=[5, 0, 2], cube_id="cube_1")
    assert spatial.pixel.dtype == np.int64
    assert not spatial.pixel.flags.writeable
    assert spatial == Spatial(height=2, width=3, pixel=np.array([5, 0, 2]), cube_id="cube_1")


@pytest.mark.parametrize(
    ("height", "width", "pixel"),
    [(0, 3, []), (2, 3, [6]), (2, 3, [-1]), (2, 3, [1, 1]), (2, 3, [[1]]), (2, 3, [1.5])],
    ids=["zero-height", "too-large", "negative", "duplicate", "2-d", "not-integer"],
)
def test_spatial_rejects_invalid(height: int, width: int, pixel: list[float]) -> None:
    with pytest.raises(ValueError, match="spatial"):
        Spatial(height=height, width=width, pixel=pixel, cube_id="c")


@pytest.mark.parametrize(
    ("kwargs", "match"),
    [
        ({"height": 2.5}, "height and width must be integers"),
        ({"width": True}, "height and width must be integers"),
        ({"cube_id": ""}, "cube_id must be a non-empty string"),
        ({"pixel": np.array([2**63 + 1], dtype=np.uint64)}, "int64"),
    ],
)
def test_spatial_rejects_bad_scalars(kwargs: dict[str, object], match: str) -> None:
    args: dict[str, object] = {"height": 2, "width": 3, "pixel": [0, 1], "cube_id": "c"}
    args.update(kwargs)
    with pytest.raises((ValueError, TypeError), match=match):
        Spatial(**args)  # type: ignore[arg-type]


def test_axis_rejects_complex_and_non_numeric_values() -> None:
    with pytest.raises(ValueError, match="axis values must be real"):
        Axis(np.array([1.0, 2.0]) + 1j, "nm")
    with pytest.raises(ValueError, match="axis values must be real"):
        Axis(["a", "b"], "nm")
