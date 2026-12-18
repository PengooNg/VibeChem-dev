# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/data/test_average.py
"""Tests for ``data.average`` (docs/METHODS.md#average)."""

from __future__ import annotations

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.data.average import Average, AverageParams
from vibechem_core.blocks.validate.folds import GroupKFold, ShuffledFoldParams
from vibechem_core.data import Axis, Spatial, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


def make_dataset() -> SpectralDataset:
    return SpectralDataset(
        np.array(
            [[0, 3, 6], [3, 6, 9], [10, 10, 10], [20, 20, 20], [100, 9, 12]], dtype=np.float64
        ),
        Axis([100.0, 200.0, 300.0], "nm"),
        signal_unit="absorbance",
        sample_ids=["s1", "s2", "s3", "s4", "s5"],
        row_index=[10, 11, 12, 13, 14],
        source_id="ds_test",
        group_ids=["g1", "g1", "g2", "g2", "g1"],
        y=np.array([[10.0], [20.0], [30.0], [40.0], [100.0]]),
        y_columns=["y"],
        y_units=["%"],
        classes=["A", "A", "B", "B", "A"],
        class_column="cls",
        metadata={
            "temp": np.array([1.0, 2.0, 3.0, 4.0, 100.0]),
            "batch": np.array(["x", "y", "x", "x", "z"]),
            "flag": np.array([True, False, True, True, False]),
        },
    )


def plain_dataset(**overrides: object) -> SpectralDataset:
    fields: dict[str, object] = {
        "X": np.zeros((2, 2)),
        "axis": Axis([1.0, 2.0], "index"),
        "signal_unit": "counts",
        "sample_ids": ["a", "b"],
        "row_index": [0, 1],
        "source_id": "ds_test",
    }
    fields.update(overrides)
    return SpectralDataset(**fields)  # type: ignore[arg-type]


def test_metadata_exposes_multi_option_params() -> None:
    meta = Average.metadata()
    assert meta.fitted is False
    assert [(p.port_id, p.requires) for p in meta.inputs] == [("spectra", ())]
    assert [name for name, _ in meta.params] == [
        "method",
        "group_by",
        "group_column",
        "class_conflict",
    ]


def test_mean_aggregates_by_group_in_first_appearance_order() -> None:
    out = Average().apply(make_dataset(), AverageParams())
    assert out.sample_ids == ("g1", "g2")
    assert out.group_ids == ("g1", "g2")
    assert out.row_index.tolist() == [10, 12]  # first member of each group
    np.testing.assert_allclose(out.X, [[103 / 3, 6, 9], [15, 15, 15]])
    assert out.y is not None
    np.testing.assert_allclose(out.y[:, 0], [130 / 3, 35])
    assert out.classes == ("A", "B")
    assert out.class_column == "cls"
    assert out.metadata is not None
    np.testing.assert_allclose(out.metadata["temp"], [103 / 3, 3.5])
    assert out.metadata["batch"].tolist() == ["x", "x"]  # first member's value
    assert out.metadata["flag"].tolist() == [True, True]
    assert (
        out.history[-1] == "Average(method=mean, group_by=group_ids, class_conflict=drop, groups=2)"
    )


def test_median_aggregates_by_group() -> None:
    out = Average().apply(make_dataset(), parse_params(AverageParams, {"method": "median"}))
    np.testing.assert_allclose(out.X, [[3, 6, 9], [15, 15, 15]])
    assert out.y is not None
    np.testing.assert_allclose(out.y[:, 0], [20, 35])
    assert out.metadata is not None
    np.testing.assert_allclose(out.metadata["temp"], [2, 3.5])


def test_mixed_classes_inside_a_group_are_dropped() -> None:
    data = make_dataset()
    mixed = SpectralDataset(
        data.X,
        data.axis,
        signal_unit=data.signal_unit,
        sample_ids=data.sample_ids,
        row_index=data.row_index,
        source_id=data.source_id,
        group_ids=data.group_ids,
        classes=["A", "B", "B", "B", "A"],
        class_column="cls",
    )
    out = Average().apply(mixed, AverageParams())
    assert out.classes is None
    assert out.class_column is None
    assert (
        out.history[-1]
        == "Average(method=mean, group_by=group_ids, class_conflict=drop, groups=2; classes=dropped)"
    )


def test_class_conflict_policies_majority_first_and_error() -> None:
    data = make_dataset()
    # g1 has classes [A, B, A] (majority A, first A); g2 has [B, C] (tie -> first B)
    mixed = SpectralDataset(
        data.X,
        data.axis,
        signal_unit=data.signal_unit,
        sample_ids=data.sample_ids,
        row_index=data.row_index,
        source_id=data.source_id,
        group_ids=data.group_ids,
        classes=["A", "B", "B", "C", "A"],
        class_column="cls",
    )
    maj = Average().apply(mixed, parse_params(AverageParams, {"class_conflict": "majority"}))
    assert maj.classes == ("A", "B")
    assert maj.class_column == "cls"

    first = Average().apply(mixed, parse_params(AverageParams, {"class_conflict": "first"}))
    assert first.classes == ("A", "B")

    with pytest.raises(ParamError) as err:
        Average().apply(mixed, parse_params(AverageParams, {"class_conflict": "error"}))
    assert err.value.code == BLOCK_PARAM_INVALID
    assert dict(err.value.params) == {"param_id": "class_conflict", "reason": "constraint"}


