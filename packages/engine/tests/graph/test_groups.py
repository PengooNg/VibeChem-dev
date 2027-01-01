# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/graph/test_groups.py
"""Visible-if-aware parameter pruning and per-method ``try['when']`` scoping in SearchGraph."""

from __future__ import annotations

import json
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import BLOCK_PARAM_INVALID, ParamSpec
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.validate import ValidationBlock
from vibechem_core.errors import ParamError
from vibechem_core.registry import Registry
from vibechem_engine.compiler.combinations import expand_combinations
from vibechem_engine.graph import SearchGraph, known_metas, validate_graph


def _registry() -> Registry:
    registry = default_registry()
    if ValidationBlock.block_id not in registry:
        registry.register(ValidationBlock)
    return registry


REGISTRY = _registry()


def _pipeline(
    step_block: str,
    step_params: dict[str, Any] | None = None,
    step_try: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """src -> step -> pls -> val."""
    return {
        "nodes": [
            {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "ds_1"}},
            {
                "node_id": "step",
                "block_id": step_block,
                "params": step_params or {},
                **({"try": step_try} if step_try is not None else {}),
            },
            {"node_id": "pls", "block_id": "model.pls", "params": {}},
            {"node_id": "val", "block_id": "validate.validation", "params": {}},
        ],
        "edges": [
            {
                "edge_id": "e1",
                "from_node": "src",
                "from_port": "spectra",
                "to_node": "step",
                "to_port": "spectra",
            },
            {
                "edge_id": "e2",
                "from_node": "step",
                "from_port": "spectra",
                "to_node": "pls",
                "to_port": "spectra",
            },
            {
                "edge_id": "e3",
                "from_node": "pls",
                "from_port": "model",
                "to_node": "val",
                "to_port": "model",
            },
        ],
        "groups": [],
    }


def _search(doc: dict[str, Any]) -> SearchGraph:
    return SearchGraph(doc, known_metas(doc, REGISTRY), REGISTRY)


def test_flat_try_prunes_invisible_params_and_counts_exact_total() -> None:
    """Polynomial (3) + AsLS (2*3=6) + SNIP (1) = 10, NOT 3*3*2*3 = 54."""
    doc = _pipeline(
        "preprocess.baseline",
        step_params={"method": "polynomial", "poly_order": 5},
        step_try={
            "method": ["polynomial", "als", "snip"],
            "poly_order": [1, 2, 3],
            "lam": [1e4, 1e5],
            "p": [0.005, 0.01, 0.05],
        },
    )
    assert validate_graph(doc, REGISTRY) == []
    search = _search(doc)
    assert search.size("step").total == 10

    settings = list(search.settings("step"))
    assert len(settings) == 10

    chains = expand_combinations(doc, REGISTRY, "pls")
    assert len(chains) == 10
    assert search.path_size(search.path("pls") or ()) == 10

    # Verify each method received ONLY its visible parameters (no leakage of irrelevant params).
    poly = [s for s in settings if s["method"] == "polynomial"]
    als = [s for s in settings if s["method"] == "als"]
    snip = [s for s in settings if s["method"] == "snip"]
    assert [s["poly_order"] for s in poly] == [1, 2, 3]
    assert all("lam" not in s and "p" not in s for s in poly)
    assert sorted((s["lam"], s["p"]) for s in als) == sorted(
        (lam, p) for lam in (1e4, 1e5) for p in (0.005, 0.01, 0.05)
    )
    assert all("poly_order" not in s for s in als)
    assert len(snip) == 1
    assert all(k not in snip[0] for k in ("poly_order", "lam", "p"))


def test_baseline_per_method_when_scoping_independent_als_vs_airpls_and_rubberband() -> None:
    """Independent lam for als vs airpls, poly_order for polynomial, and rubberband -> 0 dupes."""
    doc = _pipeline(
        "preprocess.baseline",
        step_params={"method": "als", "poly_order": 4},
        step_try={
            "method": ["polynomial", "als", "airpls", "rubberband"],
            "when": {
                "method": {
                    "polynomial": {"poly_order": [1, 2, 3]},
                    "als": {"lam": [1e4, 1e5], "p": [0.005, 0.01]},
                    "airpls": {"lam": [1e5, 1e6, 1e7]},
                }
            },
        },
    )
    assert validate_graph(doc, REGISTRY) == []
    search = _search(doc)
    # 3 (polynomial) + 2*2 (als) + 3 (airpls) + 1 (rubberband) = 11
    assert search.size("step").total == 11

    settings = list(search.settings("step"))
    assert len(settings) == 11
    chains = expand_combinations(doc, REGISTRY, "pls")
    assert len(chains) == 11
    # Zero duplicates
    serialized = [json.dumps(s, sort_keys=True) for s in settings]
    assert len(set(serialized)) == 11

    by_method: dict[str, list[dict[str, Any]]] = {}
    for s in settings:
        by_method.setdefault(s["method"], []).append(s)

    assert [s["poly_order"] for s in by_method["polynomial"]] == [1, 2, 3]
    assert sorted((s["lam"], s["p"]) for s in by_method["als"]) == sorted(
        (lam, p) for lam in (1e4, 1e5) for p in (0.005, 0.01)
    )
    assert [s["lam"] for s in by_method["airpls"]] == [1e5, 1e6, 1e7]
    assert all("p" not in s and "poly_order" not in s for s in by_method["airpls"])
    assert by_method["rubberband"] == [{"method": "rubberband"}]


