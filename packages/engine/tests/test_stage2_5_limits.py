# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage2_5_limits.py
"""Fixed computation limits per block (plan_phase7.md §6.6) and scripts/measure_limits.py (§12.8)."""

from __future__ import annotations

import csv
import importlib
import json
import math
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import psutil
import pytest

from vibechem_core.blocks import default_registry
from vibechem_engine.api import estimates
from vibechem_engine.api.estimates import NodeLimits, estimate_pipeline, fold_count, pipeline_limits
from vibechem_engine.api.limits import LIMITS, MEDIUM_VALUES_LIMIT, Preset, block_weight
from vibechem_engine.formats import ProjectFile

REGISTRY = default_registry()
DEFAULTS: dict[str, Any] = {}
ROOT = Path(__file__).resolve().parents[3]
GIB = 1024**3
SINGLE_STEP = {"explore.hierarchical", "explore.kmeans", "explore.pca"}
SNV: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}


def _limits(
    tmp_path: Path,
    shape: tuple[int, int],
    *chain: tuple[str, dict[str, Any]],
    check: tuple[str, dict[str, Any]] | None = None,
    folds: tuple[str, dict[str, Any]] = ("validate.kfold", {"k": 5}),
    preset: Preset = "medium",
    free_memory: int = 64 * GIB,
) -> NodeLimits:
    """Limits of the last node: data -> ``chain`` and, with ``check``, -> that validation block."""
    folder = tmp_path / "data" / "ds_1"
    folder.mkdir(parents=True, exist_ok=True)
    state: dict[str, Any] = {
        "state_version": 1,
        "values": {"n_samples": shape[0], "n_variables": shape[1]},
        "arrays": [],
    }
    (folder / "state.json").write_text(json.dumps(state), encoding="utf-8")
    project = ProjectFile(
        format_version=1,
        project_id="prj_test",
        name="Test",
        created_at="2026-12-22T00:00:00Z",
        updated_at="2026-12-22T00:00:00Z",
        datasets=("ds_1",),
        pipelines=(),
    )
    nodes = [{"node_id": "n0", "block_id": "data.dataset", "params": {"dataset_id": "ds_1"}}]
    wires: list[dict[str, str]] = []

    def wire(src: str, from_port: str, dst: str, to_port: str) -> None:
        wires.append({"from_node": src, "from_port": from_port, "to_node": dst, "to_port": to_port})

    for i, (block_id, params) in enumerate(chain, start=1):
        nodes.append({"node_id": f"n{i}", "block_id": block_id, "params": params})
        wire(f"n{i - 1}", "spectra", f"n{i}", "spectra")
    last = f"n{len(chain)}"
    if check is not None:
        nodes.append({"node_id": "folds", "block_id": folds[0], "params": folds[1]})
        nodes.append({"node_id": "check", "block_id": check[0], "params": check[1]})
        wire("n0", "spectra", "folds", "spectra")
        wire(last, "model", "check", "model")
        wire("folds", "folds", "check", "folds")
        last = "check"
    doc = {"nodes": nodes, "edges": wires}
    found = pipeline_limits(
        tmp_path, project, doc, REGISTRY, preset=preset, free_memory=free_memory
    )
    assert found.keys() == estimate_pipeline(tmp_path, project, doc, REGISTRY).keys()
    return found[last]


# --- The §6.6 examples -------------------------------------------------------------------


def test_pls_5_fold_runs_by_itself(tmp_path: Path) -> None:
    got = _limits(tmp_path, (1000, 1500), ("model.pls", {}), check=("validate.cv", {}))
    assert (got.fits, got.values) == (6, 9_000_000)
    assert (got.fits_limit, got.values_limit) == (1000, 100_000_000)
    assert got.auto_run_eligible
    assert got.wait_reason is None


def test_elastic_net_5_fold_waits_for_its_values(tmp_path: Path) -> None:
    got = _limits(tmp_path, (500, 1500), ("model.elastic_net", {}), check=("validate.cv", {}))
    assert got.fits == 6
    assert got.values == pytest.approx(6 * 500 * 1500 * 3 * 500**0.5)
    assert got.wait_reason == "values"
    assert not got.auto_run_eligible


