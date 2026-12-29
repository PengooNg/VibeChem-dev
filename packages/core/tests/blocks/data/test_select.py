# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/data/test_select.py
"""Tests for ``data.select`` (docs/METHODS.md#select)."""

from __future__ import annotations

import dataclasses

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.data.select import Select, SelectParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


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
    assert meta.version == "1.1.0"  # results cached before the Factor filter are not served
    assert meta.fitted is False
    assert [name for name, _ in meta.params] == [
        "row_mode",
        "row_sample_ids",
        "filter_column",
        "filter_values",
        "drop_missing_y",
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


# ---- Factor / Replicate filter ---------------------------------------------------------


def factors() -> SpectralDataset:
    """Six rows: Cultivar A A A B B B, Farm North South (blank) North South South."""
    return SpectralDataset(
        np.arange(18, dtype=np.float64).reshape(6, 3),
        Axis([100.0, 200.0, 300.0], "nm"),
        signal_unit="absorbance",
        sample_ids=["s0", "s1", "s2", "s3", "s4", "s5"],
        row_index=[10, 11, 12, 13, 14, 15],
        source_id="ds_test",
        group_ids=["r1", "r1", "r2", "r2", "r3", "r3"],
        classes=["low", "high", "low", "high", "low", "high"],
        class_column="grade",
        metadata={
            "Cultivar": np.array(["A", "A", "A", "B", "B", "B"]),
            "Farm": np.array(["North", "South", " ", "North", "South", "South"]),
            "dose": np.array([1.0, 2.5, np.nan, 1.0, 2.5, 3.0]),
            "Dose, mg/L": np.array(["1", "2", "1", "2", "1", "2"]),
        },
    )


def kept(**values: object) -> list[int]:
    out = Select().apply(factors(), parse_params(SelectParams, values))
    return [int(i) - 10 for i in out.row_index]


@pytest.mark.parametrize(
    ("column", "values", "matching"),
    [
        ("Cultivar", "A", [0, 1, 2]),
        ("Farm", " South ,North", [0, 1, 3, 4, 5]),
        ("dose", "1, 2.5", [0, 1, 3, 4]),  # numbers as they are shown: 1.0 is "1"
        ("Dose, mg/L", "2", [1, 3, 5]),  # one column whose name holds a comma
        ("Replicate", "r1, r3", [0, 1, 4, 5]),
        ("group", "r2", [2, 3]),
        ("group_id", "r2", [2, 3]),
        ("__replicate__", "r2", [2, 3]),
        ("class", "high", [1, 3, 5]),
        ("grade", "high", [1, 3, 5]),  # the class under its own column name
        ("Cultivar, Farm", "A \u00d7 North, B \u00d7 South", [0, 4, 5]),
        ("Cultivar, Farm", "A x North,B X South", [0, 4, 5]),
        ("Farm, Replicate", "South x r3", [4, 5]),
    ],
)
def test_factor_filter_include_and_exclude(column: str, values: str, matching: list[int]) -> None:
    given = {"filter_column": column, "filter_values": values}
    assert kept(**given) == matching
    # a row with an empty cell matches nothing, so exclude keeps it
    assert kept(row_mode="exclude", **given) == [i for i in range(6) if i not in matching]


def test_factor_filter_is_off_until_column_and_values_are_set() -> None:
    assert kept(filter_column="Cultivar") == list(range(6))
    assert kept(filter_values="A") == list(range(6))


def test_metadata_column_wins_over_the_replicate_and_class_names() -> None:
    data = make_dataset()
    named = dataclasses.replace(data, metadata={"group": np.array(["p", "q", "p", "q"])})
    params = parse_params(SelectParams, {"filter_column": "group", "filter_values": "q"})
    assert Select().apply(named, params).sample_ids == ("b", "d")


def test_factor_filter_composes_with_sample_ids_and_columns() -> None:
    given: dict[str, object] = {
        "row_sample_ids": "s5, s0, s1",
        "filter_column": "Cultivar",
        "filter_values": "A",
    }
    assert kept(**given) == [0, 1]
    assert kept(row_mode="exclude", **given) == [3, 4]
    params = parse_params(
        SelectParams, {**given, "column_mode": "include", "column_ranges": [[150, 300]]}
    )
    out = Select().apply(factors(), params)
    np.testing.assert_array_equal(out.X, [[1, 2], [4, 5]])
    assert out.metadata is not None
    assert out.metadata["Farm"].tolist() == ["North", "South"]
    assert out.history[-1] == (
        "Select(rows=include 2, filter=Cultivar: A, cols=include 2, reason='')"
    )


@pytest.mark.parametrize(
    ("values", "params"),
    [
        ({"filter_column": "nope", "filter_values": "A"},
         {"param_id": "filter_column", "value": "nope"}),
        ({"filter_column": "Cultivar, nope", "filter_values": "A"},
         {"param_id": "filter_column", "value": "nope"}),
        ({"filter_column": ",", "filter_values": "A"}, {"param_id": "filter_column"}),
        ({"filter_column": "Cultivar", "filter_values": "A, C"},
         {"param_id": "filter_values", "value": "C"}),
        ({"filter_column": "Cultivar", "filter_values": "A, B", "row_mode": "exclude"},
         {"param_id": "filter_values"}),
        ({"filter_column": "Cultivar", "filter_values": "A", "row_sample_ids": "s4"},
         {"param_id": "filter_values"}),  # each keeps rows, both together none
    ],
)  # fmt: skip
def test_factor_filter_errors(values: dict[str, object], params: dict[str, str]) -> None:
    with pytest.raises(ParamError) as info:
        kept(**values)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"reason": "constraint", **params}


