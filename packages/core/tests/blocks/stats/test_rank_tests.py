# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/stats/test_rank_tests.py
"""Tests for ``stats.rank_tests`` (docs/METHODS.md#stats-rank-tests)."""

from __future__ import annotations

from dataclasses import replace
from typing import Any, cast

import numpy as np
import pytest
from scipy import stats as sp_stats  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.blocks.stats.rank_tests import RankTests, RankTestsParams
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

# R datasets::sleep (Student 1908).
SLEEP_1 = [0.7, -1.6, -0.2, -1.2, -0.1, 3.4, 3.7, 0.8, 0.0, 2.0]
SLEEP_2 = [1.9, 0.8, 1.1, 0.1, -0.1, 4.4, 5.5, 1.6, 4.6, 3.4]
# R datasets::PlantGrowth by group.
PLANT_CTRL = [4.17, 5.58, 5.18, 6.11, 4.5, 4.61, 5.17, 4.53, 5.33, 5.14]
PLANT_TRT1 = [4.81, 4.17, 4.41, 3.59, 5.87, 3.83, 6.03, 4.89, 4.32, 4.69]
PLANT_TRT2 = [6.31, 5.12, 5.54, 5.5, 5.37, 5.29, 4.92, 6.15, 5.8, 5.26]
# R datasets::mtcars$mpg and $am.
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
MTCARS_AM = [
    "1",
    "1",
    "1",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "0",
    "1",
    "1",
    "1",
    "0",
    "0",
    "0",
    "0",
    "0",
    "1",
    "1",
    "1",
    "1",
    "1",
    "1",
    "1",
]