def test_permutation_1000_rounds_waits(tmp_path: Path) -> None:
    got = _limits(
        tmp_path,
        (60, 400),
        ("model.pls", {}),
        check=("validate.permutation", {"n_permutations": 1000}),
    )
    assert got.fits == 5 * 1000 + 1
    assert got.values == pytest.approx(120e6, rel=1e-3)
    assert got.fits_limit == 2000
    assert got.wait_reason == "fits"


def test_default_search_of_252_combinations_waits_for_its_fits(tmp_path: Path) -> None:
    """No ``search_space`` in the node: the block's own default counts, not one candidate."""
    got = _limits(tmp_path, (60, 400), ("model.pls", {}), check=("validate.grid_search", {}))
    assert got.fits == 5 * 252 + 1
    assert got.fits_limit == 500
    assert got.values is not None
    assert got.values < got.values_limit
    assert got.wait_reason == "fits"


@pytest.mark.parametrize(
    ("shape", "values", "reason"),
    [((200, 400), 16_560_000, None), ((80, 3000), 126_600_000, "values")],
)
def test_spa_grows_faster_than_the_variables(
    tmp_path: Path, shape: tuple[int, int], values: int, reason: str | None
) -> None:
    got = _limits(tmp_path, shape, ("select.spa", {}))
    assert (got.fits, got.wait_reason) == (1, reason)
    assert got.values == pytest.approx(values)


@pytest.mark.parametrize(
    ("shape", "values", "reason"),
    [((60, 400), 18_400_000, None), ((500, 1500), 272_500_000, "values")],
)
def test_ipls_auto_runs_small_and_waits_large(
    tmp_path: Path, shape: tuple[int, int], values: int, reason: str | None
) -> None:
    got = _limits(tmp_path, shape, ("select.ipls", {}))
    assert (got.fits, got.wait_reason) == (1, reason)
    assert got.values == pytest.approx(values, rel=1e-3)


# --- Fits ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("folds", "expected"),
    [
        (("validate.kfold", DEFAULTS), 5 + 1),
        (("validate.repeated_kfold", {"k": 4, "repeats": 3}), 4 * 3 + 1),
        (("validate.repeated_kfold", DEFAULTS), 5 * 5 + 1),
        (("validate.monte_carlo", {"n_splits": 30}), 30 + 1),
        (("validate.loo", DEFAULTS), 60 + 1),
    ],
)
def test_fits_of_a_validation_follow_its_folds(
    tmp_path: Path, folds: tuple[str, dict[str, Any]], expected: int
) -> None:
    check = ("validate.cv", DEFAULTS)
    got = _limits(tmp_path, (60, 400), ("model.pls", {}), check=check, folds=folds)
    assert got.fits == expected


def test_nested_fits_count_the_inner_searches(tmp_path: Path) -> None:
    inner: dict[str, Any] = {"block_id": "validate.kfold", "params": {"k": 3}}
    params: dict[str, Any] = {"search_space": [[None, SNV]], "inner_folds": inner}
    check = ("validate.nested_cv", params)
    assert _limits(tmp_path, (60, 400), ("model.pls", {}), check=check).fits == (5 + 1) * (
        3 * 2 + 1
    )
    default = _limits(tmp_path, (60, 400), ("model.pls", {}), check=("validate.nested_cv", {}))
    assert default.fits == (5 + 1) * (5 * 1 + 1)


def test_every_fold_block_has_a_fold_count_from_its_own_defaults() -> None:
    fold_blocks = {
        b
        for b in REGISTRY.block_ids()
        if b.startswith("validate.")
        and any(p.port_type == "Folds" for p in REGISTRY.meta(b).outputs)
    }
    assert {b: fold_count(b, {}, 60) for b in sorted(fold_blocks)} == {
        "validate.contiguous_blocks": 5,
        "validate.group_kfold": 5,
        "validate.kfold": 5,
        "validate.loo": 60,
        "validate.monte_carlo": 20,
        "validate.repeated_kfold": 25,
        "validate.venetian_blinds": 5,
    }
    assert estimates._fold_count is fold_count  # pyright: ignore[reportPrivateUsage]


# --- Weights -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("block_id", "params", "n", "p", "expected"),
    [
        ("model.pls", {}, 60, 400, 1),
        ("model.ridge", {}, 60, 400, 1),
        ("model.knn", {}, 60, 400, 0.75),
        ("model.ridge", {}, 2400, 4000, 2),
        ("model.simca", {}, 60, 400, 36.25),
        ("model.lasso", {}, 100, 400, 40),
        ("model.elastic_net", {}, 400, 2500, 60),
        ("model.pcr", {}, 60, 400, 1.5),
        ("model.lda", {}, 60, 400, 3),
        ("model.qda", {}, 60, 5, 2),
        ("model.pca_lda", {}, 60, 400, 8),
        ("model.mlr", {}, 60, 5, 1),
        ("model.mlr", {}, 2000, 23.64 * 32, 16),
        ("model.plsda", {}, 60, 400, 12),
        ("model.plsda", {}, 2000, 1760, 16**1.7),
        ("model.pcr", {}, 500, 1500, 500 / 80),
        ("model.qda", {}, 2000, 160, 2),
        ("select.vip", {}, 60, 400, 10),
        ("select.selectivity_ratio", {}, 500, 1500, 9.5),
        ("select.jackknife", {}, 500, 1500, 17.5),
        ("select.cars", {}, 500, 1500, 38),
        ("select.cars", {"n_runs": 100}, 500, 1500, 76),
        ("select.ipls", {}, 500, 2000, 360),
        ("select.ipls", {"n_intervals": 10}, 500, 2000, 180),
        ("select.spa", {}, 60, 400, 382),
        ("preprocess.snv", {}, 60, 400, 0),
    ],
)
def test_weights(block_id: str, params: dict[str, Any], n: int, p: int, expected: float) -> None:
    assert block_weight(REGISTRY, block_id, params, n, p) == pytest.approx(expected)


def _measured() -> list[dict[str, str]]:
    """The timed rows of blocks with a weight of their own in the committed measurement."""
    with (ROOT / "reports" / "limits_2026-12-30.csv").open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    return [
        r
        for r in rows
        if r["seconds"] and r["block"] in LIMITS and LIMITS[r["block"]].weight is not None
    ]


@pytest.mark.parametrize(
    "row", _measured(), ids=lambda r: f"{r['block']}-{r['data']}-{r['n']}x{r['p']}"
)
def test_weights_match_the_measurement(row: dict[str, str]) -> None:
    """§12.8: no weight is more than twofold off, and what the limit lets run takes about 5 s
    (from 500 spectra on: below that a PLS fit is mostly fixed cost, whatever the weight)."""
    n, p, seconds = int(row["n"]), int(row["p"]), float(row["seconds"])
    weight = block_weight(REGISTRY, row["block"], {}, n, p)
    ratio = float(row["weight"]) / weight
    assert ratio <= 2
    # elastic net converges in a few steps on gasoline: real spectra may cost less
    assert ratio >= 0.5 or row["data"] != "synthetic"
    if n >= 500:
        assert seconds * MEDIUM_VALUES_LIMIT / (n * p * weight) <= 5


def test_a_selection_before_the_model_is_refitted_in_every_fold(tmp_path: Path) -> None:
    """The engine re-fits the whole chain per fold, so its weights add up."""
    chain = [(b, DEFAULTS) for b in ("preprocess.snv", "select.spa", "model.pls")]
    got = _limits(tmp_path, (80, 1000), *chain, check=("validate.cv", {}))
    assert got.values == pytest.approx(6 * 80 * 1000 * (367.5 + 1))
    assert got.wait_reason == "values"


