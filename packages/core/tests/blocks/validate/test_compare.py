# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/validate/test_compare.py
"""Tests for ``validate.compare`` (T6.09b, METHODS.md#model-comparison)."""

from __future__ import annotations

import itertools
import warnings
from typing import Any, cast

import numpy as np
import pytest
import scipy.stats as sp_stats  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_INPUT_ROWS_MISMATCH,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.blocks.validate.compare import (
    ModelComparison,
    ModelComparisonParams,
    holm_bonferroni,
)
from vibechem_core.data import Results
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.testing import assert_close, assert_reference

_SP = cast(Any, sp_stats)


def _results(
    ids: list[str],
    y_true: list[float],
    y_pred: list[float],
    *,
    col: str = "y",
    y_unit: str | None = "%",
) -> Results:
    return Results(
        kind="cv",
        metrics={},
        y_unit=y_unit,
        predictions={
            "sample_id": np.asarray(ids, dtype=np.str_),
            f"y_true_{col}": np.asarray(y_true, dtype=np.float64),
            f"y_pred_{col}": np.asarray(y_pred, dtype=np.float64),
        },
    )


def _independent_voet_p(d: np.ndarray) -> float:
    n = int(d.size)
    t_obs = abs(float(np.mean(d)))
    eps = 1e-15 * max(1.0, t_obs)
    count = 0
    for signs in itertools.product((-1.0, 1.0), repeat=n):
        if abs(float(np.mean(np.asarray(signs) * d))) >= t_obs - eps:
            count += 1
    return count / (2**n)


def _independent_holm(p: list[float]) -> list[float]:
    k = len(p)
    order = sorted(range(k), key=lambda i: p[i])
    adj = [0.0] * k
    prev = 0.0
    for rank, idx in enumerate(order):
        value = min(1.0, max(prev, (k - rank) * p[idx]))
        adj[idx] = value
        prev = value
    return adj


def test_exact_enumeration_matches_reference_n5_and_n6() -> None:
    for n in (5, 6):
        ids = [f"s{i}" for i in range(n)]
        y_true = np.zeros(n)
        pred_a = np.array([0.2, 0.3, 0.4, 0.5, 0.6, 0.7][:n])
        pred_b = np.array([0.5, 0.1, 0.6, 0.2, 0.3, 0.4][:n])
        out = ModelComparison().apply(
            [
                _results(ids, y_true.tolist(), pred_a.tolist()),
                _results(ids, y_true.tolist(), pred_b.tolist()),
            ],
            ModelComparisonParams(y_column="y", n_perm=9999),
        )
        d = pred_a**2 - pred_b**2
        expected = _independent_voet_p(d)
        actual = float(out["table"]["voet_p_value"][0])
        assert_reference(
            method=f"van der Voet exact p (n={n})",
            dataset=f"hand enumeration of 2^{n} sign flips",
            actual=actual,
            expected=expected,
            rtol=0.0,
            atol=1e-15,
            source="Independent itertools.product enumeration of all sign vectors",
        )
        assert out["results"].details["randomisation_mode"] == "exact"
        assert out["results"].metrics["n_pairs"] == 1.0
        assert out["results"].metrics["n_samples"] == float(n)
        assert out["results"].metrics["min_voet_p"] == pytest.approx(actual, abs=1e-15)
        assert out["results"].metrics["n_models"] == 2.0
        assert out["results"].metrics["n_significant"] == float(
            bool(out["table"]["reject_voet"][0])
        )