def make_dataset(
    X: Any | None = None,
    *,
    y: Any | None = None,
    y_columns: tuple[str, ...] = ("y",),
    y_units: tuple[str, ...] = ("u",),
    classes: list[str] | None = None,
    metadata: dict[str, Any] | None = None,
) -> SpectralDataset:
    if X is None:
        if y is not None:
            n = len(y)
        elif classes is not None:
            n = len(classes)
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
    return SpectralDataset(
        arr,
        Axis(np.arange(1000.0, 1000.0 + p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y_arr,
        y_columns=cols,
        y_units=units,
        classes=classes,
        class_column="cls" if classes is not None else None,
        metadata=metadata,
    )


def params(**values: Any) -> RankTestsParams:
    return parse_params(RankTestsParams, values)


def test_mann_whitney_mtcars_reference() -> None:
    # Hand rank sum on R datasets::mtcars: n1=13 (am=1), n2=19 (am=0);
    # U = 205>095; R wilcox.test(mpg ~ am, data=mtcars): W = 205, p = 0.001871.
    ds = make_dataset(
        y=np.array(MTCARS_MPG),
        y_columns=("mpg",),
        y_units=("mpg",),
        metadata={"am": np.array(MTCARS_AM)},
    )
    out = RankTests().apply(
        ds,
        params(
            test="mann_whitney",
            group_by="metadata",
            group_column="am",
            alternative="two-sided",
        ),
    )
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
    assert table["test"].tolist() == ["mann_whitney"]
    assert table["n_groups"].tolist() == [2]
    assert table["n_total"].tolist() == [32]
    assert_close(table["statistic"], [205.0], rtol=0, atol=0)
    assert_close(table["p_value"], [0.0018713913331785542], rtol=1e-10, atol=1e-24)
    assert table["reject_h0"].tolist() == [True]
    assert results.kind == "statistics"
    assert results.y_unit == "mpg"
    assert results.metrics["n_groups"] == 2.0
    assert results.details["groups"] == ["1", "0"]
    assert results.details["n_a"] == 13
    assert results.details["n_b"] == 19
    assert_reference(
        method="Mann-Whitney U statistic",
        dataset="R datasets::mtcars$mpg by am (n1=13, n2=19)",
        actual=float(table["statistic"][0]),
        expected=205.0,
        rtol=0,
        atol=0,
        source="hand rank sum: U(am=1 vs am=0) = 205; R wilcox.test p = 0.001871",
    )
    assert_reference(
        method="Mann-Whitney two-sided p-value",
        dataset="R datasets::mtcars$mpg by am",
        actual=float(table["p_value"][0]),
        expected=0.0018713913331785542,
        rtol=1e-7,
        atol=1e-10,
        source="R wilcox.test(mpg ~ am, data=mtcars): p-value = 0.001871",
    )


def test_wilcoxon_signed_rank_sleep_reference() -> None:
    # R wilcox.test(sleep1, sleep2, paired=TRUE): V = 0, p = 0.00390625.
    y = np.array(SLEEP_1 + SLEEP_2)
    ds = make_dataset(
        y=y,
        y_columns=("extra",),
        y_units=("hours",),
        classes=["1"] * 10 + ["2"] * 10,
    )
    out = RankTests().apply(
        ds,
        params(test="wilcoxon", group_by="classes", alternative="two-sided"),
    )
    table = out["table"]
    results = out["results"]
    assert table["test"].tolist() == ["wilcoxon"]
    assert table["n_groups"].tolist() == [2]
    assert table["n_total"].tolist() == [20]
    assert_close(table["statistic"], [0.0], rtol=0, atol=0)
    assert_close(table["p_value"], [0.00390625], rtol=1e-12, atol=1e-15)
    assert table["reject_h0"].tolist() == [True]
    assert results.details["alternative"] == "two-sided"
    assert_reference(
        method="Wilcoxon signed-rank V",
        dataset="R datasets::sleep (Student 1908), paired by patient",
        actual=float(table["statistic"][0]),
        expected=0.0,
        rtol=0,
        atol=0,
        source="R wilcox.test(extra ~ group, data=sleep, paired=TRUE): V = 0, p = 0.003906",
    )
    assert_reference(
        method="Wilcoxon signed-rank p-value",
        dataset="R datasets::sleep (Student 1908)",
        actual=float(table["p_value"][0]),
        expected=0.00390625,
        rtol=1e-10,
        atol=1e-14,
        source="R wilcox.test(extra ~ group, data=sleep, paired=TRUE): p = 0.00390625",
    )


def test_kruskal_plantgrowth_reference() -> None:
    # R kruskal.test(weight ~ group, data=PlantGrowth):
    # Kruskal-Wallis chi-squared = 7.9882, df = 2, p-value = 0.01842.
    y = np.array(PLANT_CTRL + PLANT_TRT1 + PLANT_TRT2)
    ds = make_dataset(
        y=y,
        y_columns=("weight",),
        y_units=("g",),
        classes=["ctrl"] * 10 + ["trt1"] * 10 + ["trt2"] * 10,
    )
    out = RankTests().apply(ds, params(test="kruskal", group_by="classes"))
    table = out["table"]
    results = out["results"]
    assert table["test"].tolist() == ["kruskal"]
    assert table["n_groups"].tolist() == [3]
    assert table["n_total"].tolist() == [30]
    assert_close(table["statistic"], [7.988228749443715], rtol=1e-12, atol=1e-12)
    assert_close(table["p_value"], [0.018423755731471966], rtol=1e-12, atol=1e-12)
    assert table["reject_h0"].tolist() == [True]
    assert results.metrics["n_groups"] == 3.0
    assert results.details["groups"] == ["ctrl", "trt1", "trt2"]
    assert_reference(
        method="Kruskal-Wallis H statistic",
        dataset="R datasets::PlantGrowth (3 groups x 10)",
        actual=float(table["statistic"][0]),
        expected=7.988228749443715,
        rtol=1e-10,
        atol=1e-12,
        source="R kruskal.test(weight ~ group, data=PlantGrowth): chi-squared = 7.9882, df=2, p=0.01842",
    )


def test_rank_tests_alternative_option() -> None:
    ds = make_dataset(
        y=np.array(SLEEP_1 + SLEEP_2),
        classes=["1"] * 10 + ["2"] * 10,
    )
    out = RankTests().apply(
        ds,
        params(test="wilcoxon", group_by="classes", alternative="less"),
    )
    assert np.isfinite(out["table"]["p_value"][0])
    assert out["results"].details["alternative"] == "less"
    assert float(out["table"]["p_value"][0]) < 0.00390625


def test_rank_tests_errors_are_typed() -> None:
    with pytest.raises(BlockInputError) as mw_groups:
        RankTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "B", "B", "C", "C"],
            ),
            params(test="mann_whitney", group_by="classes"),
        )
    assert mw_groups.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert mw_groups.value.params["test"] == "mann_whitney"
    assert mw_groups.value.params["reason"] == "wrong_group_count"
    assert mw_groups.value.params["expected"] == 2
    assert mw_groups.value.params["found"] == 3

    with pytest.raises(BlockInputError) as mw_few:
        RankTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0], classes=["A", "A", "B"]),
            params(test="mann_whitney", group_by="classes"),
        )
    assert mw_few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert mw_few.value.params["reason"] == "too_few_samples"
    assert mw_few.value.params["minimum"] == 2
    assert mw_few.value.params["group"] == "B"

    with pytest.raises(BlockInputError) as w_groups:
        RankTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "B", "B", "C", "C"],
            ),
            params(test="wilcoxon", group_by="classes"),
        )
    assert w_groups.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert w_groups.value.params["reason"] == "wrong_group_count"

    with pytest.raises(BlockInputError) as unequal:
        RankTests().apply(
            make_dataset(
                y=[1.0, 2.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "B", "B", "B"],
            ),
            params(test="wilcoxon", group_by="classes"),
        )
    assert unequal.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert unequal.value.params["reason"] == "unequal_pair_lengths"
    assert unequal.value.params["n_a"] == 2
    assert unequal.value.params["n_b"] == 3

    with pytest.raises(BlockInputError) as wilcoxon_zero:
        RankTests().apply(
            make_dataset(y=[1.0, 2.0, 1.0, 2.0], classes=["A", "A", "B", "B"]),
            params(test="wilcoxon", group_by="classes"),
        )
    assert wilcoxon_zero.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert wilcoxon_zero.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as kruskal_few_groups:
        RankTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0], classes=["A"] * 4),
            params(test="kruskal", group_by="classes"),
        )
    assert kruskal_few_groups.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert kruskal_few_groups.value.params["reason"] == "too_few_groups"
    assert kruskal_few_groups.value.params["minimum"] == 2
    assert kruskal_few_groups.value.params["found"] == 1

    with pytest.raises(BlockInputError) as kruskal_few:
        RankTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0], classes=["A", "A", "B"]),
            params(test="kruskal", group_by="classes"),
        )
    assert kruskal_few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert kruskal_few.value.params["reason"] == "too_few_samples"

    with pytest.raises(BlockInputError) as kruskal_zero:
        RankTests().apply(
            make_dataset(y=[2.0, 2.0, 2.0, 2.0], classes=["A", "A", "B", "B"]),
            params(test="kruskal", group_by="classes"),
        )
    assert kruskal_zero.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert kruskal_zero.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as no_y:
        RankTests().apply(
            make_dataset(X=[1.0, 2.0]), params(test="mann_whitney", group_by="classes")
        )
    assert no_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_y.value.params["requirement"] == "y"

    with pytest.raises(BlockInputError) as no_classes:
        RankTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0]),
            params(test="kruskal", group_by="classes"),
        )
    assert no_classes.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_classes.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as missing:
        RankTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                metadata={"conc": np.array([1.0, np.nan, 3.0])},
            ),
            params(
                test="mann_whitney",
                target="metadata",
                column="conc",
                group_by="classes",
            ),
        )
    assert missing.value.code == BLOCK_MISSING_VALUES
    assert missing.value.params["port_id"] == "spectra"

    with pytest.raises(ParamError) as bad_meta:
        RankTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                metadata={"label": np.array(["a", "b", "c"])},
            ),
            params(
                test="mann_whitney",
                target="metadata",
                column="label",
                group_by="classes",
            ),
        )
    assert bad_meta.value.code == BLOCK_PARAM_INVALID
    assert bad_meta.value.params["param_id"] == "column"

    with pytest.raises(ParamError) as bad_group_col:
        RankTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0],
                metadata={"g": np.array(["a", "a", "b", "b"])},
            ),
            params(test="kruskal", group_by="metadata", group_column="missing"),
        )
    assert bad_group_col.value.code == BLOCK_PARAM_INVALID
    assert bad_group_col.value.params["param_id"] == "group_column"


