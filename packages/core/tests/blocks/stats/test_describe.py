# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/stats/test_describe.py
"""Tests for ``stats.describe`` (docs/METHODS.md#stats-describe)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.blocks.stats.describe import Describe, DescribeParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

# Student (1908) / R datasets::sleep: extra hours of sleep by drug group.
SLEEP_1 = [0.7, -1.6, -0.2, -1.2, -0.1, 3.4, 3.7, 0.8, 0.0, 2.0]
SLEEP_2 = [1.9, 0.8, 1.1, 0.1, -0.1, 4.4, 5.5, 1.6, 4.6, 3.4]


def make_dataset(
    X: Any | None = None,
    *,
    y: Any | None = None,
    y_columns: tuple[str, ...] = ("y",),
    y_units: tuple[str, ...] = ("u",),
    classes: list[str] | None = None,
    group_ids: list[str] | None = None,
    metadata: dict[str, Any] | None = None,
    axis: Any | None = None,
) -> SpectralDataset:
    if X is None:
        if y is not None:
            n = len(y)
        elif classes is not None:
            n = len(classes)
        elif group_ids is not None:
            n = len(group_ids)
        elif metadata:
            n = len(next(iter(metadata.values())))
        else:
            n = 0
        arr = np.zeros((n, 1), dtype=np.float64)
    else:
        arr = np.asarray(X, dtype=np.float64)
        if arr.ndim == 1:
            arr = arr[:, None]
    n, p = int(arr.shape[0]), int(arr.shape[1])
    if y is None:
        y_arr = None
        cols: tuple[str, ...] = ()
        units: tuple[str, ...] = ()
    else:
        y_arr = np.asarray(y, dtype=np.float64)
        if y_arr.ndim == 1:
            y_arr = y_arr[:, None]
        k = int(y_arr.shape[1])
        cols = y_columns if len(y_columns) == k else tuple(f"y{i}" for i in range(k))
        units = y_units if len(y_units) == k else tuple("" for _ in range(k))
    ax = np.arange(1000.0, 1000.0 + p) if axis is None else np.asarray(axis, dtype=np.float64)
    return SpectralDataset(
        arr,
        Axis(ax, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y_arr,
        y_columns=cols,
        y_units=units,
        classes=classes,
        class_column="cls" if classes is not None else None,
        group_ids=group_ids,
        metadata=metadata,
    )


def params(**values: Any) -> DescribeParams:
    return parse_params(DescribeParams, values)


def test_describe_student_sleep_reference_values() -> None:
    # R datasets::sleep (Student 1908), group 1 summary:
    # n=10, mean=0.75, sd=1.7890097, se=0.5657345, 95% t CI [-0.5297804, 2.0297804],
    # median=0.35, Q1=-0.175, Q3=1.7, IQR=1.875, min=-1.6, max=3.7,
    # biased Fisher-Pearson skewness=0.48987533, excess kurtosis=-0.90171770.
    y = np.array(SLEEP_1 + SLEEP_2)
    ds = make_dataset(
        y=y,
        y_columns=("extra",),
        y_units=("hours",),
        classes=["1"] * 10 + ["2"] * 10,
    )
    table = Describe().apply(ds, params(group_by="classes"))
    assert list(table) == [
        "group",
        "n",
        "mean",
        "std",
        "se",
        "ci_low",
        "ci_high",
        "median",
        "q25",
        "q75",
        "iqr",
        "min",
        "max",
        "skewness",
        "kurtosis",
    ]
    assert table["group"].tolist() == ["1", "2"]
    assert table["n"].tolist() == [10, 10]
    assert_close(table["mean"], [0.75, 2.33], rtol=1e-12, atol=1e-12)
    assert_close(
        table["std"],
        [1.7890096577591623, 2.002248735796829],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        table["se"],
        [0.5657345274557276, 0.6331666447310692],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        table["ci_low"],
        [-0.5297804135262318, 0.8976775393767051],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        table["ci_high"],
        [2.0297804135262316, 3.7623224606232943],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(table["median"], [0.35, 1.75], rtol=1e-12, atol=1e-12)
    assert_close(table["q25"], [-0.175, 0.875], rtol=1e-12, atol=1e-12)
    assert_close(table["q75"], [1.7, 4.15], rtol=1e-12, atol=1e-12)
    assert_close(table["iqr"], [1.875, 3.275], rtol=1e-12, atol=1e-12)
    assert_close(table["min"], [-1.6, -0.1], rtol=1e-12, atol=1e-12)
    assert_close(table["max"], [3.7, 5.5], rtol=1e-12, atol=1e-12)
    assert_close(
        table["skewness"],
        [0.48987532503933057, 0.3253397700874914],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        table["kurtosis"],
        [-0.9017177044248927, -1.3493470839046688],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_reference(
        method="Descriptive mean (Student sleep data, drug 1)",
        dataset="R datasets::sleep (Student 1908), group 1",
        actual=float(table["mean"][0]),
        expected=0.75,
        rtol=1e-12,
        atol=1e-12,
        source="Student (1908) sleep data; R datasets::sleep group 1 mean = 0.75",
    )
    assert_reference(
        method="Descriptive 95% t confidence interval lower bound",
        dataset="R datasets::sleep (Student 1908), group 1",
        actual=float(table["ci_low"][0]),
        expected=-0.5297804135262318,
        rtol=1e-10,
        atol=1e-12,
        source="t(0.975, 9)=2.262157; 0.75 - 2.262157*1.7890097/sqrt(10) hand calculation",
    )
    assert_reference(
        method="Descriptive biased Fisher-Pearson skewness",
        dataset="R datasets::sleep (Student 1908), group 1",
        actual=float(table["skewness"][0]),
        expected=0.48987532503933057,
        rtol=1e-10,
        atol=1e-12,
        source="g1 = m3 / m2^(3/2) with bias=True (Pearson), hand formula on sleep group 1",
    )


@pytest.mark.parametrize("value", [5.0, 0.1])  # the mean of 0.1s is rounded
def test_describe_constant_group_ci_and_moments_are_clean(value: float) -> None:
    ds = make_dataset(y=[value] * 3)
    table = Describe().apply(ds, params())
    assert table["n"].tolist() == [3]
    assert_close(table["mean"], [value], rtol=1e-15, atol=0)
    assert_close(table["std"], [0.0], rtol=0, atol=0)
    assert_close(table["se"], [0.0], rtol=0, atol=0)
    assert_close(table["ci_low"], [value], rtol=1e-15, atol=0)
    assert_close(table["ci_high"], [value], rtol=1e-15, atol=0)
    assert_close(table["skewness"], [0.0], rtol=0, atol=0)
    assert_close(table["kurtosis"], [0.0], rtol=0, atol=0)
    for name in ("mean", "std", "se", "ci_low", "ci_high", "skewness", "kurtosis"):
        assert np.isfinite(table[name]).all(), name


def test_describe_targets_metadata_wavelength_and_multicolumn_y() -> None:
    X = [[1.0, 2.0, 3.0], [4.0, 5.0, 6.0], [7.0, 8.0, 9.0]]
    axis = [1000.0, 1100.0, 1200.0]
    ds = make_dataset(
        X,
        axis=axis,
        y=[[1.0, 10.0], [2.0, 20.0], [3.0, 30.0]],
        y_columns=("a", "b"),
        y_units=("u1", "u2"),
        metadata={"conc": np.array([10.0, 20.0, 30.0]), "grp": np.array(["x", "y", "x"])},
    )
    by_y_default = Describe().apply(ds, params())
    assert_close(by_y_default["mean"], [2.0], rtol=1e-12, atol=1e-12)
    by_y_b = Describe().apply(ds, params(column="b"))
    assert_close(by_y_b["mean"], [20.0], rtol=1e-12, atol=1e-12)
    by_meta = Describe().apply(ds, params(target="metadata", column="conc"))
    assert by_meta["group"].tolist() == ["all"]
    assert_close(by_meta["mean"], [20.0], rtol=1e-12, atol=1e-12)
    by_meta_grouped = Describe().apply(
        make_dataset(
            metadata={
                "conc": np.array([10.0, 20.0, 30.0, 40.0]),
                "grp": np.array(["x", "x", "y", "y"]),
            },
        ),
        params(target="metadata", column="conc", group_by="metadata", group_column="grp"),
    )
    assert by_meta_grouped["group"].tolist() == ["x", "y"]
    assert by_meta_grouped["n"].tolist() == [2, 2]
    assert_close(by_meta_grouped["mean"], [15.0, 35.0], rtol=1e-12, atol=1e-12)
    by_wl = Describe().apply(ds, params(target="wavelength", wavelength=1110.0, group_by="all"))
    # nearest axis point is 1100 -> column 1 values [2, 5, 8], mean 5
    assert_close(by_wl["mean"], [5.0], rtol=1e-12, atol=1e-12)


def test_describe_group_ids_order_and_confidence() -> None:
    ds = make_dataset(
        y=[1.0, 2.0, 10.0, 12.0],
        group_ids=["B", "A", "B", "A"],
    )
    table = Describe().apply(ds, params(target="y", group_by="group_ids", confidence=0.5))
    assert table["group"].tolist() == ["B", "A"]
    assert table["n"].tolist() == [2, 2]
    assert_close(table["mean"], [5.5, 7.0], rtol=1e-12, atol=1e-12)
    # n=2: sd(B)=4.5*sqrt(2), se(B)=4.5; sd(A)=5*sqrt(2), se(A)=5
    assert_close(table["se"], [4.5, 5.0], rtol=1e-12, atol=1e-12)
    assert np.isfinite(table["ci_low"]).all()


def test_describe_errors_are_typed() -> None:
    with pytest.raises(BlockInputError) as one_sample:
        Describe().apply(make_dataset(y=[1.0]), params())
    assert one_sample.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert one_sample.value.params["test"] == "describe"
    assert one_sample.value.params["reason"] == "too_few_samples"
    assert one_sample.value.params["minimum"] == 2
    assert one_sample.value.params["found"] == 1

    with pytest.raises(BlockInputError) as no_y:
        Describe().apply(make_dataset(X=[1.0, 2.0]), params())
    assert no_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_y.value.params["requirement"] == "y"

    with pytest.raises(BlockInputError) as missing:
        Describe().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                metadata={"conc": np.array([1.0, np.nan, 3.0])},
            ),
            params(target="metadata", column="conc"),
        )
    assert missing.value.code == BLOCK_MISSING_VALUES
    assert missing.value.params["port_id"] == "spectra"

    with pytest.raises(BlockInputError) as nonfinite_y:
        Describe().apply(make_dataset(y=[1.0, 2.0, np.nan]), params())
    assert nonfinite_y.value.code == BLOCK_MISSING_VALUES

    with pytest.raises(ParamError) as bad_meta:
        Describe().apply(
            make_dataset(
                y=[1.0, 2.0],
                metadata={"label": np.array(["a", "b"])},
            ),
            params(target="metadata", column="label"),
        )
    assert bad_meta.value.code == BLOCK_PARAM_INVALID
    assert bad_meta.value.params["param_id"] == "column"

    with pytest.raises(ParamError) as absent_meta:
        Describe().apply(
            make_dataset(y=[1.0, 2.0], metadata={"conc": np.array([1.0, 2.0])}),
            params(target="metadata", column="missing"),
        )
    assert absent_meta.value.code == BLOCK_PARAM_INVALID
    assert absent_meta.value.params["param_id"] == "column"

    with pytest.raises(ParamError) as bad_y_col:
        Describe().apply(
            make_dataset(y=[1.0, 2.0], y_columns=("a",)),
            params(column="missing"),
        )
    assert bad_y_col.value.code == BLOCK_PARAM_INVALID
    assert bad_y_col.value.params["param_id"] == "column"

    with pytest.raises(BlockInputError) as no_classes:
        Describe().apply(make_dataset(y=[1.0, 2.0]), params(group_by="classes"))
    assert no_classes.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_classes.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as no_groups:
        Describe().apply(make_dataset(y=[1.0, 2.0]), params(group_by="group_ids"))
    assert no_groups.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_groups.value.params["requirement"] == "groups"

    with pytest.raises(ParamError) as bad_group_col:
        Describe().apply(
            make_dataset(y=[1.0, 2.0], metadata={"g": np.array(["a", "a"])}),
            params(group_by="metadata", group_column="missing"),
        )
    assert bad_group_col.value.code == BLOCK_PARAM_INVALID
    assert bad_group_col.value.params["param_id"] == "group_column"

    with pytest.raises(ParamError):
        params(confidence=0.4)


def test_describe_refuses_a_wavelength_outside_the_axis() -> None:
    """Audit F04: it silently used the end point."""
    ds = make_dataset([[1.0, 2.0], [3.0, 4.0]], axis=[1000.0, 1100.0])
    near = Describe().apply(ds, params(target="wavelength", wavelength=1200.0))
    assert_close(near["mean"], [3.0], rtol=1e-12, atol=1e-12)  # one axis step outside: the end
    for wavelength in (899.0, 1201.0, 99999.0):
        with pytest.raises(ParamError) as err:
            Describe().apply(ds, params(target="wavelength", wavelength=wavelength))
        assert err.value.code == BLOCK_PARAM_INVALID
        assert err.value.params["param_id"] == "wavelength"