def test_every_repeating_or_slow_block_is_in_the_table() -> None:
    """A new heavy block needs a row, or a reason to be always automatic (here)."""
    heavy = {b for b in REGISTRY.block_ids() if REGISTRY.meta(b).cost == "heavy"}
    refits = {
        b for b in REGISTRY.block_ids() if any(p.refit_per_fold for p in REGISTRY.meta(b).inputs)
    }
    assert (heavy | refits) - SINGLE_STEP == set(LIMITS)
    for block_id, row in LIMITS.items():
        known = {name for name, _ in REGISTRY.meta(block_id).params}
        assert set(row.params) <= known, block_id
        assert row.weight is not None or block_id in refits, block_id


# --- When a node waits -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "block_id",
    [
        "preprocess.savgol",
        "explore.pca",
        "explore.kmeans",
        *sorted(b for b in LIMITS if b.startswith("model.")),
    ],
)
def test_single_steps_run_by_themselves_whatever_their_size(tmp_path: Path, block_id: str) -> None:
    got = _limits(tmp_path, (20_000, 4_000), (block_id, {}))
    slow = block_id in ("model.lasso", "model.elastic_net")
    assert got.fits == 1
    assert got.wait_reason == ("values" if slow else None)


@pytest.mark.parametrize(("preset", "waits"), [("low", True), ("medium", False), ("high", False)])
def test_presets_scale_both_limits(tmp_path: Path, preset: Preset, waits: bool) -> None:
    factor = {"low": 0.5, "medium": 1.0, "high": 2.0}[preset]
    # SPA at 100 x 1500 is 55 million: over half of the medium limit
    spa = _limits(tmp_path, (100, 1500), ("select.spa", {}), preset=preset)
    assert spa.values_limit == factor * MEDIUM_VALUES_LIMIT
    assert (spa.wait_reason == "values") is waits
    check = ("validate.cv", DEFAULTS)
    folds = ("validate.monte_carlo", {"n_splits": 600})
    cv = _limits(tmp_path, (60, 40), ("model.pls", {}), check=check, folds=folds, preset=preset)
    assert cv.fits_limit == factor * 1000
    assert (cv.wait_reason == "fits") is waits


def test_no_limit_still_protects_the_memory(tmp_path: Path) -> None:
    check = ("validate.permutation", {"n_permutations": 10_000})
    free = _limits(tmp_path, (60, 400), ("model.lasso", {}), check=check, preset="none")
    assert (free.fits_limit, free.values_limit) == (math.inf, math.inf)
    assert free.auto_run_eligible
    small = 2 * 8 * 60 * 400  # exactly half of twice this may be used
    kwargs: dict[str, Any] = {"check": check, "preset": "none"}
    chain = ("model.lasso", DEFAULTS)
    assert _limits(tmp_path, (60, 400), chain, free_memory=2 * small, **kwargs).auto_run_eligible
    full = _limits(tmp_path, (60, 400), chain, free_memory=2 * small - 1, **kwargs)
    assert full.wait_reason == "memory"


def test_memory_makes_an_automatic_step_wait(tmp_path: Path) -> None:
    ok = _limits(tmp_path, (1000, 1000), ("preprocess.snv", {}), free_memory=GIB)
    assert ok.memory_bytes == 2 * 8 * 1000 * 1000
    assert ok.auto_run_eligible
    # 40 000 spectra are small, their pairwise distances are not
    tree = _limits(tmp_path, (40_000, 10), ("explore.hierarchical", {}), free_memory=8 * GIB)
    assert tree.wait_reason == "memory"