def test_monte_carlo_deterministic_and_agrees_with_paired_ttest() -> None:
    n = 20
    rng = np.random.default_rng(123)
    y_true = np.linspace(1.0, 20.0, n)
    pred_a = y_true + rng.normal(scale=1.0, size=n)
    pred_b = y_true + rng.normal(scale=0.2, size=n)
    ids = [f"s{i}" for i in range(n)]
    results = [
        _results(ids, y_true.tolist(), pred_a.tolist()),
        _results(ids, y_true.tolist(), pred_b.tolist()),
    ]
    params = ModelComparisonParams(alpha=0.05, n_perm=2000, seed=42)
    first = ModelComparison().apply(results, params)
    second = ModelComparison().apply(results, params)
    for name in ("model_a", "model_b"):
        assert np.array_equal(first["table"][name], second["table"][name])
    for name in (
        "n_samples",
        "rmse_a",
        "rmse_b",
        "delta_rmse",
        "mean_sq_err_diff",
        "voet_p_value",
        "voet_p_adj",
        "ttest_stat",
        "ttest_p_value",
        "ttest_p_adj",
        "wilcoxon_stat",
        "wilcoxon_p_value",
        "wilcoxon_p_adj",
        "reject_voet",
    ):
        assert_close(first["table"][name], second["table"][name], rtol=0.0, atol=0.0)
    assert first["results"].details["randomisation_mode"] == "monte_carlo"
    assert first["results"].details["n_perm"] == 2000

    # Passing an explicit Generator with the same seed gives the same draw sequence.
    third = ModelComparison().apply(results, params, rng=np.random.default_rng(42))
    assert_close(
        first["table"]["voet_p_value"],
        third["table"]["voet_p_value"],
        rtol=0.0,
        atol=0.0,
    )

    table = first["table"]
    e2_a = (np.asarray(pred_a) - y_true) ** 2
    e2_b = (np.asarray(pred_b) - y_true) ** 2
    expected_t = _SP.ttest_rel(e2_a, e2_b)
    assert float(table["rmse_a"][0]) > float(table["rmse_b"][0])
    assert float(table["delta_rmse"][0]) > 0.0
    assert float(table["mean_sq_err_diff"][0]) > 0.0
    assert float(table["voet_p_value"][0]) < 0.05
    assert float(table["voet_p_value"][0]) >= 1.0 / (2000 + 1)
    assert_reference(
        method="model comparison paired t statistic",
        dataset="two synthetic models (n=20)",
        actual=float(table["ttest_stat"][0]),
        expected=float(expected_t.statistic),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.ttest_rel(e2_a, e2_b)",
    )
    assert_reference(
        method="model comparison paired t p-value",
        dataset="two synthetic models (n=20)",
        actual=float(table["ttest_p_value"][0]),
        expected=float(expected_t.pvalue),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.ttest_rel(e2_a, e2_b)",
    )

    identical = ModelComparison().apply([results[1], results[1]], params)
    ident = identical["table"]
    assert float(ident["voet_p_value"][0]) == 1.0
    assert float(ident["ttest_stat"][0]) == 0.0
    assert float(ident["ttest_p_value"][0]) == 1.0
    assert float(ident["wilcoxon_stat"][0]) == 0.0
    assert float(ident["wilcoxon_p_value"][0]) == 1.0
    assert bool(ident["reject_voet"][0]) is False


def test_holm_bonferroni_hand_calculated() -> None:
    # Raw p = [0.01, 0.04, 0.03], K = 3:
    # sorted raw 0.01 -> 3*0.01 = 0.03; 0.03 -> max(0.03, 2*0.03) = 0.06;
    # 0.04 -> max(0.06, 1*0.04) = 0.06.
    assert_close(
        holm_bonferroni([0.01, 0.04, 0.03]),
        [0.03, 0.06, 0.06],
        rtol=0.0,
        atol=1e-15,
    )
    # Monotone step-down and cap at 1.0.
    assert_close(holm_bonferroni([0.6, 0.7]), [1.0, 1.0], rtol=0.0, atol=1e-15)
    assert_close(holm_bonferroni([0.02, 0.03]), [0.04, 0.04], rtol=0.0, atol=1e-15)


