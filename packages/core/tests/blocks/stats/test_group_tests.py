# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/stats/test_group_tests.py
"""Tests for ``stats.group_tests`` (docs/METHODS.md#stats-group-tests)."""

from __future__ import annotations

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
from vibechem_core.blocks.stats.group_tests import GroupTests, GroupTestsParams
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

# Student (1908) / R datasets::sleep.
SLEEP_1 = [0.7, -1.6, -0.2, -1.2, -0.1, 3.4, 3.7, 0.8, 0.0, 2.0]
SLEEP_2 = [1.9, 0.8, 1.1, 0.1, -0.1, 4.4, 5.5, 1.6, 4.6, 3.4]
# R datasets::PlantGrowth by group.
PLANT_CTRL = [4.17, 5.58, 5.18, 6.11, 4.5, 4.61, 5.17, 4.53, 5.33, 5.14]
PLANT_TRT1 = [4.81, 4.17, 4.41, 3.59, 5.87, 3.83, 6.03, 4.89, 4.32, 4.69]
PLANT_TRT2 = [6.31, 5.12, 5.54, 5.5, 5.37, 5.29, 4.92, 6.15, 5.8, 5.26]
# NIST StRD SiRstv: 5 instruments x 5 replicates (resistance, ohm).
SIRSTV = [
    196.3052,
    196.1240,
    196.1890,
    196.2569,
    196.3403,
    196.3042,
    196.3825,
    196.1669,
    196.3257,
    196.0422,
    196.1303,
    196.2005,
    196.2889,
    196.0343,
    196.1811,
    196.2795,
    196.1748,
    196.1494,
    196.1485,
    195.9885,
    196.2119,
    196.1051,
    196.1850,
    196.0052,
    196.2090,
]
# R datasets::warpbreaks: 2 wool x 3 tension, 9 replicates per cell (balanced).
WARP_BREAKS = [
    26,
    30,
    54,
    25,
    70,
    52,
    51,
    26,
    67,
    18,
    21,
    29,
    17,
    12,
    18,
    35,
    30,
    36,
    36,
    21,
    24,
    18,
    10,
    43,
    28,
    15,
    26,
    27,
    14,
    29,
    19,
    29,
    31,
    41,
    20,
    44,
    42,
    26,
    19,
    16,
    39,
    28,
    21,
    39,
    29,
    20,
    21,
    24,
    17,
    13,
    15,
    15,
    16,
    28,
]
WARP_WOOL = ["A"] * 27 + ["B"] * 27
WARP_TENSION = (["L"] * 9 + ["M"] * 9 + ["H"] * 9) * 2
# R datasets::mtcars (32 rows): mpg, cyl (3 levels) and am (2 levels), unbalanced.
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
MTCARS_CYL = [
    "6",
    "6",
    "4",
    "6",
    "8",
    "6",
    "8",
    "4",
    "4",
    "6",
    "6",
    "8",
    "8",
    "8",
    "8",
    "8",
    "8",
    "4",
    "4",
    "4",
    "4",
    "8",
    "8",
    "8",
    "8",
    "4",
    "4",
    "4",
    "8",
    "6",
    "8",
    "4",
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


def params(**values: Any) -> GroupTestsParams:
    return parse_params(GroupTestsParams, values)


def plantgrowth_dataset() -> SpectralDataset:
    y = np.array(PLANT_CTRL + PLANT_TRT1 + PLANT_TRT2)
    return make_dataset(
        y=y,
        y_columns=("weight",),
        y_units=("g",),
        classes=["ctrl"] * 10 + ["trt1"] * 10 + ["trt2"] * 10,
    )


def sleep_dataset() -> SpectralDataset:
    y = np.array(SLEEP_1 + SLEEP_2)
    return make_dataset(
        y=y,
        y_columns=("extra",),
        y_units=("hours",),
        classes=["1"] * 10 + ["2"] * 10,
    )


def test_ttest_1samp_student_sleep_reference() -> None:
    # R t.test(sleep$extra[sleep$group==1], mu=0): t = 1.3257, df = 9, p = 0.2176.
    ds1 = make_dataset(y=np.array(SLEEP_1), y_columns=("extra",), y_units=("hours",))
    out1 = GroupTests().apply(ds1, params(test="ttest_1samp", popmean=0.0))
    table1 = out1["table"]
    results = out1["results"]
    assert isinstance(results, Results)
    assert list(table1) == ["test", "n", "df", "statistic", "p_value", "reject_h0"]
    assert table1["test"].tolist() == ["ttest_1samp"]
    assert table1["n"].tolist() == [10]
    assert_close(table1["df"], [9.0], rtol=0, atol=0)
    assert_close(table1["statistic"], [1.3257101407138212], rtol=1e-12, atol=1e-12)
    assert_close(table1["p_value"], [0.21759778006844888], rtol=1e-12, atol=1e-12)
    assert table1["reject_h0"].tolist() == [False]
    assert results.y_unit == "hours"
    assert results.details["popmean"] == 0.0
    assert_reference(
        method="One-sample t statistic",
        dataset="R datasets::sleep (Student 1908), drug 1 n=10",
        actual=float(table1["statistic"][0]),
        expected=1.3257101407138212,
        rtol=1e-10,
        atol=1e-12,
        source="R t.test(sleep$extra[sleep$group==1], mu=0): t = 1.3257, df = 9, p = 0.2176",
    )


def test_ttest_paired_student_sleep_reference() -> None:
    # R t.test(extra ~ group, data = sleep, paired = TRUE):
    # t = -4.0621, df = 9, p = 0.002833, mean difference = -1.58.
    out = GroupTests().apply(
        sleep_dataset(),
        params(test="ttest_paired", group_by="classes", alternative="two-sided"),
    )
    table = out["table"]
    results = out["results"]
    assert list(table) == [
        "test",
        "group_a",
        "group_b",
        "n_pairs",
        "df",
        "statistic",
        "p_value",
        "reject_h0",
    ]
    assert table["group_a"].tolist() == ["1"]
    assert table["group_b"].tolist() == ["2"]
    assert table["n_pairs"].tolist() == [10]
    assert_close(table["df"], [9.0], rtol=0, atol=0)
    assert_close(table["statistic"], [-4.062127683382037], rtol=1e-12, atol=1e-12)
    assert_close(table["p_value"], [0.002832890197384273], rtol=1e-12, atol=1e-12)
    assert table["reject_h0"].tolist() == [True]
    assert results.kind == "statistics"
    assert results.y_unit == "hours"
    assert results.details["mean_diff"] == pytest.approx(-1.58)
    assert_reference(
        method="Paired t statistic",
        dataset="R datasets::sleep (Student 1908), 10 paired patients",
        actual=float(table["statistic"][0]),
        expected=-4.062127683382037,
        rtol=1e-10,
        atol=1e-12,
        source="R t.test(extra ~ group, data=sleep, paired=TRUE): t = -4.0621, df = 9, p = 0.002833",
    )


def test_ttest_ind_welch_and_student_plantgrowth_reference() -> None:
    # R t.test(weight ~ group, PlantGrowth[PlantGrowth$group != "trt2",]): ctrl vs trt1.
    # Welch: t = 1.1913, df = 16.524, p = 0.2504; Student: df = 18, p = 0.2490.
    ds = make_dataset(
        y=np.array(PLANT_CTRL + PLANT_TRT1),
        y_columns=("weight",),
        y_units=("g",),
        classes=["ctrl"] * 10 + ["trt1"] * 10,
    )
    out_w = GroupTests().apply(ds, params(test="ttest_ind", equal_var=False, group_by="classes"))
    table_w = out_w["table"]
    assert table_w["group_a"].tolist() == ["ctrl"]
    assert table_w["group_b"].tolist() == ["trt1"]
    assert table_w["n_a"].tolist() == [10]
    assert table_w["n_b"].tolist() == [10]
    assert_close(table_w["statistic"], [1.191260381848701], rtol=1e-12, atol=1e-12)
    assert_close(table_w["p_value"], [0.2503825085875489], rtol=1e-12, atol=1e-12)
    assert_close(table_w["df"], [16.5235850568593], rtol=1e-12, atol=1e-12)
    assert table_w["reject_h0"].tolist() == [False]
    assert out_w["results"].details["equal_var"] is False
    assert_reference(
        method="Welch two-sample t statistic",
        dataset="R datasets::PlantGrowth ctrl vs trt1 (n=20)",
        actual=float(table_w["statistic"][0]),
        expected=1.191260381848701,
        rtol=1e-10,
        atol=1e-12,
        source="R t.test(weight ~ group, PlantGrowth subset ctrl/trt1): t = 1.1913, df = 16.52, p = 0.2504",
    )

    out_s = GroupTests().apply(ds, params(test="ttest_ind", equal_var=True, group_by="classes"))
    assert_close(out_s["table"]["statistic"], [1.1912603818487009], rtol=1e-12, atol=1e-12)
    assert_close(out_s["table"]["p_value"], [0.2490231659730066], rtol=1e-12, atol=1e-12)
    assert_close(out_s["table"]["df"], [18.0], rtol=0, atol=0)
    assert out_s["results"].details["equal_var"] is True


def test_anova_oneway_nist_sirstv_reference() -> None:
    # NIST StRD SiRstv certified ANOVA:
    # between SS=5.11462616e-2 (df 4, MS=1.27865654e-2), within SS=2.1663656e-1
    # (df 20, MS=1.0831828e-2), F=1.18046237440255, p=0.3494474934.
    y = np.array(SIRSTV)
    ds = make_dataset(
        y=y,
        y_columns=("resistance",),
        y_units=("ohm",),
        classes=[str(i + 1) for i in range(5) for _ in range(5)],
    )
    out = GroupTests().apply(ds, params(test="anova_oneway", group_by="classes", tukey_hsd=False))
    table = out["table"]
    results = out["results"]
    assert list(table) == ["source", "ss", "df", "ms", "f_value", "p_value"]
    assert table["source"].tolist() == ["between", "within", "total"]
    assert table["df"].tolist() == [4, 20, 24]
    assert_close(
        table["ss"],
        [0.0511462616, 0.21663656, 0.2677828216],
        rtol=1e-10,
        atol=1e-12,
    )
    assert_close(
        table["ms"][:2],
        [0.0127865654, 0.010831828],
        rtol=1e-10,
        atol=1e-12,
    )
    assert_close(table["f_value"][0], 1.1804623744024467, rtol=1e-9, atol=1e-10)
    assert_close(table["p_value"][0], 0.3494474934022352, rtol=1e-8, atol=1e-8)
    assert np.isnan(table["ms"][2])
    assert np.isnan(table["f_value"][1:]).all()
    assert np.isnan(table["p_value"][1:]).all()
    assert results.kind == "statistics"
    assert results.y_unit == "ohm"
    assert "tukey_hsd" not in results.details
    assert_reference(
        method="One-way ANOVA F statistic",
        dataset="NIST StRD SiRstv (5 instruments x 5 replicates)",
        actual=float(table["f_value"][0]),
        expected=1.18046237440255,
        rtol=1e-8,
        atol=1e-8,
        source="NIST StRD ANOVA dataset SiRstv certified F = 1.18046237440255 (df 4, 20)",
    )
    assert_reference(
        method="One-way ANOVA between-instrument sum of squares",
        dataset="NIST StRD SiRstv",
        actual=float(table["ss"][0]),
        expected=0.0511462616,
        rtol=1e-10,
        atol=1e-12,
        source="NIST StRD ANOVA dataset SiRstv certified between SS = 5.11462616e-2",
    )


def test_anova_oneway_plantgrowth_tukey_hsd_reference() -> None:
    # R summary(aov(weight ~ group, PlantGrowth)): F = 4.846, p = 0.01591,
    # SS between = 3.76634, within = 10.49209.
    # R TukeyHSD: trt1-ctrl diff -0.371 (p=0.3909); trt2-ctrl 0.494 (p=0.1980);
    # trt2-trt1 0.865 (p=0.0120).
    out = GroupTests().apply(
        plantgrowth_dataset(),
        params(test="anova_oneway", group_by="classes", tukey_hsd=True),
    )
    table = out["table"]
    results = out["results"]
    assert_close(table["ss"], [3.76634, 10.49209, 14.25843], rtol=1e-6, atol=1e-7)
    assert_close(table["f_value"][0], 4.846087862380136, rtol=1e-10, atol=1e-12)
    assert_close(table["p_value"][0], 0.015909958325622926, rtol=1e-10, atol=1e-12)
    assert results.metrics["f_value"] == pytest.approx(4.846087862380136)
    assert results.metrics["n_groups"] == 3.0
    rows = results.details["tukey_hsd"]
    assert [(r["group_a"], r["group_b"]) for r in rows] == [
        ("ctrl", "trt1"),
        ("ctrl", "trt2"),
        ("trt1", "trt2"),
    ]
    assert_close([r["mean_diff"] for r in rows], [0.371, -0.494, -0.865], rtol=1e-10, atol=1e-12)
    assert_close(
        [r["p_value"] for r in rows],
        [0.3908711442021071, 0.19799599129957068, 0.012006423979493142],
        rtol=1e-9,
        atol=1e-10,
    )
    assert_close(
        [r["ci_low"] for r in rows],
        [-0.32021605140286225, -1.1852160514028625, -1.556216051402862],
        rtol=1e-8,
        atol=1e-9,
    )
    assert_close(
        [r["ci_high"] for r in rows],
        [1.0622160514028613, 0.19721605140286114, -0.17378394859713842],
        rtol=1e-8,
        atol=1e-9,
    )
    assert [r["reject_h0"] for r in rows] == [False, False, True]
    assert_reference(
        method="One-way ANOVA F (PlantGrowth)",
        dataset="R datasets::PlantGrowth (3 groups x 10)",
        actual=float(table["f_value"][0]),
        expected=4.846087862380136,
        rtol=1e-9,
        atol=1e-10,
        source="R summary(aov(weight ~ group, data=PlantGrowth)): F value = 4.846, Pr(>F) = 0.0159",
    )
    assert_reference(
        method="Tukey HSD p-value trt1 vs trt2",
        dataset="R datasets::PlantGrowth",
        actual=float(rows[2]["p_value"]),
        expected=0.012006423979493142,
        rtol=1e-7,
        atol=1e-9,
        source="R TukeyHSD(aov(weight ~ group, PlantGrowth)): trt2-trt1 p adj = 0.0120064",
    )


def test_anova_twoway_balanced_warpbreaks_reference() -> None:
    # R summary(aov(breaks ~ wool * tension, data = warpbreaks)) for the balanced
    # 2 x 3 design (n = 9 per cell): Type I = Type II = Type III sums of squares:
    # wool 450.6667 (df 1), tension 2034.2593 (df 2), interaction 1002.7778 (df 2),
    # residual 5745.1111 (df 48), total 9232.8148 (df 53).
    ds = make_dataset(
        y=np.array(WARP_BREAKS, dtype=np.float64),
        y_columns=("breaks",),
        y_units=("count",),
        classes=WARP_WOOL,
        metadata={"tension": np.array(WARP_TENSION)},
    )
    for ss_type in (1, 2, 3):
        out = GroupTests().apply(
            ds,
            params(
                test="anova_twoway",
                group_by="classes",
                factor_b_by="metadata",
                factor_b_column="tension",
                ss_type=ss_type,
                tukey_hsd=False,
            ),
        )
        table = out["table"]
        results = out["results"]
        assert list(table) == ["source", "ss", "df", "ms", "f_value", "p_value"]
        assert table["source"].tolist() == [
            "factor_a",
            "factor_b",
            "interaction",
            "residual",
            "total",
        ]
        assert table["df"].tolist() == [1, 2, 2, 48, 53]
        assert_close(
            table["ss"],
            [
                450.6666666666667,
                2034.2592592592582,
                1002.7777777777765,
                5745.111111111111,
                9232.814814814813,
            ],
            rtol=1e-9,
            atol=1e-8,
            name=f"type {ss_type} SS",
        )
        assert_close(
            table["f_value"][:3],
            [3.765288361118657, 8.498046648358018, 4.189068966851036],
            rtol=1e-9,
            atol=1e-10,
        )
        assert_close(
            table["p_value"][:3],
            [
                0.05821297595955905,
                0.0006926209367134446,
                0.021044190727863142,
            ],
            rtol=1e-9,
            atol=1e-10,
        )
        assert np.isnan(table["f_value"][3:]).all()
        assert np.isnan(table["p_value"][3:]).all()
        assert table["f_value"][:3].size == 3
        assert np.isfinite(table["f_value"][:3]).all()
        assert np.isfinite(table["p_value"][:3]).all()
        metrics = results.metrics
        assert set(metrics) == {"f_a", "p_a", "f_b", "p_b", "f_ab", "p_ab"}
        assert results.details["ss_type"] == ss_type
        assert "tukey_hsd_a" not in results.details
        assert "tukey_hsd_b" not in results.details
        assert_reference(
            method=f"Two-way ANOVA interaction SS (Type {ss_type})",
            dataset="R datasets::warpbreaks (balanced 2 x 3)",
            actual=float(table["ss"][2]),
            expected=1002.7777777777765,
            rtol=1e-8,
            atol=1e-7,
            source="R summary(aov(breaks ~ wool * tension, data=warpbreaks)): interaction Sum Sq = 1002.78",
        )


def test_anova_twoway_unbalanced_mtcars_type1_type2_type3_reference() -> None:
    # R datasets::mtcars, mpg ~ factor(cyl) * factor(am); unbalanced counts:
    # cyl 4: am0=3, am1=8; cyl 6: am0=4, am1=3; cyl 8: am0=12, am1=2.
    # Type I (base aov), Type II (car::Anova type=2), Type III (car::Anova type=3,
    # sum-to-zero contrasts) sums of squares and F/p values:
    # Type I  : SS = [824.7845901, 36.76691949, 25.43651124], SSres = 239.0591667
    # Type II : SS = [456.4009213, 36.76691949, 25.43651124], SSres = 239.0591667
    # Type III: SS = [410.4638922, 29.86735043, 25.43651124], SSres = 239.0591667
    ds = make_dataset(
        y=np.array(MTCARS_MPG),
        y_columns=("mpg",),
        y_units=("mpg",),
        classes=MTCARS_CYL,
        metadata={"am": np.array(MTCARS_AM)},
    )
    expected = {
        1: (
            [824.7845900974025, 36.766919492544446, 25.436511243386235],
            [
                44.851656687219986,
                3.998758634255073,
                1.3832334930921055,
            ],
            [
                3.7252736145268564e-09,
                0.056083731277107536,
                0.2686140226295981,
            ],
        ),
        2: (
            [456.4009212802304, 36.766919492544446, 25.436511243386235],
            [
                24.819010537738553,
                3.998758634255073,
                1.3832334930921055,
            ],
            [
                9.354734621013836e-07,
                0.056083731277107536,
                0.2686140226295981,
            ],
        ),
        3: (
            [410.4638921957673, 29.867350427350424, 25.43651124338621],
            [22.32096209883178, 3.248363666363395, 1.3832334930921042],
            [
                2.2742633819893574e-06,
                0.08310052545877483,
                0.2686140226295985,
            ],
        ),
    }
    for ss_type, (ss_expected, f_expected, p_expected) in expected.items():
        out = GroupTests().apply(
            ds,
            params(
                test="anova_twoway",
                group_by="classes",
                factor_b_by="metadata",
                factor_b_column="am",
                ss_type=ss_type,
                tukey_hsd=False,
            ),
        )
        table = out["table"]
        results = out["results"]
        assert_close(
            table["ss"][:3],
            ss_expected,
            rtol=1e-9,
            atol=1e-8,
            name=f"mtcars type {ss_type} effect SS",
        )
        assert_close(table["ss"][3], 239.0591666666666, rtol=1e-10, atol=1e-9)
        assert_close(table["ss"][4], 1126.0471875, rtol=1e-10, atol=1e-9)
        assert_close(table["f_value"][:3], f_expected, rtol=1e-9, atol=1e-10)
        assert_close(table["p_value"][:3], p_expected, rtol=1e-7, atol=1e-10)
        assert table["ss"].size == 5
        assert np.isnan(table["f_value"][3:]).all()
        assert results.metrics["f_a"] == pytest.approx(f_expected[0])
        assert results.metrics["f_b"] == pytest.approx(f_expected[1])
        assert results.metrics["f_ab"] == pytest.approx(f_expected[2])
        assert results.metrics["p_a"] == pytest.approx(p_expected[0])
        assert results.metrics["p_b"] == pytest.approx(p_expected[1])
        assert results.metrics["p_ab"] == pytest.approx(p_expected[2])
        assert results.details["ss_type"] == ss_type
        assert results.details["factor_a"]["levels"] == ["6", "4", "8"]
        assert results.details["factor_b"]["levels"] == ["1", "0"]
    # Type I != Type II != Type III for the unbalanced design
    assert expected[1][0][0] != expected[2][0][0]
    assert expected[2][0][0] != expected[3][0][0]


def test_anova_twoway_tukey_hsd_keys_and_skip_condition() -> None:
    ds = make_dataset(
        y=np.array(MTCARS_MPG),
        y_columns=("mpg",),
        y_units=("mpg",),
        classes=MTCARS_CYL,
        metadata={"am": np.array(MTCARS_AM)},
    )
    out = GroupTests().apply(
        ds,
        params(
            test="anova_twoway",
            group_by="classes",
            factor_b_by="metadata",
            factor_b_column="am",
            ss_type=2,
            tukey_hsd=True,
        ),
    )
    details = out["results"].details
    assert len(details["tukey_hsd_a"]) == 3
    assert len(details["tukey_hsd_b"]) == 1
    assert details["tukey_hsd_b"][0]["group_a"] == "1"
    assert details["tukey_hsd_b"][0]["group_b"] == "0"
    for row in [*details["tukey_hsd_a"], *details["tukey_hsd_b"]]:
        for key in (
            "group_a",
            "group_b",
            "mean_diff",
            "statistic",
            "p_value",
            "ci_low",
            "ci_high",
            "reject_h0",
        ):
            assert key in row
        assert np.isfinite(row["p_value"])

    for row in details["tukey_hsd_a"]:
        assert row["group_a"] in {"6", "4", "8"}
        assert row["group_b"] in {"6", "4", "8"}
        assert np.isfinite(row["ci_low"])
        assert np.isfinite(row["ci_high"])


def test_group_tests_errors_are_typed() -> None:
    with pytest.raises(BlockInputError) as one_sample_few:
        GroupTests().apply(make_dataset(y=[1.0]), params(test="ttest_1samp"))
    assert one_sample_few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert one_sample_few.value.params["test"] == "ttest_1samp"
    assert one_sample_few.value.params["reason"] == "too_few_samples"
    assert one_sample_few.value.params["minimum"] == 2
    assert one_sample_few.value.params["found"] == 1

    with pytest.raises(BlockInputError) as one_sample_const:
        GroupTests().apply(make_dataset(y=[2.0, 2.0, 2.0]), params(test="ttest_1samp"))
    assert one_sample_const.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert one_sample_const.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as wrong_groups:
        GroupTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "B", "B", "C", "C"],
            ),
            params(test="ttest_ind", group_by="classes"),
        )
    assert wrong_groups.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert wrong_groups.value.params["test"] == "ttest_ind"
    assert wrong_groups.value.params["reason"] == "wrong_group_count"
    assert wrong_groups.value.params["expected"] == 2
    assert wrong_groups.value.params["found"] == 3

    with pytest.raises(BlockInputError) as ind_few:
        GroupTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0], classes=["A", "A", "B"]),
            params(test="ttest_ind", group_by="classes"),
        )
    assert ind_few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert ind_few.value.params["reason"] == "too_few_samples"
    assert ind_few.value.params["minimum"] == 2
    assert ind_few.value.params["group"] == "B"

    with pytest.raises(BlockInputError) as ind_const:
        GroupTests().apply(
            make_dataset(y=[1.0, 1.0, 2.0, 2.0], classes=["A", "A", "B", "B"]),
            params(test="ttest_ind", group_by="classes"),
        )
    assert ind_const.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert ind_const.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as unequal:
        GroupTests().apply(
            make_dataset(
                y=[1.0, 2.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "B", "B", "B"],
            ),
            params(test="ttest_paired", group_by="classes"),
        )
    assert unequal.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert unequal.value.params["reason"] == "unequal_pair_lengths"
    assert unequal.value.params["n_a"] == 2
    assert unequal.value.params["n_b"] == 3

    with pytest.raises(BlockInputError) as paired_zero:
        GroupTests().apply(
            make_dataset(y=[1.0, 2.0, 1.0, 2.0], classes=["A", "A", "B", "B"]),
            params(test="ttest_paired", group_by="classes"),
        )
    assert paired_zero.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert paired_zero.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as anova_few_groups:
        GroupTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0], classes=["A"] * 4),
            params(test="anova_oneway", group_by="classes"),
        )
    assert anova_few_groups.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert anova_few_groups.value.params["reason"] == "too_few_groups"
    assert anova_few_groups.value.params["minimum"] == 2
    assert anova_few_groups.value.params["found"] == 1

    with pytest.raises(BlockInputError) as anova_few:
        GroupTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0], classes=["A", "A", "B"]),
            params(test="anova_oneway", group_by="classes"),
        )
    assert anova_few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert anova_few.value.params["reason"] == "too_few_samples"
    assert anova_few.value.params["group"] == "B"

    with pytest.raises(BlockInputError) as anova_zero:
        GroupTests().apply(
            make_dataset(y=[1.0, 1.0, 2.0, 2.0], classes=["A", "A", "B", "B"]),
            params(test="anova_oneway", group_by="classes"),
        )
    assert anova_zero.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert anova_zero.value.params["reason"] == "zero_variance"

    def twoway_dataset(y: list[float], a: list[str], b: list[str]) -> SpectralDataset:
        return make_dataset(
            y=y,
            classes=a,
            metadata={"b": np.array(b)},
        )

    def twoway_params(**extra: Any) -> GroupTestsParams:
        return params(
            test="anova_twoway",
            group_by="classes",
            factor_b_by="metadata",
            factor_b_column="b",
            **extra,
        )

    with pytest.raises(BlockInputError) as twoway_groups:
        GroupTests().apply(
            twoway_dataset(
                [1.0, 2.0, 3.0, 4.0],
                ["A", "A", "A", "A"],
                ["X", "Y", "X", "Y"],
            ),
            twoway_params(),
        )
    assert twoway_groups.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert twoway_groups.value.params["reason"] == "too_few_groups"
    assert twoway_groups.value.params["factor"] == "a"

    with pytest.raises(BlockInputError) as twoway_groups_b:
        GroupTests().apply(
            twoway_dataset(
                [1.0, 2.0, 3.0, 4.0],
                ["A", "A", "B", "B"],
                ["X", "X", "X", "X"],
            ),
            twoway_params(),
        )
    assert twoway_groups_b.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert twoway_groups_b.value.params["reason"] == "too_few_groups"
    assert twoway_groups_b.value.params["factor"] == "b"

    with pytest.raises(BlockInputError) as empty_cell:
        GroupTests().apply(
            twoway_dataset(
                [1.0, 2.0, 3.0, 4.0, 5.0],
                ["A", "A", "A", "B", "B"],
                ["X", "Y", "Y", "X", "X"],
            ),
            twoway_params(),
        )
    assert empty_cell.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert empty_cell.value.params["reason"] == "empty_cell"

    with pytest.raises(BlockInputError) as zero_df:
        GroupTests().apply(
            twoway_dataset(
                [1.0, 2.0, 3.0, 4.0],
                ["A", "A", "B", "B"],
                ["X", "Y", "X", "Y"],
            ),
            twoway_params(),
        )
    assert zero_df.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert zero_df.value.params["reason"] == "zero_df"

    with pytest.raises(BlockInputError) as twoway_zero:
        GroupTests().apply(
            twoway_dataset(
                [1.0, 1.0, 2.0, 2.0, 3.0, 3.0, 4.0, 4.0],
                ["A", "A", "A", "A", "B", "B", "B", "B"],
                ["X", "X", "Y", "Y", "X", "X", "Y", "Y"],
            ),
            twoway_params(),
        )
    assert twoway_zero.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert twoway_zero.value.params["reason"] == "zero_variance"

    with pytest.raises(BlockInputError) as no_y:
        GroupTests().apply(make_dataset(X=[1.0, 2.0]), params(test="ttest_1samp"))
    assert no_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_y.value.params["requirement"] == "y"

    with pytest.raises(BlockInputError) as no_classes:
        GroupTests().apply(
            make_dataset(y=[1.0, 2.0, 3.0, 4.0]),
            params(test="ttest_ind", group_by="classes"),
        )
    assert no_classes.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_classes.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as missing:
        GroupTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                metadata={"conc": np.array([1.0, np.nan, 3.0])},
            ),
            params(
                test="ttest_1samp",
                target="metadata",
                column="conc",
            ),
        )
    assert missing.value.code == BLOCK_MISSING_VALUES
    assert missing.value.params["port_id"] == "spectra"

    with pytest.raises(ParamError) as bad_meta:
        GroupTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0],
                metadata={"label": np.array(["a", "b", "c", "d"])},
            ),
            params(
                test="ttest_1samp",
                target="metadata",
                column="label",
            ),
        )
    assert bad_meta.value.code == BLOCK_PARAM_INVALID
    assert bad_meta.value.params["param_id"] == "column"

    with pytest.raises(ParamError) as bad_group_col:
        GroupTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0],
                metadata={"g": np.array(["a", "a", "b", "b"])},
            ),
            params(
                test="ttest_ind",
                group_by="metadata",
                group_column="missing",
            ),
        )
    assert bad_group_col.value.code == BLOCK_PARAM_INVALID
    assert bad_group_col.value.params["param_id"] == "group_column"

    with pytest.raises(ParamError) as bad_factor_b:
        GroupTests().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
                classes=["A", "A", "A", "B", "B", "B"],
                metadata={"b": np.array(["X", "Y", "X", "Y", "X", "Y"])},
            ),
            params(
                test="anova_twoway",
                group_by="classes",
                factor_b_by="metadata",
                factor_b_column="missing",
            ),
        )
    assert bad_factor_b.value.code == BLOCK_PARAM_INVALID
    assert bad_factor_b.value.params["param_id"] == "factor_b_column"