def test_paired_test_matches_replicate_ids_not_the_row_order() -> None:
    """Audit F01: sorting the table changed the statistic, with no warning."""
    y = np.array([1.0, 2.0, 4.0, 7.0, 1.5, 3.5, 4.2, 9.0])
    group = np.array(["before"] * 4 + ["after"] * 4)
    ids = [f"r{i}" for i in (0, 1, 2, 3, 0, 1, 2, 3)]
    expected: Any = cast(Any, sp_stats).wilcoxon(y[:4], y[4:])
    for order in (np.arange(8), np.array([0, 1, 2, 3, 6, 4, 7, 5])):
        data = replace(
            make_dataset(y=y[order], metadata={"when": group[order]}),
            group_ids=[ids[i] for i in order],
        )
        out = RankTests().apply(
            data, params(test="wilcoxon", group_by="metadata", group_column="when")
        )
        assert out["table"]["statistic"][0] == pytest.approx(expected.statistic, rel=1e-12)
        assert out["table"]["p_value"][0] == pytest.approx(expected.pvalue, rel=1e-12)
        assert out["results"].details["paired_by"] == "group_ids"


def test_paired_test_without_usable_replicate_ids_pairs_by_row_order() -> None:
    y = np.array([1.0, 2.0, 4.0, 7.0, 1.5, 3.5, 4.2, 9.0])
    when = {"when": np.array(["before"] * 4 + ["after"] * 4)}
    expected: Any = cast(Any, sp_stats).wilcoxon(y[:4], y[4:])
    chosen = params(test="wilcoxon", group_by="metadata", group_column="when")
    for ids in (None, list("aabbccdd"), list("abcdabce")):  # none, repeated, not the same set
        out = RankTests().apply(replace(make_dataset(y=y, metadata=when), group_ids=ids), chosen)
        assert out["table"]["p_value"][0] == pytest.approx(expected.pvalue, rel=1e-12)
        assert out["results"].details["paired_by"] == "row_order"
