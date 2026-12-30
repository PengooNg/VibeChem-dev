# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/limits.py
"""Fixed computation limits per block (plan_phase7.md §6.6): the one table to review.

What a node costs is counted, not timed, so the same pipeline gets the same answer on every
computer::

    fits   = folds * repeats * rounds * combinations + 1      (nested CV: see _nested_fits)
    values = fits * n * p * weight                            (weight 1 = one 20-LV PLS fit)

A node waits for Run when ``fits > fits_limit``, ``values`` is above 100 million (both scaled
by the preset) or it needs more than half of the free memory. A block without a row in
:data:`LIMITS`, or with ``automatic``, waits for its memory only. ``scripts/measure_limits.py
--verify`` compares the weights with measured times.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Literal

from vibechem_core.block import SearchSpace, parse_params
from vibechem_core.registry import Registry

__all__ = [
    "LIMITS",
    "MEDIUM_VALUES_LIMIT",
    "PRESETS",
    "BlockLimit",
    "Preset",
    "block_fits",
    "block_weight",
    "fold_count",
    "int_param",
    "needed_memory",
]

type Preset = Literal["low", "medium", "high", "none"]

PRESETS: Mapping[Preset, float] = {"low": 0.5, "medium": 1.0, "high": 2.0, "none": math.inf}
"""Factor on ``fits_limit`` and on the values limit; the memory rule has no preset."""
MEDIUM_VALUES_LIMIT = 100_000_000


def int_param(params: Mapping[str, Any], key: str, default: int) -> int:
    """A positive integer parameter of a node not checked yet, else ``default``."""
    value = params.get(key, default)
    if type(value) is int and value > 0:
        return value
    return default


def fold_count(block_id: str, params: Mapping[str, Any], n_samples: int) -> int | None:
    """Folds (times repeats) a fold block makes, or ``None`` for any other block."""
    if block_id in (
        "validate.kfold",
        "validate.venetian_blinds",
        "validate.contiguous_blocks",
        "validate.group_kfold",
    ):
        return int_param(params, "k", 5)
    if block_id == "validate.repeated_kfold":
        return int_param(params, "k", 5) * int_param(params, "repeats", 5)
    if block_id == "validate.monte_carlo":
        return int_param(params, "n_splits", 20)
    if block_id == "validate.loo":
        return max(1, n_samples)
    return None


# ---- Fits: (parsed params, upstream folds, n) -> fits ------------------------------------


def _one_fit(_params: Any, _folds: int, _n: int) -> int:
    return 1


def _combinations(space: SearchSpace) -> int:
    return math.prod(len(slot) for slot in space.slots)


def _cv_fits(_params: Any, folds: int, _n: int) -> int:
    return folds + 1


def _permutation_fits(params: Any, folds: int, _n: int) -> int:
    return folds * params.n_permutations + 1


def _search_fits(params: Any, folds: int, _n: int) -> int:
    return folds * _combinations(params.search_space) + 1


def _validation_fits(params: Any, _folds: int, n: int) -> int:
    """The tests of one model without combinations; :mod:`.estimates` counts a whole node."""
    from vibechem_core.blocks.validate import parse_tests  # noqa: PLC0415  (scikit-learn)
    from vibechem_engine.api.estimates import _test_fits  # noqa: PLC0415  # pyright: ignore[reportPrivateUsage]  (it imports this table)

    found = [_test_fits(test, n, 1) for test in parse_tests(params.tests)]
    return sum(1 if f is None else f[0] for f in found)


def _nested_fits(params: Any, folds: int, n: int) -> int:
    inner = fold_count(params.inner_folds.block_id, params.inner_folds.params, n) or 1
    return (folds + 1) * (inner * _combinations(params.search_space) + 1)


# ---- Weights: (parsed params, n, p) -> cost of one fit, one PLS fit of the same size = 1 --


def _fixed(weight: float) -> Callable[[Any, int, int], float]:
    return lambda _params, _n, _p: weight


def _growing(
    scale: float, exponent: float = 1.0, floor: float = 0.0
) -> Callable[[Any, int, int], float]:
    """``(m / scale) ** exponent`` with m = min(n, p), but at least ``floor``: a PLS fit costs
    n * p, a decomposition n * p * m and an iteration count something in between."""
    return lambda _params, n, p: max(floor, (min(n, p) / scale) ** exponent)


def _overhead(million_values: float, n: int, p: int) -> float:
    """Weight of a cost that is the same for every size (many small inner fits)."""
    return million_values * 1e6 / max(1, n * p)


@dataclass(frozen=True, slots=True)
class BlockLimit:
    """One row: which parameters multiply the work, and by how much."""

    params: tuple[str, ...] = ()
    fits: Callable[[Any, int, int], int] = _one_fit
    fits_limit: int | None = None
    weight: Callable[[Any, int, int], float] | None = None
    """``None``: the block re-fits its model chain, so the weight is that of the chain."""
    automatic: bool = False
    """A single fit fast enough to run by itself at any size that fits in memory."""


# Fitted to reports/limits_2026-12-30.csv (synthetic 60x400, 500x1500, 2000x2000; gasoline NIR,
# olive oil FTIR): within 2x of every measured weight, and 100 million values take at most 5 s from
# 500 spectra on. Only elastic net on gasoline costs less: it converges in a few steps there.
LIMITS: Mapping[str, BlockLimit] = {
    # One fit, always automatic; the weight counts when a validation block repeats it
    "model.pls": BlockLimit(weight=_fixed(1), automatic=True),
    "model.ridge": BlockLimit(weight=_growing(1200, floor=1), automatic=True),
    "model.knn": BlockLimit(weight=_fixed(0.75), automatic=True),
    "model.simca": BlockLimit(weight=lambda _q, n, p: 5 + _overhead(0.75, n, p), automatic=True),
    "model.pcr": BlockLimit(weight=_growing(80, floor=1.5), automatic=True),
    "model.plsda": BlockLimit(weight=_growing(110, 1.7, floor=12), automatic=True),
    "model.lda": BlockLimit(weight=_growing(80, floor=3), automatic=True),
    "model.pca_lda": BlockLimit(weight=_growing(80, floor=8), automatic=True),
    "model.qda": BlockLimit(weight=_growing(80, floor=2), automatic=True),
    "model.mlr": BlockLimit(weight=_growing(23.64, 0.8, floor=1), automatic=True),
    # Slow even once
    "model.lasso": BlockLimit(weight=lambda _q, n, p: 4 * min(n, p) ** 0.5),
    "model.elastic_net": BlockLimit(weight=lambda _q, n, p: 3 * min(n, p) ** 0.5),
    # Variable selection: many inner PLS or MLR fits, counted in the weight
    "select.vip": BlockLimit(weight=_fixed(10)),
    "select.selectivity_ratio": BlockLimit(weight=_fixed(9.5)),
    "select.jackknife": BlockLimit(weight=_fixed(17.5)),
    "select.cars": BlockLimit(
        ("n_runs",), weight=lambda q, n, p: q.n_runs / 50 * (30 + _overhead(6, n, p))
    ),
    "select.ipls": BlockLimit(
        ("n_intervals",),
        weight=lambda q, n, p: q.n_intervals / 20 * (350 + _overhead(10, n, p)),
    ),
    # One chain per variable: its own fixed cost, its cross-validation and its search over p
    "select.spa": BlockLimit(weight=lambda _q, n, p: 15_000 / max(1, n) + 100 + 0.08 * p),
    # Repeats the fit of its model chain
    "validate.cv": BlockLimit(fits=_cv_fits, fits_limit=1000),
    "validate.permutation": BlockLimit(("n_permutations",), _permutation_fits, 2000),
    "validate.grid_search": BlockLimit(("search_space",), _search_fits, 500),
    "validate.nested_cv": BlockLimit(("search_space", "inner_folds"), _nested_fits, 500),
    # The limit of the test with the most fits applies (one of the four above)
    "validate.validation": BlockLimit(("tests",), _validation_fits, 1000),
}


def _parsed(registry: Registry, block_id: str, params: Mapping[str, Any]) -> Any:
    params_type: type[object] = registry.get(block_id).params_type
    return parse_params(params_type, params)


def block_fits(
    registry: Registry, block_id: str, params: Mapping[str, Any], folds: int, n: int
) -> int:
    """Model fits one run of the block makes; ``ParamError`` for invalid ``params``."""
    row = LIMITS.get(block_id)
    return 1 if row is None else row.fits(_parsed(registry, block_id, params), folds, n)


def block_weight(
    registry: Registry, block_id: str, params: Mapping[str, Any], n: int, p: int
) -> float:
    """Weight of one fit of the block itself; 0 for steps that cost next to nothing beside a
    model fit and for blocks that only repeat others. ``ParamError`` for invalid ``params``."""
    row = LIMITS.get(block_id)
    if row is None or row.weight is None:
        return 0.0
    return float(row.weight(_parsed(registry, block_id, params), n, p))


def needed_memory(block_id: str, n: int, p: int) -> int:
    """Bytes for the float64 spectra and one working copy (as ``scheduler.estimate_memory``)."""
    pairs = n * (n - 1) // 2 if block_id == "explore.hierarchical" else 0  # pairwise distances
    return 2 * 8 * (n * p + pairs)