def test_free_memory_is_read_from_the_machine_by_default(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project = SimpleNamespace(datasets=())
    doc: dict[str, Any] = {
        "nodes": [{"node_id": "a", "block_id": "preprocess.snv", "params": {}}],
        "edges": [],
    }
    monkeypatch.setattr(psutil, "virtual_memory", lambda: SimpleNamespace(available=123))
    got = pipeline_limits(tmp_path, project, doc, REGISTRY)["a"]  # type: ignore[arg-type]
    assert got.free_memory == 123


def test_a_node_of_unknown_size_waits_only_when_it_could_be_slow(tmp_path: Path) -> None:
    project = SimpleNamespace(datasets=())
    doc: dict[str, Any] = {
        "nodes": [
            {"node_id": "snv", "block_id": "preprocess.snv", "params": {}},
            {"node_id": "pls", "block_id": "model.pls", "params": {}},
            {"node_id": "lasso", "block_id": "model.lasso", "params": {}},
            {"node_id": "cv", "block_id": "validate.cv", "params": {}},
            {"node_id": "gone", "block_id": "no.such_block", "params": {}},
        ],
        "edges": [],
    }
    got = pipeline_limits(tmp_path, project, doc, REGISTRY)  # type: ignore[arg-type]
    assert {k: v.wait_reason for k, v in got.items()} == {
        "snv": None,
        "pls": None,
        "lasso": "unknown",
        "cv": "unknown",
        "gone": "unknown",
    }


def test_bad_parameters_wait_instead_of_failing(tmp_path: Path) -> None:
    check = ("validate.permutation", {"n_permutations": "many"})
    got = _limits(tmp_path, (60, 400), ("model.pls", {}), check=check)
    assert got.wait_reason == "unknown"


# --- scripts/measure_limits.py ---------------------------------------------------------------


def test_measure_limits_quick_writes_a_valid_report(tmp_path: Path) -> None:
    out = tmp_path / "limits.csv"
    done = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "measure_limits.py"), "--quick", "--out", str(out)],
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    with out.open(encoding="utf-8", newline="") as file:
        reader = csv.DictReader(file)
        rows = list(reader)
    assert reader.fieldnames == [
        "block", "data", "n", "p", "setting", "fits", "seconds", "weight", "million_values",
    ]  # fmt: skip
    assert {r["block"] for r in rows} == set(LIMITS) | SINGLE_STEP
    for row in rows:
        assert int(row["n"]) > 0
        assert int(row["p"]) > 0
        assert int(row["fits"]) >= 1
        assert float(row["seconds"]) > 0
        assert float(row["weight"]) > 0
        assert float(row["million_values"]) > 0
    pls = next(r for r in rows if r["block"] == "model.pls")
    assert float(pls["weight"]) == 1.0


def test_measure_limits_stops_long_cases_and_reports_weights_that_are_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(sys, "path", [str(ROOT / "scripts"), *sys.path])
    for name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
        monkeypatch.setenv(name, "1")  # restores what importing the script sets
    script = importlib.import_module("measure_limits")

    def row(
        block_id: str, weight: float | None, table: float, at_least: float = 0.0, **case: Any
    ) -> Any:
        return script.Row(script.Case(block_id, 60, 400, **case), 1, 1.0, weight, table, at_least)

    rows = [
        row("model.lasso", 24.0, 50.0),  # over 2x below
        row("model.lasso", 26.0, 50.0),
        row("select.cars", 51.0, 25.0),  # over 2x above
        row("select.spa", None, 800.0),  # stopped
        row("validate.cv", 9.0, 1.0),  # no weight of its own
        row("select.spa", None, 800.0, at_least=1700.0),  # stopped, but over 2x above already
        row("model.elastic_net", 2.0, 20.0, data="gasoline_nir"),  # real spectra may cost less
        row("model.lasso", 50.0, 20.0, data="gasoline_nir"),
        row("explore.pca", 4000.0, 1.0),  # 96 million values
        row("explore.pca", 4200.0, 1.0),  # over the limit
    ]
    assert script.deviations(rows) == [rows[i] for i in (0, 2, 5, 7, 9)]

    worker = script.Worker()
    try:
        monkeypatch.setattr(script, "TIMEOUT_S", 0.0)
        assert worker.measure(script.Case("select.ipls", 60, 400)) is None
        monkeypatch.setattr(script, "TIMEOUT_S", 60.0)
        assert worker.measure(script.Case("model.pls", 60, 40)) > 0  # a new process took over
        # Every block can be fitted on its reference dataset
        for case in script.cases((), tuple(script.REAL)):
            assert worker.measure(case) > 0, case
        # The blocks that need n > p can be fitted at every size of a full run
        for case in script.cases(script.SIZES):
            if case.block_id in ("model.mlr", "model.qda"):
                assert worker.measure(case) > 0
    finally:
        worker.close()