def test_paired_test_matches_replicate_ids_not_the_row_order() -> None:
    """Audit F01: sorting the table changed the statistic, with no warning."""
    y = np.array([1.0, 2.0, 4.0, 7.0, 1.5, 3.5, 4.2, 9.0])
    group = np.array(["before"] * 4 + ["after"] * 4)
    ids = [f"r{i}" for i in (0, 1, 2, 3, 0, 1, 2, 3)]
    expected: Any = cast(Any, sp_stats).ttest_rel(y[:4], y[4:])
    for order in (np.arange(8), np.array([0, 1, 2, 3, 6, 4, 7, 5])):
        data = make_dataset(
            y=y[order], metadata={"when": group[order]}, group_ids=[ids[i] for i in order]
        )
        out = GroupTests().apply(
            data, params(test="ttest_paired", group_by="metadata", group_column="when")
        )
        assert out["table"]["statistic"][0] == pytest.approx(expected.statistic, rel=1e-12)
        assert out["table"]["p_value"][0] == pytest.approx(expected.pvalue, rel=1e-12)
        assert out["results"].details["paired_by"] == "group_ids"


def test_paired_test_without_usable_replicate_ids_pairs_by_row_order() -> None:
    y = np.array([1.0, 2.0, 4.0, 7.0, 1.5, 3.5, 4.2, 9.0])
    when = {"when": np.array(["before"] * 4 + ["after"] * 4)}
    expected: Any = cast(Any, sp_stats).ttest_rel(y[:4], y[4:])
    chosen = params(test="ttest_paired", group_by="metadata", group_column="when")
    # none, repeated, not the same set, and an empty label, which names no replicate (audit R8)
    for ids in (None, list("aabbccdd"), list("abcdabce"), ["a", "b", "c", "", "b", "a", "c", ""]):
        out = GroupTests().apply(make_dataset(y=y, metadata=when, group_ids=ids), chosen)
        assert out["table"]["p_value"][0] == pytest.approx(expected.pvalue, rel=1e-12)
        assert out["results"].details["paired_by"] == "row_order"


@pytest.mark.parametrize(
    ("y", "groups", "extra"),
    [
        ([0.1] * 3, None, {"test": "ttest_1samp"}),
        ([0.1] * 3 + [0.3] * 3, "aaabbb", {"test": "ttest_ind"}),
        ([0.1] * 3 + [0.3] * 3, "aaabbb", {"test": "ttest_ind", "equal_var": True}),
        ([0.13, 0.55, 0.97, 0.23, 0.65, 1.07], "aaabbb", {"test": "ttest_paired"}),
        ([0.1] * 3 + [0.3] * 3 + [0.7] * 3, "aaabbbccc", {"test": "anova_oneway"}),
    ],
)
def test_constant_values_are_refused_whatever_the_rounding(
    y: list[float], groups: str | None, extra: dict[str, Any]
) -> None:
    """The mean of three 0.1 is not 0.1, so their SD is 1e-17, not 0: t was 1e16, p 1e-32."""
    ds = make_dataset(
        y=y,
        metadata=None if groups is None else {"g": np.array(list(groups))},
    )
    by = {} if groups is None else {"group_by": "metadata", "group_column": "g"}
    with pytest.raises(BlockInputError) as info:
        GroupTests().apply(ds, params(target="y", **by, **extra))
    assert info.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert info.value.params["reason"] == "zero_variance"


@pytest.mark.parametrize("scale", [1e-10, 1e-8, 1e6])
def test_two_way_anova_does_not_depend_on_the_unit(scale: float) -> None:
    """Band areas around 1e-8 were refused as constant."""
    y = np.random.default_rng(0).normal(size=24)
    metadata = {"a": np.repeat(["a", "b"], 12), "b": np.tile(np.repeat(["x", "y", "z"], 4), 2)}
    p = params(
        target="y", test="anova_twoway", group_by="metadata", group_column="a",
        factor_b_by="metadata", factor_b_column="b",
    )  # fmt: skip
    plain, scaled = (
        GroupTests().apply(make_dataset(y=y * s, metadata=metadata), p) for s in (1.0, scale)
    )
    for name, value in plain["results"].metrics.items():
        if name.startswith(("f_", "p_")):
            assert scaled["results"].metrics[name] == pytest.approx(value, rel=1e-9), name