def test_three_models_holm_adjustment_and_pairwise_table() -> None:
    n = 6
    ids = [f"s{i}" for i in range(n)]
    y_true = np.zeros(n)
    preds = [
        np.array([0.9, 0.2, 0.8, 0.1, 0.5, 0.7]),
        np.array([0.1, 0.2, 0.3, 0.2, 0.3, 0.2]),
        np.array([0.5, 0.5, 0.4, 0.4, 0.5, 0.4]),
    ]
    results = [_results(ids, y_true.tolist(), p.tolist()) for p in preds]
    out = ModelComparison().apply(results, ModelComparisonParams(n_perm=9999))
    table = out["table"]

    assert table["model_a"].tolist() == ["model_1", "model_1", "model_2"]
    assert table["model_b"].tolist() == ["model_2", "model_3", "model_3"]
    assert table["n_samples"].tolist() == [n, n, n]
    assert out["results"].metrics["n_pairs"] == 3.0

    e2 = [p**2 for p in preds]
    pair_indices = [(0, 1), (0, 2), (1, 2)]
    raw_voet = [_independent_voet_p(e2[i] - e2[j]) for i, j in pair_indices]
    assert_close(table["voet_p_value"], raw_voet, rtol=0.0, atol=1e-15)
    for prefix in ("voet", "ttest", "wilcoxon"):
        raw = table[f"{prefix}_p_value"].tolist()
        expected_adj = _independent_holm(raw)
        assert_close(table[f"{prefix}_p_adj"], expected_adj, rtol=0.0, atol=1e-15, name=prefix)
    assert table["reject_voet"].tolist() == [bool(p < 0.05) for p in table["voet_p_adj"].tolist()]


def test_sample_id_pairing_is_order_independent() -> None:
    ids = ["s0", "s1", "s2", "s3", "s4"]
    y_true = [1.0, 2.0, 3.0, 4.0, 5.0]
    pred_a = [1.1, 2.0, 2.9, 4.2, 4.8]
    pred_b = [1.0, 2.2, 2.8, 4.1, 5.1]
    aligned = ModelComparison().apply(
        [
            _results(ids, y_true, pred_a),
            _results(ids, y_true, pred_b),
        ],
        ModelComparisonParams(n_perm=9999),
    )
    shuffled_ids = [ids[i] for i in (4, 2, 0, 3, 1)]
    shuffled_y = [y_true[i] for i in (4, 2, 0, 3, 1)]
    shuffled_b = [pred_b[i] for i in (4, 2, 0, 3, 1)]
    shuffled = ModelComparison().apply(
        [
            _results(ids, y_true, pred_a),
            _results(shuffled_ids, shuffled_y, shuffled_b),
        ],
        ModelComparisonParams(n_perm=9999),
    )
    for name in (
        "rmse_a",
        "rmse_b",
        "delta_rmse",
        "mean_sq_err_diff",
        "voet_p_value",
        "ttest_stat",
        "ttest_p_value",
        "wilcoxon_stat",
        "wilcoxon_p_value",
    ):
        assert_close(
            aligned["table"][name],
            shuffled["table"][name],
            rtol=0.0,
            atol=1e-12,
            name=name,
        )


def test_partial_overlap_pairs_common_ids_and_warns() -> None:
    ids_a = ["s0", "s1", "s2", "s3", "s4"]
    ids_b = ["s2", "s3", "s4", "s5", "s6"]
    y_true_a = [1.0, 2.0, 3.0, 4.0, 5.0]
    y_true_b = [3.0, 4.0, 5.0, 6.0, 7.0]
    pred_a = [1.2, 2.1, 3.0, 4.1, 5.3]
    pred_b = [3.4, 4.2, 5.0, 6.1, 7.2]
    with pytest.warns(VibeChemWarning) as record:
        out = ModelComparison().apply(
            [
                _results(ids_a, y_true_a, pred_a),
                _results(ids_b, y_true_b, pred_b),
            ],
            ModelComparisonParams(n_perm=9999),
        )
    warning = cast(VibeChemWarning, record[0].message)
    assert warning.code == BLOCK_INPUT_ROWS_MISMATCH
    assert warning.params["port_id"] == "results"
    assert warning.params["n_common"] == 3
    assert warning.params["n_dropped"] == 4
    table = out["table"]
    assert table["n_samples"].tolist() == [3]
    e2_a = np.array([(3.0 - 3.0) ** 2, (4.1 - 4.0) ** 2, (5.3 - 5.0) ** 2])
    e2_b = np.array([(3.4 - 3.0) ** 2, (4.2 - 4.0) ** 2, (5.0 - 5.0) ** 2])
    assert float(table["rmse_a"][0]) == pytest.approx(float(np.sqrt(e2_a.mean())), abs=1e-12)
    assert float(table["rmse_b"][0]) == pytest.approx(float(np.sqrt(e2_b.mean())), abs=1e-12)
    assert float(table["mean_sq_err_diff"][0]) == pytest.approx(
        float(np.mean(e2_a - e2_b)), abs=1e-12
    )


