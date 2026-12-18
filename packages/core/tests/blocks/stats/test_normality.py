# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/stats/test_normality.py
"""Tests for ``stats.normality`` (docs/METHODS.md#stats-normality)."""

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
from vibechem_core.blocks.stats.normality import NormalityParams, NormalityTest
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

# R datasets::mtcars$mpg (32 values).
MTCARS_MPG = [
    21.0,
    21.0,
    22.8,
    21.4,
    18.7,
    18.1,
    14.3,
    24.4,
    22.8,
    19.2,
    17.8,
    16.4,
    17.3,
    15.2,
    10.4,
    10.4,
    14.7,
    32.4,
    30.4,
    33.9,
    21.5,
    15.5,
    15.2,
    13.3,
    19.2,
    27.3,
    26.0,
    30.4,
    15.8,
    19.7,
    15.0,
    21.4,
]
# R datasets::PlantGrowth weights by group.
PLANT_CTRL = [4.17, 5.58, 5.18, 6.11, 4.5, 4.61, 5.17, 4.53, 5.33, 5.14]
PLANT_TRT1 = [4.81, 4.17, 4.41, 3.59, 5.87, 3.83, 6.03, 4.89, 4.32, 4.69]
PLANT_TRT2 = [6.31, 5.12, 5.54, 5.5, 5.37, 5.29, 4.92, 6.15, 5.8, 5.26]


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


def params(**values: Any) -> NormalityParams:
    return parse_params(NormalityParams, values)


def plantgrowth_dataset() -> SpectralDataset:
    y = np.array(PLANT_CTRL + PLANT_TRT1 + PLANT_TRT2)
    return make_dataset(
        y=y,
        y_columns=("weight",),
        y_units=("g",),
        classes=["ctrl"] * 10 + ["trt1"] * 10 + ["trt2"] * 10,
    )