@pytest.mark.parametrize("name", ["Replicate", "class"])
def test_factor_filter_needs_the_replicate_or_class_it_names(name: str) -> None:
    data = dataclasses.replace(make_dataset(), group_ids=None)
    params = parse_params(SelectParams, {"filter_column": name, "filter_values": "g1"})
    with pytest.raises(ParamError) as info:
        Select().apply(data, params)
    assert info.value.params["param_id"] == "filter_column"


# ---- rows without Y (audit F23) --------------------------------------------------------


def with_y(y: object) -> SpectralDataset:
    values = np.asarray(y, dtype=np.float64)
    names = [f"y{j}" for j in range(values.shape[1])]
    return dataclasses.replace(factors(), y=values, y_columns=names, y_units=["%"] * len(names))


NAN = float("nan")
TWO_Y = [[1, 2], [NAN, 2], [3, NAN], [4, 2], [NAN, NAN], [6, 2]]


def test_rows_with_any_missing_y_are_dropped_and_the_rest_stays_aligned() -> None:
    data = with_y(TWO_Y)
    params = parse_params(SelectParams, {"drop_missing_y": True})
    out = Select().apply(data, params)
    rows = [0, 3, 5]
    assert out.sample_ids == ("s0", "s3", "s5")
    assert out.row_index.tolist() == [10, 13, 15]
    assert out.group_ids == ("r1", "r2", "r3")
    assert out.classes == ("low", "high", "high")
    assert out.y is not None
    assert out.y.tolist() == [[1, 2], [4, 2], [6, 2]]
    assert out.metadata is not None
    assert out.metadata["Farm"].tolist() == ["North", "North", "South"]
    np.testing.assert_array_equal(out.X, data.X[rows])
    assert out.history[-1] == "Select(rows=include 3, missing_y=3, cols=all 3, reason='')"


def test_missing_y_is_kept_by_default_and_a_complete_y_loses_nothing() -> None:
    kept_all = Select().apply(with_y(TWO_Y), SelectParams())
    assert kept_all.n_samples == 6
    assert kept_all.history[-1] == "Select(rows=include 6, cols=all 3, reason='')"
    complete = with_y([[1], [2], [3], [4], [5], [6]])
    out = Select().apply(complete, parse_params(SelectParams, {"drop_missing_y": True}))
    assert out.n_samples == 6


@pytest.mark.parametrize("row_mode", ["include", "exclude"])
def test_missing_y_is_dropped_whatever_the_row_mode(row_mode: str) -> None:
    values = {"row_mode": row_mode, "row_sample_ids": "s0, s1, s2", "drop_missing_y": True}
    out = Select().apply(with_y(TWO_Y), parse_params(SelectParams, values))
    assert out.sample_ids == (("s0",) if row_mode == "include" else ("s3", "s5"))


def test_no_row_left_with_y_and_no_y_at_all_are_coded_errors() -> None:
    params = parse_params(SelectParams, {"drop_missing_y": True})
    with pytest.raises(ParamError) as nothing_left:
        Select().apply(with_y([[NAN]] * 6), params)
    assert nothing_left.value.code == BLOCK_PARAM_INVALID
    assert dict(nothing_left.value.params) == {
        "param_id": "drop_missing_y",
        "reason": "constraint",
    }
    with pytest.raises(BlockInputError) as no_y:
        Select().apply(factors(), params)
    assert no_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert dict(no_y.value.params) == {"port_id": "spectra", "requirement": "y"}