def test_when_overrides_flat_param_per_method_and_accepts_ranges() -> None:
    doc = _pipeline(
        "preprocess.baseline",
        step_try={
            "method": ["als", "airpls"],
            "lam": [1e3, 1e4],
            "when": {
                "method": {
                    "airpls": {"lam": {"from": 1e5, "to": 3e5, "step": 1e5}},
                }
            },
        },
    )
    assert validate_graph(doc, REGISTRY) == []
    search = _search(doc)
    # als inherits flat lam (2); airpls overrides lam via range (3) -> 5 total
    assert search.size("step").total == 5
    settings = list(search.settings("step"))
    assert [s["lam"] for s in settings if s["method"] == "als"] == [1e3, 1e4]
    assert [s["lam"] for s in settings if s["method"] == "airpls"] == pytest.approx([1e5, 2e5, 3e5])


def test_despike_visible_if_pruning_and_when_scoping() -> None:
    doc = _pipeline(
        "preprocess.despike",
        step_try={
            "method": ["whitaker_hayes", "coca_lopez"],
            "threshold": [5.0, 7.0],
            "window": [3, 5],
            "width": [3.0, 5.0, 7.0],
        },
    )
    assert validate_graph(doc, REGISTRY) == []
    search = _search(doc)
    # whitaker_hayes: 2 * 2 = 4; coca_lopez: 3 -> 7 total (NOT 2 * 2 * 2 * 3 = 24)
    assert search.size("step").total == 7
    chains = expand_combinations(doc, REGISTRY, "pls")
    assert len(chains) == 7

    wh = [c.steps[0].params for c in chains if c.steps[0].params["method"] == "whitaker_hayes"]
    cl = [c.steps[0].params for c in chains if c.steps[0].params["method"] == "coca_lopez"]
    assert len(wh) == 4
    assert all("width" not in p for p in wh)
    assert len(cl) == 3
    assert all("threshold" not in p and "window" not in p for p in cl)


def test_selectivity_ratio_visible_if_pruning_and_when_scoping() -> None:
    doc = _pipeline(
        "select.selectivity_ratio",
        step_try={
            "criterion": ["f_test", "threshold"],
            "when": {
                "criterion": {
                    "f_test": {"alpha": [0.01, 0.05]},
                    "threshold": {"threshold": [0.5, 1.0, 2.0]},
                }
            },
        },
    )
    assert validate_graph(doc, REGISTRY) == []
    search = _search(doc)
    # f_test (2) + threshold (3) = 5
    assert search.size("step").total == 5
    chains = expand_combinations(doc, REGISTRY, "pls")
    assert len(chains) == 5

    f_test = [c.steps[0].params for c in chains if c.steps[0].params["criterion"] == "f_test"]
    thresh = [c.steps[0].params for c in chains if c.steps[0].params["criterion"] == "threshold"]
    assert [p["alpha"] for p in f_test] == [0.01, 0.05]
    assert all("threshold" not in p for p in f_test)
    assert [p["threshold"] for p in thresh] == [0.5, 1.0, 2.0]
    assert all("alpha" not in p for p in thresh)


def test_fixed_parent_prunes_invisible_flat_try_to_single_combination() -> None:
    doc = _pipeline(
        "preprocess.baseline",
        step_params={"method": "rubberband", "poly_order": 3},
        step_try={"poly_order": [1, 2, 3]},
    )
    search = _search(doc)
    assert search.size("step").total == 1
    assert list(search.settings("step")) == [{"method": "rubberband"}]


def test_pruned_count_keeps_valid_combinations_under_max_combinations() -> None:
    """Blind product would be 3 * 10 * 10 * 10 = 3000 (> 1000), pruned count is 10 + 100 + 1 = 111."""
    doc = _pipeline(
        "preprocess.baseline",
        step_try={
            "method": ["polynomial", "als", "rubberband"],
            "poly_order": list(range(1, 11)),
            "lam": [float(10**i) for i in range(1, 11)],
            "p": [0.01 * i for i in range(1, 11)],
        },
    )
    assert validate_graph(doc, REGISTRY) == []
    search = _search(doc)
    assert search.size("step").total == 111
    assert len(expand_combinations(doc, REGISTRY, "pls")) == 111


