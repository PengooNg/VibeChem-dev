# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/group_tests.py
"""
Block:          Parametric group tests (t-tests and ANOVA)
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> table   : Table
                out -> results : Results
Reference:      Student (1908); Welch (1947); Tukey (1949); Virtanen et al. (2020),
                Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#stats-group-tests
Implementation: wraps ``scipy.stats`` t-tests, ``f_oneway`` and ``tukey_hsd``; two-way
                ANOVA is own NumPy OLS with ``scipy.stats.f.sf`` (no statsmodels)
Fitted:         No (hypothesis tests on the selected input series)
Reviewer:       Quan

Supports one-sample, independent (Welch or Student) and paired t-tests, one-way
ANOVA with optional Tukey HSD, and two-way ANOVA with Type I, II or III sums of
squares using sum-to-zero contrast coding and optional Tukey HSD per factor.
Insufficient, constant or degenerate designs raise
``BLOCK_STATS_INSUFFICIENT_SAMPLES``; only the ANOVA residual/total rows carry
blank (NaN) F and p columns.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.stats._common import (
    extract_group_labels,
    extract_numeric_series,
    finite_or_raise,
    group_indices,
    insufficient,
    pair_rows,
)
from vibechem_core.data import Results, SpectralDataset

TESTS = (
    "ttest_1samp",
    "ttest_ind",
    "ttest_paired",
    "anova_oneway",
    "anova_twoway",
)
TARGETS = ("y", "metadata", "wavelength")
GROUPINGS = ("classes", "group_ids", "metadata")
ALTERNATIVES = ("two-sided", "less", "greater")


@dataclass(frozen=True)
class GroupTestsParams:
    test: str = Param("ttest_ind", choices=TESTS, essential=True, control="segmented", preview=True)
    target: str = Param("y", choices=TARGETS, essential=True, control="segmented", preview=True)
    column: str = Param(
        "",
        visible_if=("target", ("y", "metadata")),
        essential=True,
        control="column_picker",
        preview=True,
    )
    wavelength: float = Param(
        0.0, visible_if=("target", ("wavelength",)), essential=True, preview=True
    )
    group_by: str = Param(
        "classes",
        choices=GROUPINGS,
        visible_if=("test", ("ttest_ind", "ttest_paired", "anova_oneway", "anova_twoway")),
        essential=True,
        control="segmented",
        preview=True,
    )
    group_column: str = Param(
        "",
        visible_if=("group_by", ("metadata",)),
        essential=True,
        control="column_picker",
        preview=True,
    )
    factor_b_by: str = Param(
        "metadata",
        choices=GROUPINGS,
        visible_if=("test", ("anova_twoway",)),
        essential=True,
        control="segmented",
        preview=True,
    )
    factor_b_column: str = Param(
        "",
        visible_if=("test", ("anova_twoway",)),
        essential=True,
        control="column_picker",
        preview=True,
    )
    popmean: float = Param(0.0, visible_if=("test", ("ttest_1samp",)), essential=True, preview=True)
    equal_var: bool = Param(False, visible_if=("test", ("ttest_ind",)), preview=True)
    alternative: str = Param(
        "two-sided",
        choices=ALTERNATIVES,
        visible_if=("test", ("ttest_1samp", "ttest_ind", "ttest_paired")),
        preview=True,
    )
    ss_type: int = Param(
        2,
        choices=(1, 2, 3),
        visible_if=("test", ("anova_twoway",)),
        control="segmented",
        preview=True,
    )
    tukey_hsd: bool = Param(
        True, visible_if=("test", ("anova_oneway", "anova_twoway")), preview=True
    )
    alpha: float = Param(0.05, min=0.0001, max=0.5, control="slider", preview=True)


def _deviation_contrast(codes: NDArray[np.intp], n_levels: int) -> NDArray[np.float64]:
    """Sum-to-zero (deviation) contrast matrix with the last level as reference."""
    X = np.zeros((codes.size, n_levels - 1), dtype=np.float64)
    for col in range(n_levels - 1):
        X[codes == col, col] = 1.0
    X[codes == n_levels - 1, :] = -1.0
    return X


def _rss(X: NDArray[np.float64], y: NDArray[np.float64]) -> float:
    """Residual sum of squares of ordinary least squares of ``y`` on ``X``."""
    coef, *_ = np.linalg.lstsq(X, y, rcond=None)
    residual = y - X @ coef
    return float(np.sum(residual**2))


def _tukey_rows(
    names: list[str],
    arrays: list[NDArray[np.float64]],
    alpha: float,
    *,
    test: str,
) -> list[dict[str, str | float | bool]]:
    """All pairwise Tukey HSD comparisons in first-appearance order."""
    from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    result = cast(Any, sp_stats).tukey_hsd(*arrays)
    interval = result.confidence_interval(confidence_level=1.0 - alpha)
    rows: list[dict[str, str | float | bool]] = []
    for i in range(len(arrays)):
        for j in range(i + 1, len(arrays)):
            mean_diff = float(np.mean(arrays[i]) - np.mean(arrays[j]))
            statistic = float(result.statistic[i, j])
            p_value = float(result.pvalue[i, j])
            ci_low = float(interval.low[i, j])
            ci_high = float(interval.high[i, j])
            if not all(math.isfinite(v) for v in (mean_diff, statistic, p_value, ci_low, ci_high)):
                raise insufficient(test, "zero_variance")
            rows.append(
                {
                    "group_a": names[i],
                    "group_b": names[j],
                    "mean_diff": mean_diff,
                    "statistic": statistic,
                    "p_value": p_value,
                    "ci_low": ci_low,
                    "ci_high": ci_high,
                    "reject_h0": bool(p_value < alpha),
                }
            )
    return rows


def _levels_codes(
    labels: list[str], *, test: str, factor: str
) -> tuple[list[str], NDArray[np.intp]]:
    """Factor levels in first-appearance order and per-row level codes."""
    levels = list(dict.fromkeys(labels))
    if len(levels) < 2:
        raise insufficient(test, "too_few_groups", minimum=2, found=len(levels), factor=factor)
    position = {label: i for i, label in enumerate(levels)}
    codes = np.array([position[label] for label in labels], dtype=np.intp)
    return levels, codes


def _interval(result: Any, confidence: float | None) -> dict[str, NDArray[Any]]:
    """Columns ``ci_low`` and ``ci_high`` of a SciPy t-test result; an open end is blank (NaN)."""
    if confidence is None:
        return {}
    interval = result.confidence_interval(confidence_level=confidence)
    ends = {"ci_low": float(interval.low), "ci_high": float(interval.high)}
    return {
        name: np.array([end if math.isfinite(end) else math.nan], dtype=np.float64)
        for name, end in ends.items()
    }


class GroupTests(Block):
    block_id = "stats.group_tests"
    version = "1.1.1"  # refuses constant data whatever the rounding
    icon = "glyph-stats-group-tests"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = GroupTestsParams

    def apply(self, spectra: SpectralDataset, params: GroupTestsParams) -> dict[str, Any]:
        return self.compute(spectra, params)

    def compute(
        self, spectra: SpectralDataset, params: GroupTestsParams, confidence: float | None = None
    ) -> dict[str, Any]:
        """The test ``params.test``; ``stats.ttest`` and ``stats.anova`` run it too.

        ``confidence`` adds the confidence interval of a t-test to its table.
        """
        # Step 1: Resolve the numeric series
        values, col_name, unit = extract_numeric_series(
            spectra, params.target, params.column, params.wavelength
        )
        if params.test == "ttest_1samp":
            return self._ttest_1samp(values, col_name, unit, params, confidence)
        if params.test in ("ttest_ind", "ttest_paired"):
            return self._ttest_two(spectra, values, col_name, unit, params, confidence)
        if params.test == "anova_oneway":
            return self._anova_oneway(spectra, values, col_name, unit, params)
        return self._anova_twoway(spectra, values, col_name, unit, params)

    def _ttest_1samp(
        self,
        values: NDArray[np.float64],
        col_name: str,
        unit: str | None,
        params: GroupTestsParams,
        confidence: float | None,
    ) -> dict[str, Any]:
        # Step 2: One-sample t-test against popmean
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        n = int(values.size)
        if n < 2:
            raise insufficient("ttest_1samp", "too_few_samples", minimum=2, found=n)
        if float(np.ptp(values)) == 0.0:  # a rounded mean leaves an SD > 0
            raise insufficient("ttest_1samp", "zero_variance")
        result = cast(Any, sp_stats).ttest_1samp(
            values, popmean=params.popmean, alternative=params.alternative
        )
        statistic = float(result.statistic)
        p_value = float(result.pvalue)
        statistic, p_value = finite_or_raise("ttest_1samp", statistic, p_value)
        df = float(n - 1)
        reject = bool(p_value < params.alpha)
        table: dict[str, NDArray[Any]] = {
            "test": np.array(["ttest_1samp"], dtype=np.str_),
            "n": np.array([n], dtype=np.int64),
            "df": np.array([df], dtype=np.float64),
            "statistic": np.array([statistic], dtype=np.float64),
            "p_value": np.array([p_value], dtype=np.float64),
            "reject_h0": np.array([reject], dtype=np.bool_),
            **_interval(result, confidence),
        }
        results = Results(
            kind="statistics",
            metrics={
                "statistic": statistic,
                "p_value": p_value,
                "df": df,
                "n": float(n),
            },
            y_unit=unit,
            details={
                "test": "ttest_1samp",
                "alternative": params.alternative,
                "popmean": float(params.popmean),
                "alpha": float(params.alpha),
                "target": col_name,
                "n": n,
            },
        )
        return {"table": table, "results": results}

    def _ttest_two(
        self,
        spectra: SpectralDataset,
        values: NDArray[np.float64],
        col_name: str,
        unit: str | None,
        params: GroupTestsParams,
        confidence: float | None,
    ) -> dict[str, Any]:
        # Step 3: Independent or paired t-test on exactly two groups
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        test = params.test
        labels = extract_group_labels(spectra, params.group_by, params.group_column)
        groups = group_indices(labels)
        if len(groups) != 2:
            raise insufficient(test, "wrong_group_count", expected=2, found=len(groups))
        (label_a, idx_a), (label_b, idx_b) = groups
        group_a = values[idx_a]
        group_b = values[idx_b]
        n_a, n_b = int(group_a.size), int(group_b.size)

        if test == "ttest_ind":
            if n_a < 2:
                raise insufficient(test, "too_few_samples", minimum=2, found=n_a, group=label_a)
            if n_b < 2:
                raise insufficient(test, "too_few_samples", minimum=2, found=n_b, group=label_b)
            var_a = float(np.var(group_a, ddof=1))
            var_b = float(np.var(group_b, ddof=1))
            if float(np.ptp(group_a)) == 0.0 and float(np.ptp(group_b)) == 0.0:
                raise insufficient(test, "zero_variance")
            result = cast(Any, sp_stats).ttest_ind(
                group_a,
                group_b,
                equal_var=params.equal_var,
                alternative=params.alternative,
            )
            statistic = float(result.statistic)
            p_value = float(result.pvalue)
            statistic, p_value = finite_or_raise(test, statistic, p_value)
            if params.equal_var:
                df = float(n_a + n_b - 2)
            else:
                term_a = var_a / n_a
                term_b = var_b / n_b
                denom = term_a**2 / (n_a - 1) + term_b**2 / (n_b - 1)
                df = (term_a + term_b) ** 2 / denom if denom > 0.0 else float(n_a + n_b - 2)
            reject = bool(p_value < params.alpha)
            table: dict[str, NDArray[Any]] = {
                "test": np.array([test], dtype=np.str_),
                "group_a": np.array([label_a], dtype=np.str_),
                "group_b": np.array([label_b], dtype=np.str_),
                "n_a": np.array([n_a], dtype=np.int64),
                "n_b": np.array([n_b], dtype=np.int64),
                "df": np.array([df], dtype=np.float64),
                "statistic": np.array([statistic], dtype=np.float64),
                "p_value": np.array([p_value], dtype=np.float64),
                "reject_h0": np.array([reject], dtype=np.bool_),
                **_interval(result, confidence),
            }
            details: dict[str, Any] = {
                "test": test,
                "equal_var": bool(params.equal_var),
                "alternative": params.alternative,
                "alpha": float(params.alpha),
                "target": col_name,
                "group_a": label_a,
                "group_b": label_b,
                "n_a": n_a,
                "n_b": n_b,
            }
            results = Results(
                kind="statistics",
                metrics={
                    "statistic": statistic,
                    "p_value": p_value,
                    "df": df,
                    "n": float(n_a + n_b),
                },
                y_unit=unit,
                details=details,
            )
            return {"table": table, "results": results}

        # Paired t-test
        if n_a != n_b:
            raise insufficient(test, "unequal_pair_lengths", n_a=n_a, n_b=n_b)
        if n_a < 2:
            raise insufficient(test, "too_few_samples", minimum=2, found=n_a)
        idx_a, idx_b, paired_by = pair_rows(spectra, idx_a, idx_b)
        group_a, group_b = values[idx_a], values[idx_b]
        differences = group_a - group_b
        # Equal differences differ by the rounding of the subtraction.
        size = float(np.max(np.abs(values[np.concatenate([idx_a, idx_b])])))
        if float(np.ptp(differences)) <= 4.0 * float(np.finfo(np.float64).eps) * size:
            raise insufficient(test, "zero_variance")
        result = cast(Any, sp_stats).ttest_rel(group_a, group_b, alternative=params.alternative)
        statistic = float(result.statistic)
        p_value = float(result.pvalue)
        statistic, p_value = finite_or_raise(test, statistic, p_value)
        df = float(n_a - 1)
        reject = bool(p_value < params.alpha)
        table = {
            "test": np.array([test], dtype=np.str_),
            "group_a": np.array([label_a], dtype=np.str_),
            "group_b": np.array([label_b], dtype=np.str_),
            "n_pairs": np.array([n_a], dtype=np.int64),
            "df": np.array([df], dtype=np.float64),
            "statistic": np.array([statistic], dtype=np.float64),
            "p_value": np.array([p_value], dtype=np.float64),
            "reject_h0": np.array([reject], dtype=np.bool_),
            **_interval(result, confidence),
        }
        results = Results(
            kind="statistics",
            metrics={
                "statistic": statistic,
                "p_value": p_value,
                "df": df,
                "n": float(n_a),
            },
            y_unit=unit,
            details={
                "test": test,
                "alternative": params.alternative,
                "alpha": float(params.alpha),
                "target": col_name,
                "paired_by": paired_by,
                "group_a": label_a,
                "group_b": label_b,
                "n_pairs": n_a,
                "mean_diff": float(np.mean(differences)),
            },
        )
        return {"table": table, "results": results}

    def _anova_oneway(
        self,
        spectra: SpectralDataset,
        values: NDArray[np.float64],
        col_name: str,
        unit: str | None,
        params: GroupTestsParams,
    ) -> dict[str, Any]:
        # Step 4: Validate groups and compute one-way ANOVA sums of squares
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        test = "anova_oneway"
        labels = extract_group_labels(spectra, params.group_by, params.group_column)
        groups = group_indices(labels)
        if len(groups) < 2:
            raise insufficient(test, "too_few_groups", minimum=2, found=len(groups))
        names: list[str] = []
        arrays: list[NDArray[np.float64]] = []
        for label, idx in groups:
            vals = values[idx]
            if int(vals.size) < 2:
                raise insufficient(
                    test,
                    "too_few_samples",
                    minimum=2,
                    found=int(vals.size),
                    group=label,
                )
            names.append(label)
            arrays.append(vals)
        k = len(arrays)
        n_total = int(values.size)
        grand_mean = float(np.mean(values))
        ss_between = float(
            sum(arr.size * (float(np.mean(arr)) - grand_mean) ** 2 for arr in arrays)
        )
        ss_within = float(sum(float(np.sum((arr - float(np.mean(arr))) ** 2)) for arr in arrays))
        ss_total = float(np.sum((values - grand_mean) ** 2))
        if ss_within <= 0.0 or all(float(np.ptp(arr)) == 0.0 for arr in arrays):
            raise insufficient(test, "zero_variance")
        df_between = k - 1
        df_within = n_total - k
        df_total = n_total - 1
        ms_between = ss_between / df_between
        ms_within = ss_within / df_within

        # Step 5: F statistic and p-value (matching scipy.stats.f_oneway)
        result = cast(Any, sp_stats).f_oneway(*arrays)
        f_value = float(result.statistic)
        p_value = float(result.pvalue)
        f_value, p_value = finite_or_raise(test, f_value, p_value)
        reject = bool(p_value < params.alpha)

        table: dict[str, NDArray[Any]] = {
            "source": np.array(["between", "within", "total"], dtype=np.str_),
            "ss": np.array([ss_between, ss_within, ss_total], dtype=np.float64),
            "df": np.array([df_between, df_within, df_total], dtype=np.int64),
            "ms": np.array([ms_between, ms_within, float("nan")], dtype=np.float64),
            "f_value": np.array([f_value, float("nan"), float("nan")], dtype=np.float64),
            "p_value": np.array([p_value, float("nan"), float("nan")], dtype=np.float64),
        }
        details: dict[str, Any] = {
            "test": test,
            "alpha": float(params.alpha),
            "target": col_name,
            "groups": names,
            "n_total": n_total,
            "reject_h0": reject,
        }
        # Step 6: Optional Tukey HSD across all group pairs
        if params.tukey_hsd:
            details["tukey_hsd"] = _tukey_rows(names, arrays, params.alpha, test=test)
        results = Results(
            kind="statistics",
            metrics={
                "f_value": f_value,
                "p_value": p_value,
                "df_between": float(df_between),
                "df_within": float(df_within),
                "n_groups": float(k),
            },
            y_unit=unit,
            details=details,
        )
        return {"table": table, "results": results}

    def _anova_twoway(
        self,
        spectra: SpectralDataset,
        values: NDArray[np.float64],
        col_name: str,
        unit: str | None,
        params: GroupTestsParams,
    ) -> dict[str, Any]:
        # Step 7: Resolve both factors and validate the design
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        test = "anova_twoway"
        labels_a = extract_group_labels(spectra, params.group_by, params.group_column)
        labels_b = extract_group_labels(
            spectra,
            params.factor_b_by,
            params.factor_b_column,
            param_id="factor_b_column",
        )
        levels_a, codes_a = _levels_codes(labels_a, test=test, factor="a")
        levels_b, codes_b = _levels_codes(labels_b, test=test, factor="b")
        a, b = len(levels_a), len(levels_b)
        n_total = int(values.size)

        # Step 8: Require every (A, B) cell to be non-empty and residual df >= 1
        counts = np.zeros((a, b), dtype=np.int64)
        for code_a, code_b in zip(codes_a.tolist(), codes_b.tolist(), strict=True):
            counts[code_a, code_b] += 1
        if bool((counts == 0).any()):
            empty = np.argwhere(counts == 0)[0]
            raise insufficient(
                test,
                "empty_cell",
                factor_a=levels_a[int(empty[0])],
                factor_b=levels_b[int(empty[1])],
            )
        df_resid = n_total - a * b
        if df_resid < 1:
            raise insufficient(
                test, "zero_df", df_resid=int(df_resid), n_total=n_total, cells=a * b
            )

        # Step 9: Sum-to-zero design matrices and residual sum of squares
        X_0 = np.ones((n_total, 1), dtype=np.float64)
        X_A = _deviation_contrast(codes_a, a)
        X_B = _deviation_contrast(codes_b, b)
        X_AB = np.column_stack([X_A[:, i] * X_B[:, j] for i in range(a - 1) for j in range(b - 1)])
        X_full = np.hstack([X_0, X_A, X_B, X_AB])
        X_A_only = np.hstack([X_0, X_A])
        X_B_only = np.hstack([X_0, X_B])
        X_AB_main = np.hstack([X_0, X_A, X_B])
        ss_resid = _rss(X_full, values)
        ss_total = float(np.sum((values - float(np.mean(values))) ** 2))
        # The full model fits every cell mean: constant cells leave only rounding in the RSS.
        cells = codes_a * b + codes_b
        if ss_resid <= 0.0 or all(float(np.ptp(values[cells == c])) == 0.0 for c in set(cells)):
            raise insufficient(test, "zero_variance")

        # Step 10: Type I, II or III sums of squares (clamped at zero for rounding)
        if params.ss_type == 1:
            ss_a = _rss(X_0, values) - _rss(X_A_only, values)
            ss_b = _rss(X_A_only, values) - _rss(X_AB_main, values)
            ss_ab = _rss(X_AB_main, values) - ss_resid
        elif params.ss_type == 2:
            ss_a = _rss(X_B_only, values) - _rss(X_AB_main, values)
            ss_b = _rss(X_A_only, values) - _rss(X_AB_main, values)
            ss_ab = _rss(X_AB_main, values) - ss_resid
        else:
            ss_a = _rss(np.hstack([X_0, X_B, X_AB]), values) - ss_resid
            ss_b = _rss(np.hstack([X_0, X_A, X_AB]), values) - ss_resid
            ss_ab = _rss(X_AB_main, values) - ss_resid
        ss_a = max(0.0, float(ss_a))
        ss_b = max(0.0, float(ss_b))
        ss_ab = max(0.0, float(ss_ab))

        df_a = a - 1
        df_b = b - 1
        df_ab = (a - 1) * (b - 1)
        df_total = n_total - 1
        ms_resid = ss_resid / df_resid
        ms_a = ss_a / df_a
        ms_b = ss_b / df_b
        ms_ab = ss_ab / df_ab
        f_a = ms_a / ms_resid
        f_b = ms_b / ms_resid
        f_ab = ms_ab / ms_resid
        f_dist = cast(Any, sp_stats).f
        p_a = float(f_dist.sf(f_a, df_a, df_resid))
        p_b = float(f_dist.sf(f_b, df_b, df_resid))
        p_ab = float(f_dist.sf(f_ab, df_ab, df_resid))
        f_a, p_a = finite_or_raise(test, f_a, p_a)
        f_b, p_b = finite_or_raise(test, f_b, p_b)
        f_ab, p_ab = finite_or_raise(test, f_ab, p_ab)

        # Step 11: ANOVA table rows (residual and total have blank F/p by convention)
        nan = float("nan")
        table: dict[str, NDArray[Any]] = {
            "source": np.array(
                ["factor_a", "factor_b", "interaction", "residual", "total"],
                dtype=np.str_,
            ),
            "ss": np.array([ss_a, ss_b, ss_ab, ss_resid, ss_total], dtype=np.float64),
            "df": np.array([df_a, df_b, df_ab, df_resid, df_total], dtype=np.int64),
            "ms": np.array([ms_a, ms_b, ms_ab, ms_resid, nan], dtype=np.float64),
            "f_value": np.array([f_a, f_b, f_ab, nan, nan], dtype=np.float64),
            "p_value": np.array([p_a, p_b, p_ab, nan, nan], dtype=np.float64),
        }

        # Step 12: Optional Tukey HSD per factor when every level has >= 2 rows
        details: dict[str, Any] = {
            "test": test,
            "ss_type": int(params.ss_type),
            "alpha": float(params.alpha),
            "target": col_name,
            "n_total": n_total,
            "factor_a": {
                "by": params.group_by,
                "column": params.group_column if params.group_by == "metadata" else None,
                "levels": levels_a,
                "n_levels": a,
            },
            "factor_b": {
                "by": params.factor_b_by,
                "column": params.factor_b_column if params.factor_b_by == "metadata" else None,
                "levels": levels_b,
                "n_levels": b,
            },
        }
        if params.tukey_hsd:
            level_counts_a = [0] * a
            for code in codes_a:
                level_counts_a[int(code)] += 1
            if all(count >= 2 for count in level_counts_a):
                arrays_a = [values[codes_a == i] for i in range(a)]
                details["tukey_hsd_a"] = _tukey_rows(levels_a, arrays_a, params.alpha, test=test)
            level_counts_b = [0] * b
            for code in codes_b:
                level_counts_b[int(code)] += 1
            if all(count >= 2 for count in level_counts_b):
                arrays_b = [values[codes_b == j] for j in range(b)]
                details["tukey_hsd_b"] = _tukey_rows(levels_b, arrays_b, params.alpha, test=test)

        results = Results(
            kind="statistics",
            metrics={
                "f_a": f_a,
                "p_a": p_a,
                "f_b": f_b,
                "p_b": p_b,
                "f_ab": f_ab,
                "p_ab": p_ab,
            },
            y_unit=unit,
            details=details,
        )
        return {"table": table, "results": results}