def test_disjoint_or_too_small_overlap_raises() -> None:
    res_a = _results(["s0", "s1", "s2"], [1.0, 2.0, 3.0], [1.0, 2.0, 3.0])
    disjoint = _results(["s3", "s4", "s5"], [4.0, 5.0, 6.0], [4.0, 5.0, 6.0])
    with pytest.raises(BlockInputError) as exc:
        ModelComparison().apply([res_a, disjoint], ModelComparisonParams())
    assert exc.value.code == BLOCK_INPUT_ROWS_MISMATCH
    assert exc.value.params["n_common"] == 0
    assert exc.value.params["n_required"] == 3

    overlap_two = _results(["s1", "s2", "s3"], [2.0, 3.0, 4.0], [2.0, 3.0, 4.0])
    with pytest.raises(BlockInputError) as exc2:
        ModelComparison().apply([res_a, overlap_two], ModelComparisonParams())
    assert exc2.value.code == BLOCK_INPUT_ROWS_MISMATCH
    assert exc2.value.params["n_common"] == 2


def test_conflicting_y_true_on_common_ids_raises() -> None:
    ids = ["s0", "s1", "s2"]
    res_a = _results(ids, [1.0, 2.0, 3.0], [1.0, 2.0, 3.0])
    res_b = _results(ids, [1.0, 2.0, 3.1], [1.0, 2.0, 3.0])
    with pytest.raises(BlockInputError) as exc:
        ModelComparison().apply([res_a, res_b], ModelComparisonParams())
    assert exc.value.code == BLOCK_INPUT_ROWS_MISMATCH
    assert exc.value.params["port_id"] == "results"
    assert exc.value.params["other_port_id"] == "results"


def test_fewer_than_two_results_raises() -> None:
    res = _results(["s0", "s1", "s2"], [1.0, 2.0, 3.0], [1.0, 2.0, 3.0])
    for seq, found in (([], 0), ([res], 1)):
        with pytest.raises(BlockInputError) as exc:
            ModelComparison().apply(seq, ModelComparisonParams())
        assert exc.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
        assert exc.value.params["test"] == "model_comparison"
        assert exc.value.params["reason"] == "too_few_models"
        assert exc.value.params["minimum"] == 2
        assert exc.value.params["found"] == found


def test_repeated_cv_rows_average_squared_errors_per_sample_id() -> None:
    ids = ["s0", "s0", "s1", "s2", "s2", "s3"]
    y_true = [1.0, 1.0, 2.0, 3.0, 3.0, 4.0]
    pred_a = [1.1, 1.3, 2.0, 3.4, 3.0, 4.2]
    pred_b = [1.0, 1.2, 2.1, 3.0, 3.2, 4.0]
    out = ModelComparison().apply(
        [
            _results(ids, y_true, pred_a),
            _results(ids, y_true, pred_b),
        ],
        ModelComparisonParams(n_perm=9999),
    )
    table = out["table"]
    # Sample-level mean squared errors:
    # pred_a: s0 = mean(0.01, 0.09) = 0.05; s1 = 0; s2 = mean(0.16, 0) = 0.08; s3 = 0.04
    # pred_b: s0 = mean(0, 0.04) = 0.02; s1 = 0.01; s2 = mean(0, 0.04) = 0.02; s3 = 0
    e2_a = np.array([0.05, 0.0, 0.08, 0.04])
    e2_b = np.array([0.02, 0.01, 0.02, 0.0])
    assert table["n_samples"].tolist() == [4]
    assert float(table["rmse_a"][0]) == pytest.approx(float(np.sqrt(e2_a.mean())), abs=1e-12)
    assert float(table["rmse_b"][0]) == pytest.approx(float(np.sqrt(e2_b.mean())), abs=1e-12)
    assert float(table["mean_sq_err_diff"][0]) == pytest.approx(
        float(np.mean(e2_a - e2_b)), abs=1e-12
    )
    assert float(table["delta_rmse"][0]) == pytest.approx(
        float(np.sqrt(e2_a.mean()) - np.sqrt(e2_b.mean())), abs=1e-12
    )


def test_non_regression_or_non_finite_inputs_raise() -> None:
    regression = _results(["a", "b", "c"], [1.0, 2.0, 3.0], [1.0, 2.0, 3.0])
    classification = Results(
        kind="test_set",
        metrics={},
        predictions={
            "sample_id": np.array(["a", "b", "c"], dtype=np.str_),
            "class_true": np.array(["x", "y", "x"], dtype=np.str_),
            "class_pred": np.array(["x", "x", "x"], dtype=np.str_),
        },
    )
    with pytest.raises(BlockInputError) as exc:
        ModelComparison().apply([regression, classification], ModelComparisonParams())
    assert exc.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert exc.value.params["requirement"] == "regression_predictions"

    with pytest.raises(BlockInputError) as exc2:
        ModelComparison().apply([regression, regression], ModelComparisonParams(y_column="missing"))
    assert exc2.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert exc2.value.params["requirement"] == "y_column"
    assert exc2.value.params["column"] == "missing"

    nan_res = _results(["a", "b", "c"], [1.0, float("nan"), 3.0], [1.0, 2.0, 3.0])
    with pytest.raises(BlockInputError) as exc3:
        ModelComparison().apply([regression, nan_res], ModelComparisonParams())
    assert exc3.value.code == BLOCK_MISSING_VALUES
    assert exc3.value.params["port_id"] == "results"


def test_replicate_spectra_count_once() -> None:
    """Audit F18: copies of the same rows made two models look clearly different."""
    rng = np.random.default_rng(4)
    a, b = rng.normal(size=7), rng.normal(size=7)
    ids = [f"g{i}" for i in range(7)]
    once = [_results(ids, [0.0] * 7, list(e)) for e in (a, b)]
    copies = [f"{g}_{k}" for g in ids for k in range(3)]
    thrice = [_results(copies, [0.0] * 21, list(np.repeat(e, 3))) for e in (a, b)]
    units = {c: c.partition("_")[0] for c in copies}
    params = ModelComparisonParams()
    [want] = ModelComparison().apply(once, params)["results"].details["pairs"]
    [got] = ModelComparison().apply(thrice, params, units=[units] * 2)["results"].details["pairs"]
    for name in ("voet_p_value", "ttest_p_value", "wilcoxon_p_value", "rmse_a", "rmse_b"):
        assert got[name] == pytest.approx(want[name], rel=1e-9), name

    with pytest.raises(BlockInputError) as two:
        ModelComparison().apply(
            thrice, params, units=[{c: "x" if c[1] < "3" else "y" for c in copies}] * 2
        )
    assert two.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES


def test_replicates_are_averaged_only_when_every_result_names_the_same() -> None:
    """Audit F18: never a wrong merge, and ``details`` says what was done."""
    rng = np.random.default_rng(5)
    ids = [f"s{i}" for i in range(9)]
    models = [_results(ids, [0.0] * 9, list(rng.normal(size=9))) for _ in range(2)]
    units = {s: f"r{i // 3}" for i, s in enumerate(ids)}
    unnamed = {k: v for k, v in units.items() if k != "s8"}

    def details(*given: dict[str, str] | None) -> dict[str, Any]:
        """The details; they say ``mismatch`` exactly when the block warns."""
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            out = ModelComparison().apply(models, ModelComparisonParams(), units=given or None)
        found = dict(out["results"].details)
        told = [(w.message.code, w.message.params) for w in caught if isinstance(w.message, VibeChemWarning)]  # fmt: skip
        want = [("VALIDATION_REPLICATES_MISMATCH", {"port_id": "results", "n_samples": 9})]
        assert told == (want if found["replicates"] == "mismatch" else [])
        return found

    plain = details()
    assert (plain["replicates"], plain["n_replicates"]) == ("none", None)
    assert details(None, None) == plain
    same = details(units, units)
    assert (same["replicates"], same["n_replicates"], same["n_samples"]) == ("averaged", 3, 9)
    assert same["pairs"] != plain["pairs"]
    for given in (
        (units, None),
        (units, {**units, "s0": "r1"}),
        (units, unnamed),
        (unnamed, unnamed),
    ):
        assert details(*given) == {**plain, "replicates": "mismatch"}


