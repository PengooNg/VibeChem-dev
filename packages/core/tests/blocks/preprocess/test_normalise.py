# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_normalise.py
"""Tests for ``preprocess.normalise`` and ``preprocess.normalise_reference``
(docs/METHODS.md#normalise, #normalise-reference)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_INPUT_REQUIREMENT_MISSING,
    NoParams,
    parse_params,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA, BLOCK_DIVISOR_INVALID
from vibechem_core.blocks.preprocess.normalise import (
    Normalise,
    NormaliseParams,
    NormaliseReference,
)
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(
    values: np.typing.ArrayLike,
    axis: list[float] | None = None,
    metadata: dict[str, Any] | None = None,
) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(values, dtype=np.float64))
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.linspace(1000.0, 1000.0 + 10.0 * (p - 1), p) if axis is None else axis, "cm-1"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        metadata=metadata,
    )


def run(values: np.typing.ArrayLike, **kw: Any) -> SpectralDataset:
    axis = kw.pop("axis", None)
    metadata = kw.pop("metadata", None)
    return Normalise().apply(
        make_dataset(values, axis, metadata), parse_params(NormaliseParams, kw)
    )


def exact(actual: np.typing.ArrayLike, expected: np.typing.ArrayLike, name: str) -> None:
    assert_close(actual, expected, rtol=1e-10, atol=1e-12, name=name)  # T-exact (METHODS §1)


def test_vector_hand_calculation() -> None:
    out = run([[3.0, 4.0, 0.0, 0.0], [1.0, 1.0, 1.0, 1.0]], method="vector")
    expected = [[0.6, 0.8, 0.0, 0.0], [0.5, 0.5, 0.5, 0.5]]  # norms 5 and 2
    assert_reference(
        method="vector normalisation (element [0, 1])",
        dataset="hand calculation 2x4",
        actual=float(out.X[0, 1]),
        expected=0.8,
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#normalise)",
    )
    exact(out.X, expected, "vector")
    assert out.history[-1] == "Normalise(method=vector)"
    assert out.signal_unit == "absorbance"


def test_min_max_hand_calculation() -> None:
    out = run([[2.0, 4.0, 6.0], [-1.0, 0.0, 3.0]], method="min_max")
    assert_reference(
        method="min-max normalisation (element [1, 1])",
        dataset="hand calculation 2x3",
        actual=float(out.X[1, 1]),
        expected=0.25,
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#normalise)",
    )
    exact(out.X, [[0.0, 0.5, 1.0], [0.0, 0.25, 1.0]], "min_max")


@pytest.mark.parametrize("descending", [False, True])
def test_area_uses_the_real_axis(descending: bool) -> None:
    # Non-uniform axis 0, 1, 3, 4. Row 0 [1, 3, 3, 1]: (1+3)/2*1 + (3+3)/2*2 + (3+1)/2*1 = 10.
    # Row 1 [2, 2, 2, 2]: 2 * 4 = 8.
    values = np.array([[1.0, 3.0, 3.0, 1.0], [2.0, 2.0, 2.0, 2.0]])
    axis = [0.0, 1.0, 3.0, 4.0]
    if descending:
        values, axis = values[:, ::-1], axis[::-1]
    out = run(values, method="area", axis=axis)
    expected = np.array([[0.1, 0.3, 0.3, 0.1], [0.25, 0.25, 0.25, 0.25]])
    exact(out.X, expected[:, ::-1] if descending else expected, "area")


def test_area_of_normalised_spectra_is_one() -> None:
    rng = np.random.default_rng(3)
    X = rng.uniform(1.0, 2.0, size=(4, 30))
    axis = np.sort(rng.uniform(0.0, 100.0, size=30))
    out = run(X, method="area", axis=list(axis)).X
    areas = np.sum(0.5 * (out[:, 1:] + out[:, :-1]) * np.diff(axis), axis=1)
    exact(areas, np.ones(4), "area of the output")


def test_attribute_divides_by_a_metadata_column() -> None:
    meta = {"mass": np.array([2.0, 4.0])}
    out = run(
        [[2.0, 4.0, 6.0], [4.0, 8.0, 12.0]], method="attribute", attribute="mass", metadata=meta
    )
    exact(out.X, [[1.0, 2.0, 3.0], [1.0, 2.0, 3.0]], "attribute")
    assert out.history[-1] == "Normalise(method=attribute, attribute=mass)"


@pytest.mark.parametrize("method", ["vector", "min_max", "area"])
def test_scale_invariance(method: str) -> None:
    X = np.random.default_rng(5).uniform(0.5, 3.0, size=(3, 12))
    exact(run(7.5 * X, method=method).X, run(X, method=method).X, f"{method} scale invariance")


def test_zero_spectrum_and_constant_spectrum_are_rejected() -> None:
    with pytest.raises(BlockInputError) as zero:
        run([[1.0, 2.0], [0.0, 0.0]], method="vector")
    assert zero.value.code == BLOCK_CONSTANT_SPECTRA
    assert zero.value.params == {"rows": [1]}
    with pytest.raises(BlockInputError) as flat:
        run([[5.0, 5.0, 5.0], [1.0, 2.0, 3.0]], method="min_max")
    assert flat.value.code == BLOCK_CONSTANT_SPECTRA
    assert flat.value.params == {"rows": [0]}


def test_non_positive_area_is_rejected() -> None:
    with pytest.raises(BlockInputError) as err:
        run([[1.0, 1.0, 1.0], [-1.0, -2.0, -1.0]], method="area")
    assert err.value.code == BLOCK_DIVISOR_INVALID
    assert err.value.params == {"rows": [1]}


def test_single_point_spectrum_has_no_area() -> None:
    with pytest.raises(BlockInputError) as err:
        run([[1.0]], method="area")
    assert err.value.code == BLOCK_DIVISOR_INVALID


@pytest.mark.parametrize("value", [0.0, -3.0, float("nan"), float("inf")])
def test_attribute_must_be_positive_and_finite(value: float) -> None:
    meta = {"mass": np.array([1.0, value])}
    with pytest.raises(BlockInputError) as err:
        run([[1.0, 2.0], [3.0, 4.0]], method="attribute", attribute="mass", metadata=meta)
    assert err.value.code == BLOCK_DIVISOR_INVALID
    assert err.value.params == {"rows": [1]}


@pytest.mark.parametrize(
    "metadata",
    [None, {"other": np.array([1.0, 2.0])}, {"mass": np.array(["a", "b"])}],
    ids=["no metadata", "other column", "text column"],
)
def test_attribute_column_missing_or_not_numeric(metadata: dict[str, Any] | None) -> None:
    with pytest.raises(BlockInputError) as err:
        run([[1.0, 2.0], [3.0, 4.0]], method="attribute", attribute="mass", metadata=metadata)
    assert err.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert err.value.params == {"port_id": "spectra", "requirement": "metadata:mass"}


def test_metadata_and_defaults() -> None:
    meta = Normalise.metadata()
    assert meta.fitted is False
    params = {p["param_id"]: p for p in meta.to_detail_dict()["params"]}  # type: ignore[union-attr]
    assert params["method"]["default"] == "vector"
    assert params["attribute"]["visible_if"] == {"param_id": "method", "values": ["attribute"]}


# --- by reference ---------------------------------------------------------------------


def run_ref(values: Any, reference: Any, ref_axis: list[float] | None = None) -> SpectralDataset:
    return NormaliseReference().apply(
        make_dataset(values), NoParams(), reference=make_dataset(reference, ref_axis)
    )


def test_reference_hand_calculation() -> None:
    out = run_ref([[2.0, 4.0, 6.0], [1.0, 2.0, 3.0]], [[2.0, 2.0, 3.0]])
    assert_reference(
        method="normalisation by reference (element [0, 2])",
        dataset="hand calculation 2x3",
        actual=float(out.X[0, 2]),
        expected=2.0,
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#normalise-reference)",
    )
    exact(out.X, [[1.0, 2.0, 2.0], [0.5, 1.0, 1.0]], "reference")
    assert out.history[-1] == "NormaliseReference(rows=1)"


def test_reference_with_several_rows_is_their_mean() -> None:
    out = run_ref([[2.0, 4.0, 6.0]], [[1.0, 2.0, 3.0], [3.0, 2.0, 3.0]])  # mean [2, 2, 3]
    exact(out.X, [[1.0, 2.0, 2.0]], "reference mean")
    assert out.history[-1] == "NormaliseReference(rows=2)"


def test_reference_zero_or_not_finite_points_are_rejected() -> None:
    with pytest.raises(BlockInputError) as err:
        run_ref([[2.0, 4.0, 6.0]], [[1.0, 0.0, 3.0]])
    assert err.value.code == BLOCK_DIVISOR_INVALID
    assert err.value.params == {"points": [1]}


def test_reference_on_another_axis_is_rejected() -> None:
    with pytest.raises(BlockInputError) as err:
        run_ref([[2.0, 4.0, 6.0]], [[1.0, 2.0, 3.0]], ref_axis=[1.0, 2.0, 3.0])
    assert err.value.code == BLOCK_INPUT_AXIS_MISMATCH
    assert err.value.params["port_id"] == "reference"


def test_reference_port_is_required_and_matches_the_axis() -> None:
    meta = NormaliseReference.metadata()
    assert meta.fitted is False
    reference = next(p for p in meta.inputs if p.port_id == "reference")
    assert reference.required is True
    assert reference.axis_match == "spectra"


def _plain_area(X: np.typing.NDArray[np.float64], axis: np.typing.NDArray[np.float64]) -> Any:
    """The trapezoid rule over every step, as the block wrote it before gaps were left out."""
    steps = np.abs(np.diff(axis))
    return (0.5 * (X[:, 1:] + X[:, :-1]) * steps).sum(axis=1, keepdims=True)


@pytest.mark.parametrize("descending", [False, True])
def test_area_leaves_out_the_gap_of_a_cut(descending: bool) -> None:
    """Audit F02: the trapezoid rule also integrated across the removed region."""
    # Ranges 0-3 and 100-102: row [1, 3, 3, 1 | 2, 4, 2] has area 2 + 3 + 2 and 3 + 3 = 13
    row, axis = [1.0, 3.0, 3.0, 1.0, 2.0, 4.0, 2.0], [0.0, 1.0, 2.0, 3.0, 100.0, 101.0, 102.0]
    if descending:
        row, axis = row[::-1], axis[::-1]
    out = run([row], method="area", axis=axis)
    assert_reference(
        method="area normalisation after a two-range cut",
        dataset="hand calculation 1x7",
        actual=float(out.X[0, 1]) * 13.0,
        expected=row[1],
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (METHODS.md#normalise)",
    )
    exact(out.X, [[v / 13.0 for v in row]], "area without the gap")


def test_area_leaves_out_both_gaps_around_a_lone_point() -> None:
    # Ranges 0-2, the point 100, 200-202: only the unit steps count, 2 * 2 with a flat row
    axis = [0.0, 1.0, 2.0, 100.0, 200.0, 201.0, 202.0]
    exact(run([[1.0] * 7], method="area", axis=axis).X, [[0.25] * 7], "area with a lone point")


@pytest.mark.parametrize(
    "axis",
    [
        np.linspace(400.0, 4000.0, 901),
        1e7 / np.linspace(400.0, 4000.0, 901),  # wavelengths: the steps grow a hundredfold
        1e7 / np.arange(1.0, 40.0),  # the most uneven axis a uniform one can convert to
        1e7 / np.linspace(400.0, 4000.0, 10),
        np.r_[np.arange(400.0, 1000.0, 1.0), np.arange(1000.0, 4000.0, 16.0)],  # two detectors
        np.array([1.0, 50.0]),
        1e7 / np.arange(4.0, 4000.0, 8.0),  # audit R6: the first step was lost
        np.array([1200.0, 1202.0, 1204.0, 1600.0, 2000.0]),  # and most of a filter instrument
    ],
    ids=[
        "uniform",
        "converted",
        "extreme",
        "coarse",
        "two detectors",
        "two points",
        "small first",
        "filters",
    ],
)
def test_area_without_a_gap_is_bit_for_bit_the_trapezoid_rule(axis: Any) -> None:
    X = np.random.default_rng(12).uniform(0.5, 2.0, size=(3, axis.size))
    out = run(X, method="area", axis=list(axis)).X
    np.testing.assert_array_equal(out, X / _plain_area(X, axis))
