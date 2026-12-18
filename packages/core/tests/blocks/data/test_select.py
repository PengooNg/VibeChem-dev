# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/data/test_select.py
"""Tests for ``data.select`` (docs/METHODS.md#select)."""

from __future__ import annotations

import numpy as np
import pytest

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.data.select import Select, SelectParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError


def make_dataset() -> SpectralDataset:
    return SpectralDataset(
        np.arange(16, dtype=np.float64).reshape(4, 4),
        Axis([100.0, 200.0, 300.0, 400.0], "nm"),
        signal_unit="absorbance",
        sample_ids=["a", "b", "c", "d"],
        row_index=[10, 20, 30, 40],
        source_id="ds_test",
        group_ids=["g1", "g1", "g2", "g2"],
        y=np.arange(4, dtype=np.float64).reshape(4, 1),
        y_columns=["y"],
        y_units=["%"],
        metadata={"batch": np.array(["x", "x", "y", "y"])},
    )


def select(**values: object) -> SpectralDataset:
    return Select().apply(make_dataset(), parse_params(SelectParams, values))


def test_metadata_and_default_keeps_everything() -> None:
    meta = Select.metadata()
    assert meta.fitted is False
    assert [name for name, _ in meta.params] == [
        "row_mode",
        "row_sample_ids",
        "column_mode",
        "column_ranges",
        "reason",
    ]
    data = make_dataset()
    out = Select().apply(data, SelectParams())
    assert out.sample_ids == data.sample_ids
    assert out.row_index.tolist() == [10, 20, 30, 40]
    np.testing.assert_array_equal(out.X, data.X)
    assert out.history[-1] == "Select(rows=include 4, cols=all 4, reason='')"


def test_include_rows_by_sample_id_keeps_input_order_and_annotations() -> None:
    out = select(row_sample_ids="d, b")
    assert out.sample_ids == ("b", "d")
    assert out.row_index.tolist() == [20, 40]
    assert out.group_ids == ("g1", "g2")
    assert out.y is not None
    assert out.y[:, 0].tolist() == [1.0, 3.0]
    assert out.metadata is not None
    assert out.metadata["batch"].tolist() == ["x", "y"]
    np.testing.assert_array_equal(out.X, [[4, 5, 6, 7], [12, 13, 14, 15]])


def test_exclude_rows_and_logged_reason() -> None:
    out = select(row_mode="exclude", row_sample_ids="b", reason="failed QC")
    assert out.sample_ids == ("a", "c", "d")
    assert out.row_index.tolist() == [10, 30, 40]
    assert out.history[-1] == "Select(rows=exclude 3, cols=all 4, reason='failed QC')"


def test_include_and_exclude_are_complements_for_every_nonempty_subset() -> None:
    ids = ["a", "b", "c", "d"]
    # An empty list means "no restriction" in both modes (the no-op default).
    assert select(row_sample_ids="").sample_ids == tuple(ids)
    assert select(row_mode="exclude", row_sample_ids="").sample_ids == tuple(ids)
    for mask in range(1, 16):
        chosen = [ids[i] for i in range(4) if mask & (1 << i)]
        listed = ", ".join(chosen)
        included = select(row_sample_ids=listed)
        if len(chosen) == len(ids):
            with pytest.raises(ParamError):  # excluding everything leaves no rows
                select(row_mode="exclude", row_sample_ids=listed)
            continue
        excluded = select(row_mode="exclude", row_sample_ids=listed)
        assert sorted(included.sample_ids + excluded.sample_ids) == ids
        assert not set(included.sample_ids) & set(excluded.sample_ids)


def test_unknown_sample_id_is_a_param_error() -> None:
    with pytest.raises(ParamError) as info:
        select(row_sample_ids="a, zzz")
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "row_sample_ids",
        "reason": "constraint",
        "value": "zzz",
    }


def test_empty_row_result_is_rejected() -> None:
    with pytest.raises(ParamError) as info:
        select(row_mode="exclude", row_sample_ids="a, b, c, d")
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "row_sample_ids", "reason": "constraint"}


def test_include_columns_by_ranges() -> None:
    out = select(column_mode="include", column_ranges=[[200, 300]])
    np.testing.assert_array_equal(out.axis.values, [200.0, 300.0])
    np.testing.assert_array_equal(out.X, [[1, 2], [5, 6], [9, 10], [13, 14]])
    assert out.axis.unit == "nm"


def test_exclude_columns_by_ranges() -> None:
    out = select(column_mode="exclude", column_ranges=[[200, 300]])
    np.testing.assert_array_equal(out.axis.values, [100.0, 400.0])
    np.testing.assert_array_equal(out.X, [[0, 3], [4, 7], [8, 11], [12, 15]])


def test_empty_column_result_is_rejected() -> None:
    with pytest.raises(ParamError) as info:
        select(column_mode="include", column_ranges=[[500, 600]])
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "column_ranges", "reason": "constraint"}


def test_repeated_listed_sample_ids_and_default_all_column_mode() -> None:
    inc = select(row_mode="include", row_sample_ids="a, a, c")
    assert inc.sample_ids == ("a", "c")
    assert inc.row_index.tolist() == [10, 30]

    exc = select(row_mode="exclude", row_sample_ids="a, a")
    assert exc.sample_ids == ("b", "c", "d")
    assert exc.row_index.tolist() == [20, 30, 40]


def test_invalid_mode_is_rejected_by_parse_params() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(SelectParams, {"row_mode": "keep"})
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "row_mode",
        "reason": "not_a_choice",
        "value": "keep",
    }
