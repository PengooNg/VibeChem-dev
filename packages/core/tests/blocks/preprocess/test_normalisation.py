# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_normalisation.py
"""Tests for ``preprocess.normalisation`` and ``preprocess.normalisation_reference``
(docs/METHODS.md#normalisation)."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    NoParams,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA, BLOCK_VALUES_NOT_POSITIVE
from vibechem_core.blocks.preprocess.normalisation import (
    Normalisation,
    NormalisationParams,
    NormalisationReference,
)
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close


def make_dataset(
    X: np.typing.ArrayLike,
    *,
    axis: np.typing.ArrayLike | None = None,
    metadata: dict[str, list[Any]] | None = None,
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
        metadata=metadata,
    )


def normalise(
    X: np.typing.ArrayLike,
    method: str,
    *,
    axis: np.typing.ArrayLike | None = None,
    metadata: dict[str, list[Any]] | None = None,
    **params: Any,
) -> SpectralDataset:
    p = parse_params(NormalisationParams, {"method": method, **params})
    return Normalisation().apply(make_dataset(X, axis=axis, metadata=metadata), p)


def test_metadata() -> None:
    meta = Normalisation.metadata()
    assert meta.block_id == "preprocess.normalisation"
    assert meta.fitted is False
    detail = meta.to_detail_dict()
    params = cast(list[dict[str, Any]], detail["params"])
    assert len(params) == 2  # method, attribute_column
    assert params[0]["param_id"] == "method"
    assert set(params[0]["choices"]) == {"vector", "area", "minmax", "attribute", "reference"}


# ---- Vector norm ----


def test_vector_norm_hand_calculation() -> None:
    # Row 0: [3, 4] -> norm 5 -> [0.6, 0.8]
    # Row 1: [5, 12] -> norm 13 -> [5/13, 12/13]
    X = [[3.0, 4.0], [5.0, 12.0]]
    out = normalise(X, "vector")
    expected = [[0.6, 0.8], [5.0 / 13.0, 12.0 / 13.0]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="vector")
    assert out.history[-1] == "Normalisation(method=vector)"


def test_vector_zero_norm_is_rejected() -> None:
    with pytest.raises(BlockInputError) as info:
        normalise([[1.0, 2.0], [0.0, 0.0], [3.0, 4.0]], "vector")
    assert info.value.code == BLOCK_CONSTANT_SPECTRA
    assert info.value.params["rows"] == [1]


# ---- Area normalisation (trapezoidal) ----


def test_area_norm_hand_calculation() -> None:
    # Axis: [0, 1, 2], X = [[1, 1, 1]] -> area = trapz = 2.0 -> [0.5, 0.5, 0.5]
    axis = np.array([0.0, 1.0, 2.0])
    X = [[1.0, 1.0, 1.0], [2.0, 2.0, 2.0]]
    out = normalise(X, "area", axis=axis)
    expected = [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="area")


def test_area_zero_area_is_rejected() -> None:
    axis = np.array([0.0, 1.0, 2.0])
    with pytest.raises(BlockInputError) as info:
        normalise([[1.0, 2.0, 3.0], [0.0, 0.0, 0.0]], "area", axis=axis)
    assert info.value.code == BLOCK_CONSTANT_SPECTRA


def test_area_works_with_descending_axis() -> None:
    # Axis descending: [2, 1, 0], X = [[1, 2, 3]] -> area 4 (trapezoid on the
    # ascending flip [3, 2, 1] over [0, 1, 2]); columns keep original order.
    axis = np.array([2.0, 1.0, 0.0])
    X = [[1.0, 2.0, 3.0]]
    out = normalise(X, "area", axis=axis)
    expected = [[0.25, 0.5, 0.75]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="area_descending")


# ---- MinMax normalisation ----


def test_minmax_hand_calculation() -> None:
    # Row 0: [1, 3, 5] -> min=1, max=5 -> [0, 0.5, 1]
    # Row 1: [10, 20, 30] -> [0, 0.5, 1]
    X = [[1.0, 3.0, 5.0], [10.0, 20.0, 30.0]]
    out = normalise(X, "minmax")
    expected = [[0.0, 0.5, 1.0], [0.0, 0.5, 1.0]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="minmax")
    assert out.history[-1] == "Normalisation(method=minmax)"


def test_minmax_constant_spectrum_is_rejected() -> None:
    with pytest.raises(BlockInputError) as info:
        normalise([[1.0, 2.0, 3.0], [5.0, 5.0, 5.0]], "minmax")
    assert info.value.code == BLOCK_CONSTANT_SPECTRA
    assert info.value.params["rows"] == [1]


def test_minmax_output_in_zero_one() -> None:
    rng = np.random.default_rng(42)
    X = rng.uniform(-10, 10, (20, 50))
    out = normalise(X, "minmax")
    assert_close(out.X.min(), 0.0, rtol=0, atol=1e-10)
    assert_close(out.X.max(), 1.0, rtol=0, atol=1e-10)


# ---- Attribute normalisation ----


def test_attribute_norm_hand_calculation() -> None:
    X = [[2.0, 4.0, 6.0], [3.0, 6.0, 9.0]]
    metadata = {"concentration": [2.0, 3.0]}
    out = normalise(X, "attribute", attribute_column="concentration", metadata=metadata)
    expected = [[1.0, 2.0, 3.0], [1.0, 2.0, 3.0]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="attribute")


def test_attribute_missing_metadata_is_error() -> None:
    with pytest.raises(BlockInputError) as info:
        normalise([[1.0, 2.0]], "attribute", attribute_column="conc")
    assert info.value.code == "BLOCK_INPUT_REQUIREMENT_MISSING"
    assert info.value.params["requirement"] == "metadata"


def test_attribute_missing_column_is_error() -> None:
    with pytest.raises(BlockInputError) as info:
        normalise([[1.0, 2.0]], "attribute", attribute_column="conc", metadata={"other": [1.0]})
    assert info.value.code == "BLOCK_PARAM_INVALID"


def test_attribute_zero_or_negative_is_error() -> None:
    with pytest.raises(BlockInputError) as info:
        normalise(
            [[1.0, 2.0], [3.0, 4.0]], "attribute", attribute_column="c", metadata={"c": [1.0, 0.0]}
        )
    assert info.value.code == BLOCK_VALUES_NOT_POSITIVE
    assert info.value.params["rows"] == [1]


# ---- Reference normalisation (fitted) ----


def test_reference_norm_uses_training_mean() -> None:
    # Training: mean = [2, 2], spectra to normalise: [4, 4] -> [2, 2]
    train = np.array([[1.0, 3.0], [3.0, 1.0]])
    spec = np.array([[4.0, 4.0]])
    ds_train = make_dataset(train)
    ds_spec = make_dataset(spec)
    ref_state = NormalisationReference().fit(ds_train, NoParams())
    out = NormalisationReference().apply(ds_spec, NoParams(), ref_state)
    expected = [[2.0, 2.0]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="ref_mean")


def test_reference_norm_user_reference() -> None:
    train = np.array([[10.0, 10.0], [10.0, 10.0]])  # mean [10, 10]
    spec = np.array([[4.0, 4.0]])
    ref = np.array([[2.0, 2.0]])  # user reference [2, 2] -> [2, 2]
    ds_train = make_dataset(train)
    ds_spec = make_dataset(spec)
    ds_ref = make_dataset(ref)
    ref_state = NormalisationReference().fit(ds_train, NoParams(), reference=ds_ref)
    out = NormalisationReference().apply(ds_spec, NoParams(), ref_state)
    expected = [[2.0, 2.0]]
    assert_close(out.X, expected, rtol=1e-10, atol=1e-12, name="ref_user")


def test_reference_zero_reference_is_rejected() -> None:
    # Reference with zero mean values should be rejected (mean = [0, 1])
    with pytest.raises(BlockInputError) as info:
        NormalisationReference().fit(make_dataset([[0.0, 1.0], [0.0, 1.0]]), NoParams())
    assert info.value.code == "BLOCK_VALUES_NOT_POSITIVE"
    assert info.value.params["reference"] == "mean"

    # User reference with zero
    with pytest.raises(BlockInputError) as info:
        NormalisationReference().fit(
            make_dataset([[1.0, 2.0], [3.0, 4.0]]), NoParams(), reference=make_dataset([[1.0, 0.0]])
        )
    assert info.value.code == "BLOCK_VALUES_NOT_POSITIVE"
    assert info.value.params["reference"] == "input"


def test_reference_apply_uses_fitted_reference_only() -> None:
    # Fitted on train with mean [2, 2], apply to spec [4, 4] -> [2, 2]
    # NOT the spec's own mean [4, 4] which would give [1, 1]
    train = np.array([[1.0, 3.0], [3.0, 1.0]])
    spec = np.array([[4.0, 4.0]])
    ds_train = make_dataset(train)
    ds_spec = make_dataset(spec)
    state = NormalisationReference().fit(ds_train, NoParams())
    out = NormalisationReference().apply(ds_spec, NoParams(), state)
    assert_close(out.X, [[2.0, 2.0]], rtol=1e-10, atol=1e-12, name="ref_fitted")


def test_reference_state_save_load_round_trip(tmp_path: Path) -> None:
    train = np.array([[1.0, 3.0], [3.0, 1.0]])
    ds = make_dataset(train)
    state = NormalisationReference().fit(ds, NoParams())
    save_state(state, tmp_path / "norm_ref")
    loaded = load_state(tmp_path / "norm_ref")
    out = NormalisationReference().apply(make_dataset([[4.0, 4.0]]), NoParams(), loaded)
    assert_close(out.X, [[2.0, 2.0]], rtol=1e-10, atol=1e-12, name="ref_load")


def test_reference_axis_mismatch_is_rejected() -> None:
    train = make_dataset([[1.0, 2.0]], axis=[1000.0, 2000.0])
    spec = make_dataset([[1.0, 2.0]], axis=[1000.0, 1500.0])  # different axis
    state = NormalisationReference().fit(train, NoParams())
    with pytest.raises(BlockInputError) as info:
        NormalisationReference().apply(spec, NoParams(), state)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH


# ---- Invalid method ----


def test_invalid_method_is_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(NormalisationParams, {"method": "unknown"})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "not_a_choice"
