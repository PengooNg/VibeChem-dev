# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/data/test_impute.py
"""Tests for ``data.impute`` (docs/METHODS.md#impute)."""

from __future__ import annotations

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_AXIS_MISMATCH, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.data.impute import Impute, ImputeParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError

NAN = np.nan


def make_dataset(rows: list[list[float]], axis: list[float] | None = None) -> SpectralDataset:
    axis = axis or [10.0, 20.0, 30.0][: len(rows[0])]
    return SpectralDataset(
        np.array(rows, dtype=np.float64),
        Axis(axis, "nm"),
        signal_unit="counts",
        sample_ids=[f"s{i}" for i in range(len(rows))],
        row_index=list(range(len(rows))),
        source_id="ds_test",
    )


MAIN = make_dataset([[1, NAN, 5], [3, 4, NAN], [NAN, 6, 7]])


def fitted_apply(
    data: SpectralDataset, train: SpectralDataset | None = None, **values: object
) -> SpectralDataset:
    params = parse_params(ImputeParams, values)
    state = Impute().fit(train if train is not None else data, params)
    return Impute().apply(data, params, state)


def test_metadata_fitted_with_transform_output() -> None:
    meta = Impute.metadata()
    assert meta.fitted is True
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [
        ("spectra", "Spectra"),
        ("transform", "Transform"),
    ]
    assert [name for name, _ in meta.params] == ["action", "strategy", "fill_value"]
    detail = meta.to_detail_dict()["params"]
    assert isinstance(detail, list)
    fill_entry = detail[2]
    assert isinstance(fill_entry, dict)
    assert fill_entry["visible_if"] == {"param_id": "strategy", "values": ["constant"]}


def test_mean_imputation_uses_column_means() -> None:
    out = fitted_apply(MAIN)
    np.testing.assert_allclose(out.X, [[1, 5, 5], [3, 4, 6], [2, 6, 7]])
    assert out.history[-1] == "Impute(strategy=mean, imputed=3)"


def test_fill_values_come_from_training_rows_only() -> None:
    data = make_dataset([[0, 1], [2, 3], [NAN, 5], [100, 6]], axis=[10.0, 20.0])
    params = ImputeParams()
    state = Impute().fit(data.subset([0, 1]), params)
    assert state.arrays["fill"][0] == 1.0  # train mean of 0 and 2, not the global mean 34
    out = Impute().apply(data, params, state)
    assert out.X[2, 0] == 1.0


def test_median_and_most_frequent_strategies() -> None:
    median_data = make_dataset([[1, NAN], [3, 10], [100, 20]], axis=[10.0, 20.0])
    np.testing.assert_allclose(
        fitted_apply(median_data, strategy="median").X, [[1, 15], [3, 10], [100, 20]]
    )
    mode_data = make_dataset([[1, NAN], [1, 5], [9, 5]], axis=[10.0, 20.0])
    np.testing.assert_allclose(
        fitted_apply(mode_data, strategy="most_frequent").X, [[1, 5], [1, 5], [9, 5]]
    )


def test_constant_strategy_uses_fill_value() -> None:
    out = fitted_apply(MAIN, strategy="constant", fill_value=9.0)
    np.testing.assert_allclose(out.X, [[1, 9, 5], [3, 4, 9], [9, 6, 7]])
    assert out.history[-1] == "Impute(strategy=constant, imputed=3)"


def test_all_nan_column_is_rejected_for_stat_strategies_and_filled_for_constant() -> None:
    data = make_dataset([[1, NAN], [3, NAN]], axis=[10.0, 20.0])
    with pytest.raises(BlockInputError) as info:
        fitted_apply(data, strategy="mean")
    assert info.value.code == BLOCK_MISSING_VALUES
    assert dict(info.value.params) == {"port_id": "spectra"}

    out = fitted_apply(data, strategy="constant", fill_value=-1.0)
    np.testing.assert_allclose(out.X, [[1, -1.0], [3, -1.0]])
    assert out.history[-1] == "Impute(strategy=constant, imputed=2)"


