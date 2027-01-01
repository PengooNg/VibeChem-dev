# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/validate/compare.py
"""
Block:          Model comparison (van der Voet randomisation test)
Class:          validate
Ports:          in  -> results : Results (multiple)
                out -> table   : Table
                out -> results : Results (kind = statistics)
Reference:      van der Voet (1994), Chemom. Intell. Lab. Syst. 25(2), 313-323;
                Virtanen et al. (2020), Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#model-comparison
Implementation: own NumPy code + ``scipy.stats.ttest_rel`` / ``scipy.stats.wilcoxon``
Fitted:         No (paired comparison of existing prediction tables)
Reviewer:       Quan

Compares two or more models' out-of-fold prediction tables sample by sample:
squared errors are averaged over repeated rows of a ``sample_id``, models are
paired on common ``sample_id``s, and every pair is tested with van der Voet's
(1994) two-sided sign-swap randomisation test, a paired t-test and a Wilcoxon
signed-rank test. Holm-Bonferroni adjusts all p-values across pairs. In a pipeline the
engine names the replicate of each ``sample_id``, and the tests count a replicate once.
"""

from __future__ import annotations

import math
import warnings
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_INPUT_ROWS_MISMATCH,
    Block,
    Param,
    port,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.data import Results
from vibechem_core.errors import BlockInputError, VibeChemWarning

VALIDATION_REPLICATES_MISMATCH = "VALIDATION_REPLICATES_MISMATCH"


@dataclass(frozen=True)
class ModelComparisonParams:
    y_column: str = Param("", control="column_picker")
    alpha: float = Param(0.05, min=1e-6, max=0.5)
    n_perm: int = Param(9999, min=99, max=100000)
    seed: int = Param(0, min=0, advanced=True)


def _resolve_y_column(results: Sequence[Results], requested: str) -> str:
    for result in results:
        preds = result.predictions
        if preds is None or "sample_id" not in preds:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "results", "requirement": "regression_predictions"},
            )
        true_cols = [k for k in preds if k.startswith("y_true_")]
        if not any(f"y_pred_{k[len('y_true_') :]}" in preds for k in true_cols):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "results", "requirement": "regression_predictions"},
            )
    if requested == "":
        first_preds = cast(dict[str, Any], results[0].predictions)
        first_true = next(
            k
            for k in first_preds
            if k.startswith("y_true_") and f"y_pred_{k[len('y_true_') :]}" in first_preds
        )
        col = first_true[len("y_true_") :]
    else:
        col = requested
    for result in results:
        preds = cast(dict[str, Any], result.predictions)
        if f"y_true_{col}" not in preds or f"y_pred_{col}" not in preds:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "results", "requirement": "y_column", "column": col},
            )
    return col


def _regression_arrays(
    result: Results, col: str
) -> tuple[list[str], NDArray[np.float64], NDArray[np.float64]]:
    preds = cast(dict[str, Any], result.predictions)
    ids_arr = np.asarray(preds["sample_id"], dtype=np.str_).ravel()
    y_true = np.asarray(preds[f"y_true_{col}"], dtype=np.float64).ravel()
    y_pred = np.asarray(preds[f"y_pred_{col}"], dtype=np.float64).ravel()
    if not (ids_arr.size == y_true.size == y_pred.size):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "results", "requirement": "regression_predictions"},
        )
    if not (np.isfinite(y_true).all() and np.isfinite(y_pred).all()):
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "results"})
    return [str(s) for s in ids_arr.tolist()], y_true, y_pred


def _aggregate_by_sample(
    ids: list[str],
    y_true: NDArray[np.float64],
    y_pred: NDArray[np.float64],
) -> tuple[list[str], dict[str, float], dict[str, float]]:
    order: list[str] = []
    y_true_by: dict[str, float] = {}
    sq_sum: dict[str, float] = {}
    counts: dict[str, int] = {}
    for sid, yt_val, yp_val in zip(ids, y_true.tolist(), y_pred.tolist(), strict=True):
        yt = float(yt_val)
        yp = float(yp_val)
        if sid not in y_true_by:
            order.append(sid)
            y_true_by[sid] = yt
            sq_sum[sid] = 0.0
            counts[sid] = 0
        elif not math.isclose(yt, y_true_by[sid], rel_tol=1e-9, abs_tol=1e-9):
            raise BlockInputError(
                BLOCK_INPUT_ROWS_MISMATCH,
                {"port_id": "results", "other_port_id": "results", "n_common": 0, "n_required": 3},
            )
        err = yp - yt
        sq_sum[sid] += err * err
        counts[sid] += 1
    return order, {sid: sq_sum[sid] / counts[sid] for sid in order}, y_true_by


def _square_noise(
    ids: list[str], y_true: NDArray[np.float64], y_pred: NDArray[np.float64]
) -> float:
    """Upper size of the rounding in a sample's mean squared error: that of the subtraction in
    ``e``, squared with ``e``, for the largest values and the most repeated sample."""
    rounding = 4.0 * float(np.finfo(np.float64).eps) * float(np.max(np.abs([y_true, y_pred])))
    largest = float(np.max(np.abs(y_pred - y_true)))
    return rounding * (2.0 * largest + rounding) * max(Counter(ids).values())


def holm_bonferroni(p_values: Sequence[float]) -> NDArray[np.float64]:
    """Holm-Bonferroni step-down adjusted p-values, in the input order."""
    p = np.asarray(p_values, dtype=np.float64)
    k = int(p.size)
    order = np.argsort(p, kind="stable")
    adjusted = np.empty(k, dtype=np.float64)
    previous = 0.0
    for rank, raw_idx in enumerate(order.tolist()):
        value = min(1.0, max(previous, float(k - rank) * float(p[raw_idx])))
        adjusted[raw_idx] = value
        previous = value
    return adjusted


class ModelComparison(Block):
    block_id = "validate.compare"
    version = "1.0.2"  # counts a replicate once, warns when it cannot: no older results
    icon = "glyph-compare"
    references = ("vandervoet1994", "virtanen2020scipy")
    fitted = False
    cost = "light"
    inputs = (port("results", "Results", multiple=True),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = ModelComparisonParams

    def apply(
        self,
        results: Sequence[Results],
        params: ModelComparisonParams,
        rng: np.random.Generator | None = None,
        *,
        units: Sequence[Mapping[str, str] | None] | None = None,
    ) -> dict[str, Any]:
        """``units`` (engine only: a ``Results`` names no replicates) gives, per entry of
        ``results``, the replicate of each sample ID, or ``None`` when its rows name none. When
        all entries agree, the tests compare one mean squared error per replicate, because the
        spectra of one replicate are not independent. The RMSEs come from the same numbers, so
        ``delta_rmse`` and the tests never point different ways."""
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        # Step 1: Validate inputs and resolve the regression y column
        n_models = len(results)
        if n_models < 2:
            raise BlockInputError(
                BLOCK_STATS_INSUFFICIENT_SAMPLES,
                {
                    "test": "model_comparison",
                    "reason": "too_few_models",
                    "minimum": 2,
                    "found": n_models,
                },
            )
        col = _resolve_y_column(results, params.y_column)
        model_data: list[tuple[list[str], dict[str, float], dict[str, float]]] = []
        noise: list[float] = []
        for result in results:
            ids, y_true, y_pred = _regression_arrays(result, col)
            model_data.append(_aggregate_by_sample(ids, y_true, y_pred))
            noise.append(_square_noise(ids, y_true, y_pred))

        # Step 2: Pair models by common sample_id and average repeated squared errors
        common = [sid for sid in model_data[0][0] if all(sid in data[2] for data in model_data[1:])]
        n_common = len(common)
        if n_common < 3:
            raise BlockInputError(
                BLOCK_INPUT_ROWS_MISMATCH,
                {
                    "port_id": "results",
                    "other_port_id": "results",
                    "n_common": n_common,
                    "n_required": 3,
                },
            )
        n_dropped = sum(len(data[0]) - n_common for data in model_data)
        if n_dropped > 0:
            warnings.warn(
                VibeChemWarning(
                    "BLOCK_INPUT_ROWS_MISMATCH",
                    {
                        "port_id": "results",
                        "n_common": n_common,
                        "n_dropped": n_dropped,
                    },
                ),
                stacklevel=2,
            )
        y_true_common = np.array([model_data[0][2][sid] for sid in common], dtype=np.float64)
        for data in model_data[1:]:
            other = np.array([data[2][sid] for sid in common], dtype=np.float64)
            if not np.allclose(other, y_true_common, rtol=1e-9, atol=1e-9):
                raise BlockInputError(
                    BLOCK_INPUT_ROWS_MISMATCH,
                    {
                        "port_id": "results",
                        "other_port_id": "results",
                        "n_common": 0,
                        "n_required": 3,
                    },
                )
        e2_models = [
            np.array([data[1][sid] for sid in common], dtype=np.float64) for data in model_data
        ]

        # Step 3: One mean squared error per replicate, when every result puts every common
        # sample in the same replicate; else every sample counts (never a wrong merge) and a
        # warning says so
        named = [[(u or {}).get(sid) for sid in common] for u in units or ()]
        replicates = "none"
        n_units = n_common
        tested = e2_models
        if any(label is not None for row in named for label in row):
            agreed = None not in named[0] and all(row == named[0] for row in named)
            replicates = "averaged" if agreed else "mismatch"
        if replicates == "mismatch":
            told = {"port_id": "results", "n_samples": n_common}
            warnings.warn(VibeChemWarning(VALIDATION_REPLICATES_MISMATCH, told), stacklevel=2)
        if replicates == "averaged":
            codes = np.unique(cast(list[str], named[0]), return_inverse=True)[1]
            size = np.bincount(codes)
            n_units = int(size.size)
            tested = [np.bincount(codes, weights=e2) / size for e2 in e2_models]
            noise = [value * int(size.max()) for value in noise]
            if n_units < 3:
                raise BlockInputError(
                    BLOCK_STATS_INSUFFICIENT_SAMPLES,
                    {
                        "test": "model_comparison",
                        "reason": "too_few_samples",
                        "minimum": 3,
                        "found": n_units,
                    },
                )

        # Step 4: Pairwise van der Voet, paired t-test and Wilcoxon tests; differences that are
        # only rounding are 0, and differences equal but for rounding are equal
        gen = rng if rng is not None else np.random.default_rng(params.seed)
        pairs: list[dict[str, Any]] = []
        ttest_stats: list[float] = []
        mode = "exact"
        for i in range(n_models):
            for j in range(i + 1, n_models):
                e2_a, e2_b = tested[i], tested[j]
                rmse_a = float(math.sqrt(float(np.mean(e2_a))))
                rmse_b = float(math.sqrt(float(np.mean(e2_b))))
                d = e2_a - e2_b
                d[np.abs(d) <= noise[i] + noise[j]] = 0.0
                if float(np.ptp(d)) <= noise[i] + noise[j]:
                    d = np.full(n_units, d[0])
                mean_d = float(np.mean(d))
                t_obs = abs(mean_d)
                eps = 1e-12 * float(np.mean(np.abs(d)))  # rounding of the means
                if n_units <= 12 and (1 << n_units) <= params.n_perm:
                    bit = np.arange(1 << n_units)
                    signs = np.where(((bit[:, None] >> np.arange(n_units)) & 1) == 1, 1.0, -1.0)
                    means = (signs * d).mean(axis=1)
                    count = int(np.count_nonzero(np.abs(means) >= t_obs - eps))
                    p_voet = count / (1 << n_units)
                    mode = "exact"
                else:
                    count = 0
                    for start in range(0, params.n_perm, 256):
                        size = min(256, params.n_perm - start)
                        signs = gen.choice(np.array([-1.0, 1.0]), size=(size, n_units))
                        means = (signs * d).mean(axis=1)
                        count += int(np.count_nonzero(np.abs(means) >= t_obs - eps))
                    p_voet = (count + 1) / (params.n_perm + 1)
                    mode = "monte_carlo"

                if float(np.ptp(d)) == 0.0:
                    if float(d[0]) == 0.0:
                        t_stat, t_p = 0.0, 1.0
                    else:
                        t_stat = math.copysign(math.inf, float(d[0]))
                        t_p = 0.0
                else:
                    t_res = cast(Any, sp_stats).ttest_rel(e2_a, e2_b)
                    t_stat = float(t_res.statistic)
                    t_p = float(t_res.pvalue)

                if bool(np.all(d == 0.0)):
                    w_stat, w_p = 0.0, 1.0
                else:
                    w_res = cast(Any, sp_stats).wilcoxon(
                        d, zero_method="wilcox", alternative="two-sided"
                    )
                    w_stat = float(w_res.statistic)
                    w_p = float(w_res.pvalue)

                ttest_stats.append(t_stat)
                pairs.append(
                    {
                        "model_a": f"model_{i + 1}",
                        "model_b": f"model_{j + 1}",
                        "rmse_a": rmse_a,
                        "rmse_b": rmse_b,
                        "delta_rmse": rmse_a - rmse_b,
                        "mean_sq_err_diff": mean_d,
                        "voet_p_value": p_voet,
                        "ttest_stat": t_stat if math.isfinite(t_stat) else None,
                        "ttest_p_value": t_p,
                        "wilcoxon_stat": w_stat,
                        "wilcoxon_p_value": w_p,
                    }
                )

        # Step 5: Holm-Bonferroni step-down adjustment across all pairs
        voet_adj = holm_bonferroni([p["voet_p_value"] for p in pairs])
        ttest_adj = holm_bonferroni([p["ttest_p_value"] for p in pairs])
        wilcoxon_adj = holm_bonferroni([p["wilcoxon_p_value"] for p in pairs])
        for idx, pair in enumerate(pairs):
            pair["voet_p_adj"] = float(voet_adj[idx])
            pair["ttest_p_adj"] = float(ttest_adj[idx])
            pair["wilcoxon_p_adj"] = float(wilcoxon_adj[idx])
            pair["reject_voet"] = bool(voet_adj[idx] < params.alpha)

        # Step 6: Build the table and statistics Results
        n_pairs = len(pairs)
        table: dict[str, NDArray[Any]] = {
            "model_a": np.array([p["model_a"] for p in pairs], dtype=np.str_),
            "model_b": np.array([p["model_b"] for p in pairs], dtype=np.str_),
            "n_samples": np.full(n_pairs, n_common, dtype=np.int64),
            "rmse_a": np.array([p["rmse_a"] for p in pairs], dtype=np.float64),
            "rmse_b": np.array([p["rmse_b"] for p in pairs], dtype=np.float64),
            "delta_rmse": np.array([p["delta_rmse"] for p in pairs], dtype=np.float64),
            "mean_sq_err_diff": np.array([p["mean_sq_err_diff"] for p in pairs], dtype=np.float64),
            "voet_p_value": np.array([p["voet_p_value"] for p in pairs], dtype=np.float64),
            "voet_p_adj": np.array(voet_adj, dtype=np.float64),
            "ttest_stat": np.array(ttest_stats, dtype=np.float64),
            "ttest_p_value": np.array([p["ttest_p_value"] for p in pairs], dtype=np.float64),
            "ttest_p_adj": np.array(ttest_adj, dtype=np.float64),
            "wilcoxon_stat": np.array([p["wilcoxon_stat"] for p in pairs], dtype=np.float64),
            "wilcoxon_p_value": np.array([p["wilcoxon_p_value"] for p in pairs], dtype=np.float64),
            "wilcoxon_p_adj": np.array(wilcoxon_adj, dtype=np.float64),
            "reject_voet": np.array([p["reject_voet"] for p in pairs], dtype=np.bool_),
        }
        reject_count = sum(1 for p in pairs if p["reject_voet"])
        results_out = Results(
            kind="statistics",
            metrics={
                "n_models": float(n_models),
                "n_pairs": float(n_pairs),
                "n_samples": float(n_common),
                "min_voet_p": float(np.min(voet_adj)),
                "n_significant": float(reject_count),
            },
            y_unit=results[0].y_unit,
            predictions=None,
            details={
                "test": "model_comparison",
                "y_column": col,
                "alpha": float(params.alpha),
                "n_perm": int(params.n_perm),
                "randomisation_mode": mode,
                "n_samples": n_common,
                "replicates": replicates,
                "n_replicates": n_units if replicates == "averaged" else None,
                "pairs": pairs,
            },
        )
        return {"table": table, "results": results_out}