@pytest.mark.parametrize("replicates", [False, True])
@pytest.mark.parametrize("scale", [1e-3, 1.0, 1e6])
def test_differences_of_rounding_size_are_no_differences(scale: float, replicates: bool) -> None:
    """Audit F29: the same predictions computed in two ways gave a t-test p-value of 0.048."""
    y = np.linspace(1.0, 9.37, 12) * scale
    ids = [f"s{i}" for i in range(12)]
    units = [{s: f"g{i // 3}" for i, s in enumerate(ids)}] * 2 if replicates else None
    error = 0.1 * scale

    def pair(a: np.ndarray, b: np.ndarray) -> dict[str, Any]:
        models = [_results(ids, list(y), list(e)) for e in (a, b)]
        out = ModelComparison().apply(models, ModelComparisonParams(), units=units)
        return dict(out["results"].details["pairs"][0])

    for other in ((y * 3.0 + 3.0 * error) / 3.0, y - error):
        same = pair(y + error, other)
        assert same["mean_sq_err_diff"] == 0.0
        assert (same["ttest_stat"], same["ttest_p_value"]) == (0.0, 1.0)
        assert (same["wilcoxon_stat"], same["wilcoxon_p_value"]) == (0.0, 1.0)
        assert same["voet_p_value"] == 1.0
    # a constant difference that is not zero: t is infinite (METHODS.md#model-comparison)
    apart = pair(y + 2.0 * error, y + error)
    assert (apart["ttest_stat"], apart["ttest_p_value"]) == (None, 0.0)
    assert apart["mean_sq_err_diff"] == pytest.approx(3.0 * error**2, rel=1e-6)


def test_the_rmses_are_those_of_the_test() -> None:
    """Audit R2: with one replicate of 40 spectra, A was better over all rows and B in the test,
    so ``delta_rmse`` and ``reject_voet`` together said the opposite of the test."""
    rng = np.random.default_rng(0)
    sizes = [40] + [2] * 11
    groups = [f"r{i}" for i, size in enumerate(sizes) for _ in range(size)]
    ids = [f"s{i}" for i in range(len(groups))]
    big = np.array(groups) == "r0"
    noise = rng.normal(scale=0.02, size=(2, big.size))
    a, b = np.where(big, 0.9, 1.0) + noise[0], np.where(big, 1.05, 0.8) + noise[1]
    assert np.mean(a**2) < np.mean(b**2)
    models = [_results(ids, [0.0] * big.size, list(e)) for e in (a, b)]
    units = dict(zip(ids, groups, strict=True))
    out = ModelComparison().apply(models, ModelComparisonParams(), units=[units] * 2)
    [pair] = out["results"].details["pairs"]
    at = [(sum(sizes[:i]), sum(sizes[: i + 1])) for i in range(12)]
    squares = [[float(v) ** 2 for v in e.tolist()] for e in (a, b)]
    means = [sum(sum(s[lo:hi]) / (hi - lo) for lo, hi in at) / 12 for s in squares]
    assert pair["reject_voet"]
    assert pair["mean_sq_err_diff"] > 0.0
    assert pair["delta_rmse"] > 0.0
    assert (pair["rmse_a"], pair["rmse_b"]) == pytest.approx(tuple(np.sqrt(means)), rel=1e-12)


@pytest.mark.parametrize("n", [10, 40])  # exact and Monte Carlo
def test_the_p_values_do_not_depend_on_the_unit_of_y(n: int) -> None:
    """Audit F33: a concentration in mol/L instead of umol/L turned p = 0.002 into 1."""
    rng = np.random.default_rng(5)
    ids = [f"s{i}" for i in range(n)]
    y, a, b = rng.normal(10.0, 2.0, n), rng.normal(0.0, 0.1, n), rng.normal(0.0, 1.0, n)
    found: list[dict[str, Any]] = []
    for scale in (1.0, 1e-6, 1e-8, 1e6):
        results = [_results(ids, list(y * scale), list((y + e) * scale)) for e in (a, b)]
        found.append(ModelComparison().apply(results, ModelComparisonParams(n_perm=999))["table"])
    assert found[0]["voet_p_value"][0] < 0.05
    for table in found[1:]:
        for name in ("voet_p_value", "ttest_p_value", "wilcoxon_p_value"):
            assert table[name][0] == pytest.approx(found[0][name][0], rel=1e-6), name