def test_no_missing_values_is_a_noop_with_zero_imputed() -> None:
    data = make_dataset([[1, 2], [3, 4]], axis=[10.0, 20.0])
    out = fitted_apply(data)
    np.testing.assert_array_equal(out.X, data.X)
    assert out.history[-1] == "Impute(strategy=mean, imputed=0)"


def test_remove_rows_keeps_annotations_aligned() -> None:
    data = make_dataset([[1, 2], [NAN, 4], [5, NAN], [7, 8]], axis=[10.0, 20.0])
    out = fitted_apply(data, action="remove_rows")
    assert out.sample_ids == ("s0", "s3")
    assert out.row_index.tolist() == [0, 3]
    np.testing.assert_array_equal(out.X, [[1, 2], [7, 8]])
    assert out.history[-1] == "Impute(action=remove_rows, removed=2)"


def test_remove_columns_updates_the_axis() -> None:
    data = make_dataset([[1, NAN, 3], [4, 5, 6]])
    out = fitted_apply(data, action="remove_columns")
    np.testing.assert_array_equal(out.axis.values, [10.0, 30.0])
    np.testing.assert_array_equal(out.X, [[1, 3], [4, 6]])
    assert out.history[-1] == "Impute(action=remove_columns, removed=1)"


def test_remove_columns_uses_training_mask_only_and_rejects_kept_nans() -> None:
    train = make_dataset([[1, NAN, 3], [4, 5, 6]])
    valid = make_dataset([[7, 8, 9], [10, NAN, 12]])
    params = parse_params(ImputeParams, {"action": "remove_columns"})
    state = Impute().fit(train, params)
    # Column 1 was dropped in training; valid has no NaN in kept columns (0, 2)
    out = Impute().apply(valid, params, state)
    np.testing.assert_array_equal(out.axis.values, [10.0, 30.0])
    np.testing.assert_array_equal(out.X, [[7, 9], [10, 12]])
    assert out.history[-1] == "Impute(action=remove_columns, removed=1)"

    # A new NaN in a kept column (col 0) must not silently leak downstream or change shape
    bad_valid = make_dataset([[NAN, 8, 9], [10, 11, 12]])
    with pytest.raises(BlockInputError) as info:
        Impute().apply(bad_valid, params, state)
    assert info.value.code == BLOCK_MISSING_VALUES

    # Wrong axis is caught on remove_columns too
    other_axis = make_dataset([[1, 2, 3]], axis=[10.0, 20.0, 31.0])
    with pytest.raises(BlockInputError) as axis_info:
        Impute().apply(other_axis, params, state)
    assert axis_info.value.code == BLOCK_INPUT_AXIS_MISMATCH


def test_removing_everything_is_rejected() -> None:
    data = make_dataset([[NAN, 1], [2, NAN]], axis=[10.0, 20.0])
    for action in ("remove_rows", "remove_columns"):
        with pytest.raises(ParamError) as info:
            fitted_apply(data, action=action)
        assert info.value.code == BLOCK_PARAM_INVALID
        assert dict(info.value.params) == {"param_id": "action", "reason": "constraint"}


def test_error_action_detects_missing_values() -> None:
    with pytest.raises(BlockInputError) as info:
        fitted_apply(MAIN, action="error")
    assert info.value.code == BLOCK_MISSING_VALUES
    assert dict(info.value.params) == {"port_id": "spectra"}
    clean = fitted_apply(make_dataset([[1, 2], [3, 4]], axis=[10.0, 20.0]), action="error")
    assert clean.history[-1] == "Impute(action=error, missing=0)"


def test_apply_on_another_axis_is_an_axis_mismatch() -> None:
    params = ImputeParams()
    state = Impute().fit(MAIN, params)
    other = make_dataset([[1, 2, 3]], axis=[10.0, 20.0, 31.0])
    with pytest.raises(BlockInputError) as info:
        Impute().apply(other, params, state)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH
