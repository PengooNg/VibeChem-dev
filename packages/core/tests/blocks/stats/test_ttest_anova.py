# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/stats/test_ttest_anova.py
"""Tests for ``stats.ttest`` and ``stats.anova`` (docs/METHODS.md#stats-group-tests)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, param_specs, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.blocks.stats.anova import Anova
from vibechem_core.blocks.stats.group_tests import GroupTests
from vibechem_core.blocks.stats.ttest import TTest
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

# R datasets::sleep (Student 1908) and datasets::PlantGrowth by group.
SLEEP_1 = [0.7, -1.6, -0.2, -1.2, -0.1, 3.4, 3.7, 0.8, 0.0, 2.0]
SLEEP_2 = [1.9, 0.8, 1.1, 0.1, -0.1, 4.4, 5.5, 1.6, 4.6, 3.4]
CTRL = [4.17, 5.58, 5.18, 6.11, 4.5, 4.61, 5.17, 4.53, 5.33, 5.14]
TRT1 = [4.81, 4.17, 4.41, 3.59, 5.87, 3.83, 6.03, 4.89, 4.32, 4.69]
TRT2 = [6.31, 5.12, 5.54, 5.5, 5.37, 5.29, 4.92, 6.15, 5.8, 5.26]


def dataset(*groups: list[float]) -> SpectralDataset:
    y = np.concatenate([np.asarray(group) for group in groups])
    n = y.size
    return SpectralDataset(
        np.column_stack([y, 2.0 * y]),
        Axis([1000.0, 1001.0], "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y[:, None],
        y_columns=("value",),
        y_units=("g",),
        classes=[f"g{i}" for i, group in enumerate(groups) for _ in group],
        class_column="cls",
        metadata={"half": np.array(["a", "b"] * (n // 2))},
    )


def run(block: type[Block], data: SpectralDataset, **values: Any) -> dict[str, Any]:
    return block().apply(data, parse_params(block.params_type, values))


@pytest.mark.parametrize(
    ("groups", "params", "low", "high", "source"),
    [
        (
            (SLEEP_1,),
            {"test": "ttest_1samp"},
            -0.5297804,
            2.0297804,
            "R t.test(sleep$extra[sleep$group == 1])",
        ),
        (
            (SLEEP_1, SLEEP_2),
            {"test": "ttest_paired"},
            -2.4598858,
            -0.7001142,
            "R t.test(extra ~ group, data = sleep, paired = TRUE)",
        ),
        (
            (CTRL, TRT1),
            {"test": "ttest_ind"},
            -0.2875162,
            1.0295162,
            "R t.test(weight ~ group, PlantGrowth ctrl/trt1)",
        ),
    ],
)
def test_ttest_confidence_interval_matches_r(
    groups: tuple[list[float], ...], params: dict[str, Any], low: float, high: float, source: str
) -> None:
    table = run(TTest, dataset(*groups), **params)["table"]
    for name, expected in (("ci_low", low), ("ci_high", high)):
        assert_reference(
            method=f"95 % confidence interval of {params['test']}, {name}",
            dataset=source,
            actual=float(table[name][0]),
            expected=expected,
            rtol=0.0,
            atol=5e-8,  # R prints seven decimals
            source=source,
        )


def test_ttest_mu_moves_the_statistic_but_not_the_interval() -> None:
    at_0 = run(TTest, dataset(SLEEP_1), test="ttest_1samp")["table"]
    at_mean = run(TTest, dataset(SLEEP_1), test="ttest_1samp", mu=0.75)["table"]
    assert_close(at_mean["statistic"], [0.0], rtol=0, atol=1e-12)
    assert_close(at_mean["ci_low"], at_0["ci_low"], rtol=1e-12, atol=0)


def test_ttest_open_end_of_a_one_sided_interval_is_blank() -> None:
    data = dataset(CTRL, TRT1)
    greater = run(TTest, data, alternative="greater")["table"]
    less = run(TTest, data, alternative="less")["table"]
    assert np.isfinite(greater["ci_low"][0])
    assert np.isnan(greater["ci_high"][0])
    assert np.isnan(less["ci_low"][0])
    assert np.isfinite(less["ci_high"][0])


def test_ttest_confidence_widens_the_interval_and_alpha_decides() -> None:
    data = dataset(SLEEP_1, SLEEP_2)  # p = 0.0028
    narrow = run(TTest, data, test="ttest_paired", confidence=0.8, alpha=0.05)["table"]
    wide = run(TTest, data, test="ttest_paired", confidence=0.99, alpha=0.001)["table"]
    assert wide["ci_low"][0] < narrow["ci_low"][0] < narrow["ci_high"][0] < wide["ci_high"][0]
    assert (narrow["reject_h0"][0], wide["reject_h0"][0]) == (True, False)


@pytest.mark.parametrize("target", [{"target": "y"}, {"target": "wavelength", "wavelength": 1001}])
@pytest.mark.parametrize(
    ("block", "params"),
    [
        (TTest, {"test": "ttest_ind", "equal_var": True}),
        (TTest, {"test": "ttest_paired", "alternative": "less"}),
        (Anova, {"test": "anova_oneway"}),
        (Anova, {"test": "anova_twoway", "factor_b_column": "half", "ss_type": 3}),
    ],
)
def test_new_blocks_give_the_numbers_of_group_tests(
    block: type[Block], params: dict[str, Any], target: dict[str, Any]
) -> None:
    data = dataset(CTRL, TRT1)
    new, old = (run(b, data, **params, **target) for b in (block, GroupTests))
    extra = ["ci_low", "ci_high"] if block is TTest else []
    assert list(new["table"]) == [*old["table"], *extra]
    for name, column in old["table"].items():
        np.testing.assert_array_equal(new["table"][name], column)
    assert new["results"].metrics == old["results"].metrics
    assert new["results"].details == old["results"].details


def test_anova_oneway_plantgrowth_reference() -> None:
    # R summary(aov(weight ~ group, PlantGrowth)): F = 4.846, df = 2, 27, p = 0.01591.
    out = run(Anova, dataset(CTRL, TRT1, TRT2))
    assert_reference(
        method="One-way ANOVA F",
        dataset="R datasets::PlantGrowth (n=30)",
        actual=float(out["table"]["f_value"][0]),
        expected=4.846,
        rtol=0.0,
        atol=5e-4,
        source="R summary(aov(weight ~ group, PlantGrowth)): F = 4.846, p = 0.0159",
    )
    assert out["table"]["df"].tolist() == [2, 27, 29]
    assert len(out["results"].details["tukey_hsd"]) == 3
    plain = run(Anova, dataset(CTRL, TRT1, TRT2), tukey_hsd=False)
    assert "tukey_hsd" not in plain["results"].details


def test_each_block_has_only_the_parameters_of_its_tests() -> None:
    ttest, anova, both = (
        {name for name, _ in param_specs(b.params_type)} for b in (TTest, Anova, GroupTests)
    )
    shared = {"test", "target", "column", "wavelength", "group_by", "group_column", "alpha"}
    assert ttest - shared == {"mu", "alternative", "equal_var", "confidence"}
    assert anova - shared == {"factor_b_by", "factor_b_column", "ss_type", "tukey_hsd"}
    assert (ttest | anova) - {"mu", "confidence"} == both - {"popmean"}


def test_tests_of_the_other_block_are_refused() -> None:
    for block, test in ((TTest, "anova_oneway"), (Anova, "ttest_ind")):
        with pytest.raises(ParamError) as caught:
            parse_params(block.params_type, {"test": test})
        assert caught.value.code == BLOCK_PARAM_INVALID


def test_errors_name_the_test() -> None:
    with pytest.raises(BlockInputError) as caught:
        run(TTest, dataset(CTRL, TRT1, TRT2))
    assert caught.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert caught.value.params["test"] == "ttest_ind"
    assert caught.value.params["reason"] == "wrong_group_count"


def test_group_tests_stays_registered_and_keeps_its_table() -> None:
    registry = default_registry()
    for block_id in ("stats.ttest", "stats.anova", "stats.group_tests"):
        assert registry.meta(block_id).block_class == "stats"
    table = run(GroupTests, dataset(CTRL, TRT1), test="ttest_ind")["table"]
    assert "ci_low" not in table