@pytest.mark.parametrize(
    ("bad_try", "param_id", "reason"),
    [
        ({"when": "not_a_dict"}, "when", "type"),
        ({"when": {"no_such": {"a": {"lam": [1e4]}}}}, "no_such", "unknown"),
        ({"when": {"method": ["als"]}}, "method", "type"),
        ({"when": {"method": {"als": ["lam"]}}}, "method", "type"),
        ({"when": {"method": {"als": {"no_such": [1.0]}}}}, "no_such", "unknown"),
        ({"method": ["als"], "when": {"method": {"als": {"lam": [-1.0]}}}}, "lam", "below_min"),
    ],
)
def test_malformed_when_reports_param_error(
    bad_try: dict[str, Any], param_id: str, reason: str
) -> None:
    doc = _pipeline("preprocess.baseline", step_try=bad_try)
    issues = validate_graph(doc, REGISTRY)
    assert len(issues) == 1
    assert (issues[0].code, issues[0].node_id) == (BLOCK_PARAM_INVALID, "step")
    assert (issues[0].params["param_id"], issues[0].params["reason"]) == (param_id, reason)
    with pytest.raises(ParamError):
        expand_combinations(doc, REGISTRY, "pls")


# ---- Counts are what runs -----------------------------------------------------------------


def _conditional_blocks() -> list[str]:
    return [
        m.block_id
        for m in REGISTRY.metadata()
        if m.block_class in ("preprocess", "data", "select", "model")
        and any(spec.visible_if for _, spec in m.params)
    ]


def _some_values(spec: ParamSpec, rng: np.random.Generator) -> list[Any]:
    """One to three values that the parameter accepts."""
    if spec.choices is not None:
        pool = list(spec.choices)
    elif spec.type == "bool":
        pool = [False, True]
    elif spec.type == "int":
        low = int(spec.min or 1)
        pool = [low, low + 2, low + 4]  # odd when the lowest is
    elif spec.type == "float":
        low = cast(float, spec.default) if spec.min is None else spec.min
        # 1 and 1.0 are one value of this parameter
        pool = [v for v in (low, low * 2 + 0.01, 1, 1.0) if spec.max is None or v <= spec.max]
    else:
        return [spec.default if isinstance(spec.default, str) else [[1.0, 2.0]]]
    picked = rng.permutation(len(pool))[: rng.integers(1, 4)]
    return [pool[i] for i in picked]


@pytest.mark.parametrize("block_id", _conditional_blocks())
def test_the_count_is_the_number_of_settings_that_run(block_id: str) -> None:
    """For random values to try, with and without ``when``, and random stored settings."""
    params = dict(REGISTRY.meta(block_id).params)
    tuning = getattr(REGISTRY.get(block_id), "tuning_param", None)
    children: dict[str, list[str]] = {}
    for name, spec in params.items():
        if spec.visible_if is not None:
            children.setdefault(spec.visible_if[0], []).append(name)
    rng = np.random.default_rng(12)
    for case in range(120):
        stored = {n: _some_values(s, rng)[0] for n, s in params.items() if rng.random() < 0.4}
        tried: dict[str, Any] = {
            n: _some_values(s, rng) for n, s in params.items() if rng.random() < 0.4
        }
        if case % 2:
            tried["when"] = {
                parent: {
                    str(value): {
                        n: _some_values(params[n], rng)
                        for n in names
                        if n != tuning and rng.random() < 0.7
                    }
                    for value in params[parent].choices or ()
                }
                for parent, names in children.items()
            }
        doc = json.loads(json.dumps(_pipeline(block_id, stored, tried)))
        search = _search(doc)
        settings = list(search.settings("step"))
        assert search.size("step").total == len(settings) >= 1, (stored, tried)


def test_one_method_with_its_own_values_runs_these_values() -> None:
    doc = _pipeline(
        "preprocess.baseline",
        step_try={"method": ["als"], "when": {"method": {"als": {"lam": [1e4, 1e5]}}}},
    )
    assert validate_graph(doc, REGISTRY) == []
    chains = expand_combinations(doc, REGISTRY, "pls")
    assert [c.steps[0].params for c in chains] == [
        {"method": "als", "lam": 1e4},
        {"method": "als", "lam": 1e5},
    ]


def test_component_counts_cannot_be_different_per_method() -> None:
    """One fit gives every count, so they stay on the model; dropping them would be silent."""
    doc = _pipeline("preprocess.snv")
    doc["nodes"][2] = {
        "node_id": "pls",
        "block_id": "model.pca_lda",
        "params": {},
        "try": {"when": {"solver": {"svd": {"n_components": [1, 2]}}}},
    }
    issues = validate_graph(doc, REGISTRY)
    assert [(i.code, i.node_id) for i in issues] == [(BLOCK_PARAM_INVALID, "pls")]
    assert (issues[0].params["param_id"], issues[0].params["reason"]) == (
        "n_components",
        "constraint",
    )


def test_a_huge_list_of_methods_is_refused_at_once() -> None:
    many = list(range(1, 1001))
    doc = _pipeline(
        "preprocess.savgol",
        step_try={
            "window": many,
            "polyorder": many,
            "deriv": many,
            "when": {"window": {}, "polyorder": {}, "deriv": {}},
        },
    )
    issues = validate_graph(doc, REGISTRY)
    assert [(i.code, i.node_id) for i in issues] == [(BLOCK_PARAM_INVALID, "step")]