def test_group_by_classes_metadata_sample_id_and_all() -> None:
    data = make_dataset()

    by_cls = Average().apply(data, parse_params(AverageParams, {"group_by": "classes"}))
    assert by_cls.sample_ids == ("A", "B")
    assert by_cls.classes == ("A", "B")
    np.testing.assert_allclose(by_cls.X, [[103 / 3, 6, 9], [15, 15, 15]])

    by_meta = Average().apply(
        data, parse_params(AverageParams, {"group_by": "metadata", "group_column": "batch"})
    )
    assert by_meta.sample_ids == ("x", "y", "z")
    assert by_meta.n_samples == 3

    by_all = Average().apply(data, parse_params(AverageParams, {"group_by": "all"}))
    assert by_all.sample_ids == ("all",)
    assert by_all.n_samples == 1
    np.testing.assert_allclose(by_all.X[0], data.X.mean(axis=0))

    by_sid = Average().apply(data, parse_params(AverageParams, {"group_by": "sample_id"}))
    assert by_sid.sample_ids == data.sample_ids
    assert by_sid.group_ids == data.sample_ids
    np.testing.assert_allclose(by_sid.X, data.X)


def test_group_by_error_cases() -> None:
    with pytest.raises(BlockInputError) as info:
        Average().apply(plain_dataset(), parse_params(AverageParams, {"group_by": "classes"}))
    assert info.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert dict(info.value.params) == {"port_id": "spectra", "requirement": "classes"}

    for bad_col in ("", "missing"):
        with pytest.raises(ParamError) as err:
            Average().apply(
                make_dataset(),
                parse_params(AverageParams, {"group_by": "metadata", "group_column": bad_col}),
            )
        assert err.value.code == BLOCK_PARAM_INVALID
        assert dict(err.value.params) == {"param_id": "group_column", "reason": "constraint"}

    nan_meta = plain_dataset(metadata={"k": np.array([1.0, np.nan])})
    with pytest.raises(ParamError) as nan_err:
        Average().apply(
            nan_meta, parse_params(AverageParams, {"group_by": "metadata", "group_column": "k"})
        )
    assert nan_err.value.code == BLOCK_PARAM_INVALID

    blank_meta = plain_dataset(metadata={"k": np.array(["a", " "])})
    with pytest.raises(ParamError) as blank_err:
        Average().apply(
            blank_meta, parse_params(AverageParams, {"group_by": "metadata", "group_column": "k"})
        )
    assert blank_err.value.code == BLOCK_PARAM_INVALID


def test_missing_and_empty_groups_are_requirement_errors() -> None:
    for data in (
        plain_dataset(),
        plain_dataset(group_ids=["g1", ""]),
    ):
        with pytest.raises(BlockInputError) as info:
            Average().apply(data, AverageParams())
        assert info.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
        assert dict(info.value.params) == {"port_id": "spectra", "requirement": "groups"}


def test_nan_values_are_ignored_and_all_nan_stays_nan() -> None:
    data = SpectralDataset(
        np.array([[1.0, np.nan], [3.0, 4.0], [np.nan, np.nan]]),
        Axis([1.0, 2.0], "index"),
        signal_unit="counts",
        sample_ids=["a", "b", "c"],
        row_index=[0, 1, 2],
        source_id="ds_test",
        group_ids=["g", "g", "h"],
    )
    out = Average().apply(data, AverageParams())
    np.testing.assert_allclose(out.X, [[2, 4], [np.nan, np.nan]], equal_nan=True)


def test_spatial_layout_is_dropped() -> None:
    data = SpectralDataset(
        np.zeros((5, 3)),
        Axis([1.0, 2.0, 3.0], "index"),
        signal_unit="counts",
        sample_ids=["s1", "s2", "s3", "s4", "s5"],
        row_index=[0, 1, 2, 3, 4],
        source_id="ds_test",
        group_ids=["g1", "g1", "g2", "g2", "g1"],
        spatial=Spatial(2, 3, [0, 1, 2, 3, 4], "cube1"),
    )
    out = Average().apply(data, AverageParams())
    assert out.spatial is None
    assert out.n_samples == 2


def test_average_then_group_kfold_cannot_split_a_group() -> None:
    rows = 12
    data = SpectralDataset(
        np.arange(rows * 2, dtype=np.float64).reshape(rows, 2),
        Axis([1.0, 2.0], "index"),
        signal_unit="counts",
        sample_ids=[f"s{i}" for i in range(rows)],
        row_index=list(range(rows)),
        source_id="ds_test",
        group_ids=[f"g{i // 2}" for i in range(rows)],
    )
    averaged = Average().apply(data, AverageParams())
    folds = GroupKFold().apply(averaged, ShuffledFoldParams(k=3, shuffle=False))
    assert folds.groups_respected is True
    group_of = dict(zip(averaged.row_index.tolist(), averaged.group_ids or (), strict=True))
    for fold in folds.folds:
        assert not {group_of[r] for r in fold.train} & {group_of[r] for r in fold.validation}