def test_shapiro_mtcars_mpg_reference() -> None:
    # R shapiro.test(mtcars$mpg): W = 0.94756, p-value = 0.1229.
    ds = make_dataset(y=np.array(MTCARS_MPG), y_columns=("mpg",), y_units=("mpg",))
    out = NormalityTest().apply(ds, params(test="shapiro"))
    table = out["table"]
    results = out["results"]
    assert isinstance(results, Results)
    assert list(table) == ["group", "n", "statistic", "p_value", "reject_h0"]
    assert table["group"].tolist() == ["all"]
    assert table["n"].tolist() == [32]
    assert_close(
        table["statistic"],
        [0.9475647264792741],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(table["p_value"], [0.12288135853944276], rtol=1e-12, atol=1e-12)
    assert table["reject_h0"].tolist() == [False]
    assert_reference(
        method="Shapiro-Wilk W",
        dataset="R datasets::mtcars$mpg (n=32)",
        actual=float(table["statistic"][0]),
        expected=0.94756,
        rtol=1e-4,
        atol=1e-5,
        source="R shapiro.test(mtcars$mpg): W = 0.94756, p-value = 0.1229",
    )
    assert_reference(
        method="Shapiro-Wilk p-value",
        dataset="R datasets::mtcars$mpg (n=32)",
        actual=float(table["p_value"][0]),
        expected=0.1229,
        rtol=1e-3,
        atol=1e-4,
        source="R shapiro.test(mtcars$mpg): W = 0.94756, p-value = 0.1229",
    )
    assert results.kind == "statistics"
    assert results.y_unit == "mpg"
    assert results.metrics["n_groups"] == 1.0
    assert results.metrics["statistic"] == pytest.approx(0.9475647264792741)
    assert results.metrics["p_value"] == pytest.approx(0.12288135853944276)
    assert results.details["test"] == "shapiro"
    assert results.details["alpha"] == 0.05
    assert results.details["target"] == "mpg"
    groups = results.details["groups"]
    assert len(groups) == 1
    assert groups[0]["group"] == "all"
    assert groups[0]["n"] == 32
    assert groups[0]["reject_h0"] is False


def test_shapiro_grouped_plantgrowth_reference() -> None:
    # R shapiro.test on each R datasets::PlantGrowth group:
    # ctrl W=0.95668 p=0.74747; trt1 W=0.93041 p=0.45194; trt2 W=0.94101 p=0.56425.
    out = NormalityTest().apply(plantgrowth_dataset(), params(test="shapiro", group_by="classes"))
    table = out["table"]
    results = out["results"]
    assert table["group"].tolist() == ["ctrl", "trt1", "trt2"]
    assert table["n"].tolist() == [10, 10, 10]
    assert_close(
        table["statistic"],
        [0.9566814904117351, 0.9304106935150365, 0.9410051972420203],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        table["p_value"],
        [0.7474734438296233, 0.4519439603182596, 0.564251894772],
        rtol=1e-12,
        atol=1e-12,
    )
    assert table["reject_h0"].tolist() == [False, False, False]
    assert results.metrics["n_groups"] == 3.0
    assert results.metrics["statistic"] == pytest.approx(0.9304106935150365)
    assert results.metrics["p_value"] == pytest.approx(0.4519439603182596)
    assert len(results.details["groups"]) == 3
    assert results.details["groups"][1]["group"] == "trt1"
    assert_reference(
        method="Shapiro-Wilk W (grouped)",
        dataset="R datasets::PlantGrowth, trt1 group",
        actual=float(table["statistic"][1]),
        expected=0.93041,
        rtol=1e-4,
        atol=1e-5,
        source="R shapiro.test(PlantGrowth$weight[PlantGrowth$group=='trt1']): W=0.93041, p=0.4519",
    )


def test_shapiro_rejects_non_normal_at_large_alpha() -> None:
    # One-way exponential-like values reject normality at alpha = 0.5.
    vals = [0.001, 0.01, 0.05, 0.2, 10.0]
    ds = make_dataset(y=np.array(vals))
    out = NormalityTest().apply(ds, params(test="shapiro", alpha=0.5))
    assert out["table"]["reject_h0"].tolist() == [True]
    assert out["results"].details["alpha"] == 0.5


def test_levene_plantgrowth_reference() -> None:
    # R car::leveneTest(weight ~ group, data=PlantGrowth) (center=median):
    # F = 1.119186, df = 2, 27, p = 0.34123.
    # center=mean: F = 1.236963, p = 0.30619.
    ds = plantgrowth_dataset()
    out = NormalityTest().apply(ds, params(test="levene", group_by="classes", center="median"))
    table = out["table"]
    results = out["results"]
    assert isinstance(results, Results)
    assert list(table) == [
        "test",
        "n_groups",
        "n_total",
        "statistic",
        "p_value",
        "reject_h0",
    ]
    assert table["test"].tolist() == ["levene"]
    assert table["n_groups"].tolist() == [3]
    assert table["n_total"].tolist() == [30]
    assert_close(
        table["statistic"],
        [1.1191856948703909],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        table["p_value"],
        [0.34122662412547355],
        rtol=1e-12,
        atol=1e-12,
    )
    assert table["reject_h0"].tolist() == [False]
    assert results.kind == "statistics"
    assert results.y_unit == "g"
    assert results.metrics["n_groups"] == 3.0
    assert results.details["test"] == "levene"
    assert results.details["center"] == "median"
    assert results.details["target"] == "weight"
    assert_reference(
        method="Levene homogeneity F (median)",
        dataset="R datasets::PlantGrowth (3 groups x 10)",
        actual=float(table["statistic"][0]),
        expected=1.1191856948703909,
        rtol=1e-10,
        atol=1e-12,
        source="Levene (1960) ANOVA on absolute median deviations; matches R car::leveneTest 1.1192",
    )

    out_mean = NormalityTest().apply(ds, params(test="levene", group_by="classes", center="mean"))
    assert_close(
        out_mean["table"]["statistic"],
        [1.2369629544697844],
        rtol=1e-12,
        atol=1e-12,
    )
    assert_close(
        out_mean["table"]["p_value"],
        [0.30619492299144735],
        rtol=1e-12,
        atol=1e-12,
    )
    assert out_mean["results"].details["center"] == "mean"

    out_trimmed = NormalityTest().apply(
        ds, params(test="levene", group_by="classes", center="trimmed")
    )
    assert np.isfinite(out_trimmed["table"]["statistic"][0])
    assert np.isfinite(out_trimmed["table"]["p_value"][0])


def test_normality_errors_are_typed() -> None:
    with pytest.raises(BlockInputError) as few:
        NormalityTest().apply(make_dataset(y=[1.0, 2.0]), params(test="shapiro"))
    assert few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert few.value.params["test"] == "shapiro"
    assert few.value.params["reason"] == "too_few_samples"
    assert few.value.params["minimum"] == 3
    assert few.value.params["found"] == 2

    with pytest.raises(BlockInputError) as zero_var:
        NormalityTest().apply(make_dataset(y=[5.0, 5.0, 5.0]), params(test="shapiro"))
    assert zero_var.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert zero_var.value.params["test"] == "shapiro"
    assert zero_var.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as shapiro_target_few:
        NormalityTest().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "B", "B", "B", "B"],
            ),
            params(test="shapiro", group_by="classes"),
        )
    assert shapiro_target_few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert shapiro_target_few.value.params["reason"] == "too_few_samples"
    assert shapiro_target_few.value.params["group"] == "A"

    with pytest.raises(ParamError) as levene_all:
        NormalityTest().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0]),
            params(test="levene", group_by="all"),
        )
    assert levene_all.value.code == BLOCK_PARAM_INVALID
    assert levene_all.value.params["param_id"] == "group_by"

    with pytest.raises(BlockInputError) as one_group:
        NormalityTest().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0], classes=["A"] * 4),
            params(test="levene", group_by="classes"),
        )
    assert one_group.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert one_group.value.params["test"] == "levene"
    assert one_group.value.params["reason"] == "too_few_groups"
    assert one_group.value.params["minimum"] == 2
    assert one_group.value.params["found"] == 1

    with pytest.raises(BlockInputError) as small_group:
        NormalityTest().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0], classes=["A", "B", "B", "B"]),
            params(test="levene", group_by="classes"),
        )
    assert small_group.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert small_group.value.params["reason"] == "too_few_samples"
    assert small_group.value.params["minimum"] == 2
    assert small_group.value.params["found"] == 1
    assert small_group.value.params["group"] == "A"

    with pytest.raises(BlockInputError) as levene_zero:
        NormalityTest().apply(
            make_dataset(
                y=[1.0, 1.0, 1.0, 2.0, 2.0, 2.0],
                classes=["A", "A", "A", "B", "B", "B"],
            ),
            params(test="levene", group_by="classes"),
        )
    assert levene_zero.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert levene_zero.value.params["test"] == "levene"
    assert levene_zero.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as no_y:
        NormalityTest().apply(make_dataset(X=[1.0, 2.0, 3.0]), params())
    assert no_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_y.value.params["requirement"] == "y"

    with pytest.raises(BlockInputError) as missing:
        NormalityTest().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                metadata={"conc": np.array([1.0, np.inf, 3.0])},
            ),
            params(target="metadata", column="conc"),
        )
    assert missing.value.code == BLOCK_MISSING_VALUES
    assert missing.value.params["port_id"] == "spectra"

    with pytest.raises(ParamError) as bad_meta:
        NormalityTest().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                metadata={"label": np.array(["a", "b", "c"])},
            ),
            params(target="metadata", column="label"),
        )
    assert bad_meta.value.code == BLOCK_PARAM_INVALID
    assert bad_meta.value.params["param_id"] == "column"

    with pytest.raises(ParamError) as bad_group_col:
        NormalityTest().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0],
                metadata={"g": np.array(["a", "a", "b", "b"])},
            ),
            params(test="levene", group_by="metadata", group_column="missing"),
        )
    assert bad_group_col.value.code == BLOCK_PARAM_INVALID
    assert bad_group_col.value.params["param_id"] == "group_column"
