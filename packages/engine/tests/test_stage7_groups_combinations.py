# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage7_groups_combinations.py
"""Executable groups, values to try and their combinations (Stage 7.2, plan_phase7.md §6.7,
§6.8, §14.3): the graph rules, the reference counts, the limits and the shuffled-Y test."""

from __future__ import annotations

import itertools
import json
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, State, parse_params, port
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.model.pls import predict_sweep
from vibechem_core.blocks.validate import ValidationBlock
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError, VibeChemError
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.registry import Registry
from vibechem_engine import compiler
from vibechem_engine.api.estimates import NodeLimits, estimate_pipeline, pipeline_limits
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.compiler.combinations import (
    CandidateChain,
    expand_combinations,
    validation_targets,
)
from vibechem_engine.formats import ProjectFile
from vibechem_engine.graph import GraphIssue, GraphNode, SearchGraph, known_metas, validate_graph
from vibechem_engine.graph.groups import MAX_COMBINATIONS, ROW_BLOCKS


class _Plot(Block):
    block_id = "plot.test"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        return None


def _registry() -> Registry:
    registry = default_registry()
    for block in (ValidationBlock, _Plot):
        if block.block_id not in registry:
            registry.register(block)
    return registry


REGISTRY = _registry()
SG6: dict[str, Any] = {"window": [5, 15, 25], "deriv": [1, 2]}
NESTED: list[dict[str, Any]] = [
    {"id": "n", "type": "kfold", "params": {"k": 5}, "inner": {"type": "kfold", "params": {"k": 5}}}
]
Spec = tuple[str, dict[str, Any]]  # block, try


def _doc(
    nodes: dict[str, Spec],
    wires: Sequence[str],
    *groups: dict[str, Any],
    tests: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """``src`` (data), ``nodes`` and ``val`` (Validation); a wire is ``"a b"``: a's first
    output with the type of b's first input goes into that input."""
    blocks: dict[str, Spec] = {
        "src": ("data.dataset", {}),
        **nodes,
        "val": ("validate.validation", {}),
    }

    def edge(i: int, wire: str) -> dict[str, Any]:
        a, b = wire.split()
        port_id = "model" if b == "val" else "spectra"
        return {"edge_id": f"e{i}", "from_node": a, "from_port": port_id, "to_node": b, "to_port": port_id}  # fmt: skip

    params: dict[str, dict[str, Any]] = {"src": {"dataset_id": "ds_1"}}
    if tests is not None:
        params["val"] = {"tests": json.dumps(tests)}
    return {
        "nodes": [
            {"node_id": n, "block_id": b, "params": params.get(n, {}), **({"try": t} if t else {})}
            for n, (b, t) in blocks.items()
        ],
        "edges": [edge(i, w) for i, w in enumerate(wires)],
        "groups": list(groups),
    }


def _group(kind: str, members: str, group_id: str = "g", **options: Any) -> dict[str, Any]:
    return {"group_id": group_id, "kind": kind, "members": members.split(), **options}


STEPS: dict[str, Spec] = {
    "snv": ("preprocess.snv", {}),
    "sg": ("preprocess.savgol", SG6),
    "auto": ("preprocess.autoscale", {}),
    "pls": ("model.pls", {}),
}
AROUND = ("src g", "g pls", "pls val")
FREE = ("snv", "msc", "savgol", "detrend", "smooth", "baseline")


def _free(n: int, **options: Any) -> dict[str, Any]:
    """``best_of`` over ``n`` different steps with one setting each, no scaling among them."""
    nodes: dict[str, Spec] = {name: (f"preprocess.{name}", {}) for name in FREE[:n]}
    nodes["pls"] = ("model.pls", {})
    return _doc(nodes, AROUND, _group("best_of", " ".join(FREE[:n]), scaling_last=False, **options))


def _expand(doc: dict[str, Any], target: str = "pls") -> list[CandidateChain]:
    """The combinations, after checking that listing and counting agree and none repeats."""
    chains = expand_combinations(doc, REGISTRY, target)
    search = SearchGraph(doc, known_metas(doc, REGISTRY), REGISTRY)
    path = search.path(target)
    assert path is not None
    assert search.path_size(path) == len(chains)
    keys = {json.dumps([(s.block_id, dict(s.params)) for s in c.steps]) for c in chains}
    assert len(keys) == len(chains)
    assert expand_combinations(doc, REGISTRY, target) == chains
    return chains


def _issues(doc: dict[str, Any]) -> list[tuple[str, str | None]]:
    return [(i.code, i.node_id) for i in validate_graph(doc, REGISTRY)]


def _issue(doc: dict[str, Any]) -> GraphIssue:
    [issue] = validate_graph(doc, REGISTRY)
    return issue


def _names(chain: CandidateChain) -> str:
    return " ".join(s.node_id for s in chain.steps)


# ---- Reference counts (§6.7) ----------------------------------------------------------


@pytest.mark.parametrize(
    ("options", "wires", "count"),
    [
        ({"scaling_last": False}, (), 71),
        ({"scaling_last": True}, (), 40),
        ({"scaling_last": False}, ("snv sg",), 20),
        ({"scaling_last": False, "ties": [["snv", "sg"]]}, (), 20),
        ({"scaling_last": False, "ties": [["snv", "sg"]]}, ("snv sg",), 20),
        ({"scaling_last": True}, ("snv sg",), 14),
        ({"scaling_last": False}, ("snv sg", "sg auto"), 6),
        ({"scaling_last": False, "allow_skip": False}, (), 36),
        ({"scaling_last": True, "allow_skip": False}, (), 12),
    ],
)
def test_best_of_three_steps(options: dict[str, Any], wires: tuple[str, ...], count: int) -> None:
    doc = _doc(STEPS, [*AROUND, *wires], _group("best_of", "snv sg auto", **options))
    assert _issues(doc) == []
    assert len(_expand(doc)) == count


def test_all_of_the_three_steps() -> None:
    doc = _doc(STEPS, AROUND, _group("all_of", "snv sg auto"))
    chains = _expand(doc)
    assert {_names(c) for c in chains} == {"snv sg auto pls"}
    assert [(c.steps[1].params["window"], c.steps[1].params["deriv"]) for c in chains] == [
        (w, d) for w in (5, 15, 25) for d in (1, 2)
    ]


def test_scaling_last_keeps_scaling_behind_every_other_step() -> None:
    doc = _doc(STEPS, AROUND, _group("best_of", "auto snv sg"))
    for chain in _expand(doc):
        ids = _names(chain).split()
        assert "auto" not in ids or ids.index("auto") == len(ids) - 2


@pytest.mark.parametrize(("n", "count"), [(3, 16), (4, 65), (5, 326)])
def test_free_order(n: int, count: int) -> None:
    doc = _free(n)
    assert _issues(doc) == []
    chains = _expand(doc)
    assert len(chains) == count
    # independent: every ordered subset
    orders = {" ".join([*o, "pls"]) for k in range(n + 1) for o in itertools.permutations(FREE[:n], k)}  # fmt: skip
    assert {_names(c) for c in chains} == orders


def test_six_free_steps_are_refused_with_what_to_tie() -> None:
    doc = _free(6)
    issue = _issue(doc)
    assert (issue.code, issue.node_id) == ("PIPELINE_TOO_MANY_COMBINATIONS", "val")
    assert issue.params["n_combinations"] == 1957
    assert issue.params["limit"] == MAX_COMBINATIONS == 1000
    assert issue.params["n_tied"] == 326
    with pytest.raises(VibeChemError) as refused:
        expand_combinations(doc, REGISTRY, "pls")
    assert refused.value.code == "PIPELINE_TOO_MANY_COMBINATIONS"
    doc["groups"][0]["ties"] = [issue.params["tie"]]
    assert _issues(doc) == []
    assert len(_expand(doc)) == 326


def test_a_huge_group_is_counted_without_listing_it() -> None:
    values = list(range(3, 1000, 2))
    nodes: dict[str, Spec] = {f"s{i}": ("preprocess.savgol", {"window": values}) for i in range(12)}
    nodes["pls"] = ("model.pls", {})
    issue = _issue(_doc(nodes, AROUND, _group("best_of", " ".join(list(nodes)[:12]))))
    assert issue.code == "PIPELINE_TOO_MANY_COMBINATIONS"
    assert cast(int, issue.params["n_combinations"]) > 10**30


def test_one_of_a_pair_or_a_single_step() -> None:
    nodes: dict[str, Spec] = {**STEPS, "sg": ("preprocess.savgol", {}), "msc": ("preprocess.msc", {})}  # fmt: skip
    del nodes["auto"]
    groups = (_group("one_of", "pair msc"), _group("all_of", "snv sg", "pair"))
    doc = _doc(nodes, AROUND, *groups)
    assert _issues(doc) == []
    assert [_names(c) for c in _expand(doc)] == ["snv sg pls", "msc pls"]
    doc["groups"][0]["allow_none"] = True
    assert [_names(c) for c in _expand(doc)] == ["snv sg pls", "msc pls", "pls"]


def test_groups_in_a_row_multiply_and_one_after_another_add() -> None:
    nodes: dict[str, Spec] = {
        "snv": ("preprocess.snv", {}),
        "msc": ("preprocess.msc", {}),
        "sg1": ("preprocess.savgol", {"window": [5, 15, 25]}),
        "sg2": ("preprocess.smooth", {"sigma": [5.0, 15.0, 25.0]}),
        "auto": ("preprocess.autoscale", {}),
        "pareto": ("preprocess.pareto", {}),
        "pls": ("model.pls", {}),
    }
    doc = _doc(
        nodes,
        ["src g1", "g1 g2", "g2 g3", "g3 pls", "pls val"],
        _group("one_of", "snv msc", "g1", allow_none=True),
        _group("one_of", "sg1 sg2", "g2", allow_none=True),
        _group("one_of", "auto pareto", "g3", allow_none=True),
    )
    assert _issues(doc) == []
    assert len(_expand(doc)) == 3 * 7 * 3 == 63
    search = SearchGraph(doc, known_metas(doc, REGISTRY), REGISTRY)
    assert search.sequential_size(search.path("pls") or ()) == 13


# ---- Values to try --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("tried", "values"),
    [
        ({"from": 1, "to": 20, "step": 1}, tuple(range(1, 21))),
        ({"from": 2, "to": 9, "step": 3}, (2, 5, 8)),
        ({"from": 1, "to": 20}, tuple(range(1, 21))),
        ([3, 7, 3], (3, 7)),
    ],
)
def test_lv_counts_stay_on_the_model(tried: Any, values: tuple[int, ...]) -> None:
    doc = _doc({**STEPS, "pls": ("model.pls", {"n_components": tried})}, AROUND,
               _group("best_of", "snv sg auto"))  # fmt: skip
    chains = _expand(doc)
    assert len(chains) == 40
    for chain in chains:
        assert chain.tuning_values == values
        assert chain.steps[-1].params == {"n_components": max(values), "n_components_mode": "search_max"}  # fmt: skip


def test_other_model_parameters_need_their_own_fits() -> None:
    nodes: dict[str, Spec] = {"ridge": ("model.ridge", {"alpha": {"from": 0.1, "to": 0.3, "step": 0.1}})}  # fmt: skip
    doc = _doc(nodes, ["src ridge", "ridge val"])
    assert _issues(doc) == []
    chains = _expand(doc, "ridge")
    assert [c.steps[0].params["alpha"] for c in chains] == pytest.approx([0.1, 0.2, 0.3])
    assert {c.tuning_values for c in chains} == {None}


@pytest.mark.parametrize(
    ("tried", "param_id", "reason"),
    [
        ({"window": [5, 6]}, "window", "not_odd"),
        ({"window": []}, "window", "type"),
        ({"window": 5}, "window", "type"),
        ({"window": {"from": 9, "to": 5}}, "window", "constraint"),
        ({"window": {"from": 5, "to": 9, "step": 0}}, "window", "constraint"),
        ({"window": {"from": 5, "until": 9}}, "window", "type"),
        ({"window": {"from": 5, "to": 10**12}}, "window", "constraint"),
        ({"deriv": [0, 5]}, "deriv", "constraint"),
        ({"no_such": [1]}, "no_such", "unknown"),
    ],
)
def test_bad_values_are_issues_of_the_node(
    tried: dict[str, Any], param_id: str, reason: str
) -> None:
    nodes: dict[str, Spec] = {"sg": ("preprocess.savgol", tried), "pls": STEPS["pls"]}
    doc = _doc(nodes, ["src sg", "sg pls", "pls val"])
    issue = _issue(doc)
    assert (issue.code, issue.node_id) == (BLOCK_PARAM_INVALID, "sg")
    assert (issue.params["param_id"], issue.params["reason"]) == (param_id, reason)
    with pytest.raises(ParamError):
        expand_combinations(doc, REGISTRY, "pls")


def test_equal_combinations_are_kept_once() -> None:
    nodes: dict[str, Spec] = {
        "a": ("preprocess.savgol", {"window": [11, 5]}),  # 11 = the default
        "b": ("preprocess.savgol", {}),
        "pls": ("model.pls", {}),
    }
    doc = _doc(nodes, AROUND, _group("one_of", "a b"))
    chains = expand_combinations(doc, REGISTRY, "pls")
    assert [_names(c) for c in chains] == ["a pls", "a pls"]


def test_steps_with_different_references_are_not_equal() -> None:
    nodes: dict[str, Spec] = {
        "a": ("preprocess.msc", {}),
        "b": ("preprocess.msc", {}),
        "ref": ("data.dataset", {}),
        "pls": ("model.pls", {}),
    }
    doc = _doc(nodes, AROUND, _group("one_of", "a b"))
    doc["nodes"][3]["params"] = {"dataset_id": "ds_2"}
    assert len(expand_combinations(doc, REGISTRY, "pls")) == 1
    doc["edges"].append(
        {
            "edge_id": "r",
            "from_node": "ref",
            "from_port": "spectra",
            "to_node": "b",
            "to_port": "reference",
        }
    )
    assert _issues(doc) == []
    assert len(expand_combinations(doc, REGISTRY, "pls")) == 2


# ---- Wires ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "wires",
    [
        ("src g", "g pls", "pls val"),
        ("src snv", "auto pls", "pls val"),
        ("src snv", "src sg", "src auto", "snv pls", "pls val"),
    ],
)
def test_a_group_is_wired_as_a_whole_or_by_its_members(wires: tuple[str, ...]) -> None:
    doc = _doc(STEPS, wires, _group("best_of", "snv sg auto"))
    assert _issues(doc) == []
    assert len(_expand(doc)) == 40


def test_steps_outside_the_group_are_in_every_chain() -> None:
    nodes: dict[str, Spec] = {**STEPS, "cut": ("preprocess.cut", {}), "vip": ("select.vip", {})}
    doc = _doc(nodes, ["src cut", "cut g", "g vip", "vip pls", "pls val"],
               _group("one_of", "snv auto"))  # fmt: skip
    del doc["nodes"][2]  # the unused savgol
    assert [_names(c) for c in _expand(doc)] == ["cut snv vip pls", "cut auto vip pls"]


def test_only_steps_after_the_folded_rows_are_in_the_chains() -> None:
    """As the compiler's plan: a split's training rows and averaged rows are what is folded."""
    nodes: dict[str, Spec] = {
        "snv": ("preprocess.snv", {}),
        "avg": ("data.average", {}),
        "sg": ("preprocess.savgol", {}),
        "pls": ("model.pls", {}),
    }
    doc = _doc(nodes, ["src snv", "snv avg", "avg sg", "sg pls", "pls val"])
    assert [_names(c) for c in _expand(doc)] == ["sg pls"]
    plan = compile_pipeline(doc, REGISTRY).validations["val"]
    assert plan.models[0].nodes == ("sg", "pls")
    assert compiler._ROW_BLOCKS == ROW_BLOCKS  # pyright: ignore[reportPrivateUsage]


def test_a_group_of_models_ends_the_way() -> None:
    nodes: dict[str, Spec] = {
        "snv": ("preprocess.snv", {}),
        "pls": ("model.pls", {"n_components": [2, 4]}),
        "ridge": ("model.ridge", {"alpha": [1.0, 10.0]}),
    }
    group = _group("one_of", "pls ridge")
    for last in (["g val"], ["pls val", "ridge val"]):
        doc = _doc(nodes, ["src snv", "snv g", *last], group)
        assert _issues(doc) == []
        assert validation_targets(doc, REGISTRY, "val") == ["g"]
        chains = _expand(doc, "g")
        assert [_names(c) for c in chains] == ["snv pls", "snv ridge", "snv ridge"]
        assert [c.tuning_values for c in chains] == [(2, 4), None, None]


# ---- Rules (§6.7) ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "block_id", "reason"),
    [
        ("best_of", "data.dataset", "not_a_step"),
        ("all_of", "split.random", "not_a_step"),
        ("best_of", "plot.test", "not_a_step"),
        ("one_of", "validate.kfold", "not_a_step"),
        ("one_of", "explore.pca", "not_a_step"),
        ("best_of", "data.average", "rows_change"),
        ("best_of", "model.ridge", "model"),
        ("all_of", "model.ridge", "model"),
    ],
)
def test_rule_1_members_are_steps_that_keep_the_rows(kind: str, block_id: str, reason: str) -> None:
    doc = _doc({**STEPS, "x": (block_id, {})}, AROUND, _group(kind, "snv sg auto x"))
    found = [i for i in validate_graph(doc, REGISTRY) if i.code == "PIPELINE_GROUP_MEMBER_INVALID"]
    assert [(i.node_id, i.params["reason"]) for i in found] == [("x", reason)]


def test_rule_1_removing_rows_is_refused_as_a_setting_or_as_a_value_to_try() -> None:
    nodes: dict[str, Spec] = {**STEPS, "x": ("data.impute", {})}
    doc = _doc(nodes, AROUND, _group("best_of", "snv sg auto x"))
    assert _issues(doc) == []
    doc["nodes"][5]["params"] = {"action": "remove_rows"}
    assert _issues(doc) == [("PIPELINE_GROUP_MEMBER_INVALID", "x")]
    doc["nodes"][5] |= {"params": {}, "try": {"action": ["impute", "remove_rows"]}}
    assert _issues(doc) == [("PIPELINE_GROUP_MEMBER_INVALID", "x")]


def test_rule_1_steps_and_models_do_not_mix() -> None:
    nodes: dict[str, Spec] = {"snv": ("preprocess.snv", {}), "pls": ("model.pls", {})}
    [issue] = [
        i for i in validate_graph(_doc(nodes, ["src g", "g val"], _group("one_of", "snv pls")), REGISTRY)
        if i.code == "PIPELINE_GROUP_MEMBER_INVALID"
    ]  # fmt: skip
    assert (issue.node_id, issue.params["reason"]) == ("snv", "mixed")


def test_rule_2_two_levels_at_most() -> None:
    groups = [
        _group("best_of", "snv g2"),
        _group("best_of", "sg g3", "g2"),
        _group("all_of", "auto", "g3"),
    ]
    issue = _issue(_doc(STEPS, AROUND, *groups))
    assert issue.code == "PIPELINE_GROUP_TOO_DEEP"
    assert issue.params["group_id"] == "g3"
    two = _doc(STEPS, AROUND, _group("best_of", "snv g2"), _group("best_of", "sg auto", "g2"))
    assert _issues(two) == []


@pytest.mark.parametrize(
    ("kind", "members", "minimum"),
    [("best_of", "snv", 2), ("one_of", "snv", 2), ("best_of", "", 2), ("all_of", "", 1)],
)
def test_rule_3_a_group_needs_members(kind: str, members: str, minimum: int) -> None:
    nodes: dict[str, Spec] = {n: STEPS[n] for n in ("snv", "pls")}
    doc = _doc(
        nodes, AROUND if members else ["src snv", "snv pls", "pls val"], _group(kind, members)
    )
    issue = _issue(doc)
    assert issue.code == "PIPELINE_GROUP_TOO_SMALL"
    assert issue.params["minimum"] == minimum
    assert issue.to_dict()["message_key"] == "errors.pipeline.group_too_small"


@pytest.mark.parametrize(
    ("kind", "ties", "wrong"),
    [
        ("best_of", [["snv", "sg"], ["snv", "auto"]], ["snv", "auto"]),
        ("best_of", [["snv", "auto"], ["sg", "auto"]], ["sg", "auto"]),
        ("best_of", [["snv", "sg"], ["sg", "snv"]], ["sg", "snv"]),
        ("all_of", [["sg", "snv"]], ["sg", "snv"]),
        ("one_of", [["snv", "sg"]], ["snv", "sg"]),
    ],
)
def test_rule_4_ties_make_one_order(kind: str, ties: list[list[str]], wrong: list[str]) -> None:
    issue = _issue(_doc(STEPS, AROUND, _group(kind, "snv sg auto", ties=ties)))
    assert issue.code == "PIPELINE_GROUP_TIES_INVALID"
    assert issue.params["tie"] == wrong


def test_rule_4_wires_tie_a_nested_group_too() -> None:
    groups = [_group("best_of", "g2 sg auto"), _group("one_of", "snv msc", "g2")]
    nodes: dict[str, Spec] = {**STEPS, "msc": ("preprocess.msc", {})}
    doc = _doc(nodes, [*AROUND, "g2 sg"], *groups)
    assert _issues(doc) == []
    assert {_names(c) for c in _expand(doc)} == {
        "pls", "snv sg pls", "msc sg pls", "auto pls", "snv sg auto pls", "msc sg auto pls",
    }  # fmt: skip


def test_rule_5_no_plot_right_after_an_open_group() -> None:
    nodes: dict[str, Spec] = {**STEPS, "plot": ("plot.test", {})}
    doc = _doc(nodes, [*AROUND, "g plot"], _group("best_of", "snv sg auto"))
    issue = _issue(doc)
    assert (issue.code, issue.node_id) == ("PIPELINE_GROUP_UNRESOLVED", "plot")
    # an ``all_of`` with one setting per step has nothing left to choose
    closed = _doc({**nodes, "sg": ("preprocess.savgol", {})}, [*AROUND, "g plot"],
                  _group("all_of", "snv sg auto"))  # fmt: skip
    assert _issues(closed) == []


def test_an_open_group_needs_validation() -> None:
    doc = _doc(STEPS, ["src g", "g pls"], _group("best_of", "snv sg auto"))
    doc["nodes"].pop()
    issue = _issue(doc)
    assert issue.code == "PIPELINE_VALIDATION_REQUIRED"
    assert issue.params == {"group_id": "g", "reason": "no_validation"}
    doc["groups"][0] = _group("all_of", "snv sg auto")  # the savgol still has 6 settings
    assert _issues(doc) == [("PIPELINE_VALIDATION_REQUIRED", None)]
    del doc["nodes"][2]["try"]
    assert _issues(doc) == []


def test_a_group_before_new_rows_cannot_be_chosen() -> None:
    nodes: dict[str, Spec] = {**STEPS, "avg": ("data.average", {})}
    doc = _doc(nodes, ["src g", "g avg", "avg pls", "pls val"], _group("best_of", "snv sg auto"))
    issue = _issue(doc)
    assert issue.code == "PIPELINE_VALIDATION_REQUIRED"
    assert issue.params["reason"] == "rows_change"


def test_a_group_is_fed_by_one_stream() -> None:
    wires = ["g pls", "pls val"]
    nodes: dict[str, Spec] = {**STEPS, "cut": ("preprocess.cut", {})}
    group = _group("best_of", "snv sg auto")
    assert ("PIPELINE_REQUIRED_INPUT_MISSING", "snv") in _issues(_doc(STEPS, wires, group))
    two = _doc(nodes, ["src cut", "cut snv", "src sg", *wires], group)
    assert _issues(two) == [("PIPELINE_INPUT_MULTIPLE_EDGES", "sg")]


def test_a_cycle_through_a_group() -> None:
    nodes: dict[str, Spec] = {**STEPS, "cut": ("preprocess.cut", {})}
    doc = _doc(nodes, ["snv cut", "cut sg", "g pls", "pls val"], _group("best_of", "snv sg auto"))
    assert "PIPELINE_CYCLE" in {code for code, _ in _issues(doc)}


@pytest.mark.parametrize(
    "groups",
    [
        [_group("best_of", "snv gone")],
        [_group("best_of", "snv sg snv")],
        [_group("best_of", "snv sg"), _group("one_of", "sg auto", "g2")],
        [_group("best_of", "snv g2"), _group("best_of", "sg g", "g2")],
        [_group("best_of", "snv sg", ties=[["snv", "auto"]])],
        [_group("best_of", "snv sg"), _group("one_of", "auto pls")],
    ],
)
def test_malformed_groups_raise(groups: list[dict[str, Any]]) -> None:
    with pytest.raises(ValueError, match="group"):
        validate_graph(_doc(STEPS, [], *groups), REGISTRY)


def test_frames_saved_before_stay_frames() -> None:
    """A group without ``kind`` changes nothing, not even with one member or a model."""
    doc = _doc({"snv": STEPS["snv"], "pls": STEPS["pls"]}, ["src snv", "snv pls", "pls val"])
    doc["groups"] = [{"group_id": "grp_1", "label": "Prep", "node_ids": ["snv", "pls"]}]
    assert _issues(doc) == []
    assert [_names(c) for c in _expand(doc)] == ["snv pls"]


def test_node_fields_keep_their_file_names() -> None:
    node = GraphNode.model_validate(
        {
            "node_id": "a",
            "block_id": "model.pls",
            "try": {"n_components": [1, 2]},
            "auto_run_override": "wait",
        }
    )
    dumped = node.model_dump(by_alias=True)
    assert dumped["try"] == {"n_components": [1, 2]}
    assert dumped["auto_run_override"] == "wait"
    assert GraphNode.model_validate(dumped) == node


# ---- Limits (§6.6) --------------------------------------------------------------------


@pytest.fixture
def limits_of(tmp_path: Path) -> Callable[..., NodeLimits]:
    folder = tmp_path / "data" / "ds_1"
    folder.mkdir(parents=True)
    values = {"n_samples": 60, "n_variables": 400}
    state: dict[str, Any] = {"state_version": 1, "values": values, "arrays": []}
    (folder / "state.json").write_text(json.dumps(state), encoding="utf-8")
    project = ProjectFile(
        format_version=1,
        project_id="prj_test",
        name="Test",
        created_at="2026-12-24T00:00:00Z",
        updated_at="2026-12-24T00:00:00Z",
        datasets=("ds_1",),
        pipelines=(),
    )

    def limits(doc: dict[str, Any], node_id: str = "val", **kwargs: Any) -> NodeLimits:
        found = pipeline_limits(tmp_path, project, doc, REGISTRY, free_memory=2**36, **kwargs)
        estimates = estimate_pipeline(tmp_path, project, doc, REGISTRY)
        assert estimates.keys() == found.keys()
        assert (estimates[node_id] is None) == (found[node_id].fits is None)
        return found[node_id]

    return limits


SEARCH_36 = _group("best_of", "snv sg auto", scaling_last=False, allow_skip=False)
KFOLD: dict[str, Any] = {"type": "kfold", "params": {"k": 5}}
PERM: dict[str, Any] = {"id": "p", "type": "permutation", "params": {"n_permutations": 99, "folds": KFOLD}}  # fmt: skip


@pytest.mark.parametrize(
    ("group", "tests", "fits", "limit"),
    [
        (SEARCH_36, NESTED, 1086, 500),
        (SEARCH_36, [{"id": "a", **KFOLD}], 5 * 36 + 1, 500),
        (None, [{"id": "a", **KFOLD}], 6, 1000),
        (None, NESTED, 6 * 6, 500),
        (None, [{"id": "r", "type": "repeated_kfold", "params": {"k": 5, "repeats": 4}}], 21, 1000),
        (None, [{"id": "l", "type": "loo"}], 61, 1000),
        (None, [PERM], 5 * 99 + 1, 2000),
        (SEARCH_36, [PERM], 5 * 99 * 36 + 1, 2000),
        (None, [{"id": "t", "type": "test_set"}], 2, 1000),
        (SEARCH_36, [{"id": "t", "type": "test_set", "inner": KFOLD}], 5 * 36 + 1, 500),
        (None, [{"id": "a", **KFOLD}, PERM], 6 + 496, 2000),
    ],
)
def test_fits_of_a_validation_node(
    limits_of: Callable[..., NodeLimits],
    group: dict[str, Any] | None,
    tests: list[dict[str, Any]],
    fits: int,
    limit: int,
) -> None:
    if group is not None:
        doc = _doc(STEPS, AROUND, group, tests=tests)
    else:
        doc = _doc({"pls": STEPS["pls"]}, ["src pls", "pls val"], tests=tests)
    got = limits_of(doc)
    assert (got.fits, got.values) == (fits, fits * 60 * 400)
    assert got.fits_limit == limit
    assert got.wait_reason == ("fits" if fits > limit else None)


def test_every_wired_model_is_counted_with_its_own_weight(
    limits_of: Callable[..., NodeLimits],
) -> None:
    nodes: dict[str, Spec] = {"pls": ("model.pls", {}), "lasso": ("model.lasso", {})}
    wires = ["src pls", "src lasso", "pls val", "lasso val"]
    got = limits_of(_doc(nodes, wires))
    lasso = 4 * 60**0.5
    assert got.fits == 12
    assert got.values == pytest.approx((6 * 1 + 6 * lasso) * 60 * 400)
    grouped = limits_of(_doc(nodes, ["src g", "g val"], _group("one_of", "pls lasso")))
    assert grouped.fits == 11
    assert grouped.values == pytest.approx(11 * (1 + lasso) / 2 * 60 * 400)


def test_values_to_try_multiply_the_fits_and_lv_counts_do_not(
    limits_of: Callable[..., NodeLimits],
) -> None:
    nodes: dict[str, Spec] = {
        "sg": STEPS["sg"],
        "pls": ("model.pls", {"n_components": {"from": 1, "to": 20}}),
    }
    assert limits_of(_doc(nodes, ["src sg", "sg pls", "pls val"])).fits == 5 * 6 + 1


def test_too_many_or_unknown_fits_wait(limits_of: Callable[..., NodeLimits]) -> None:
    got = limits_of(_free(6))
    assert (got.fits, got.wait_reason) == (5 * 1957 + 1, "fits")
    column = [{"id": "c", "type": "from_column", "params": {"column": "batch"}}]
    for tests in (column, [{"id": "c", "type": "no_such_test"}]):
        doc = _doc({"pls": STEPS["pls"]}, ["src pls", "pls val"], tests=tests)
        got = limits_of(doc)
        assert (got.fits, got.wait_reason) == (None, "unknown")


def test_tests_on_the_node_count_like_tests_in_its_parameters(
    limits_of: Callable[..., NodeLimits],
) -> None:
    doc = _doc(STEPS, AROUND, SEARCH_36)
    doc["nodes"][-1]["tests"] = NESTED
    assert limits_of(doc).fits == 1086


def test_members_get_the_size_of_what_feeds_the_group(limits_of: Callable[..., NodeLimits]) -> None:
    doc = _doc(STEPS, AROUND, SEARCH_36)
    for node_id in ("snv", "sg", "auto", "pls"):
        assert limits_of(doc, node_id).values == 60 * 400


# ---- Leakage: nested CV over combinations on shuffled Y (§6.7, §14.3) --------------------


def _sweep(
    chain: CandidateChain, train: SpectralDataset, test: SpectralDataset
) -> NDArray[np.float64]:
    """Predictions of the ``test`` rows for each LV count to try: every step and the model are
    fitted on the ``train`` rows only."""
    for step in chain.steps[:-1]:
        block = cast(Any, REGISTRY.get(step.block_id)())
        params = parse_params(cast(type[Any], block.params_type), step.params)
        state: dict[str, Any] = {"state": block.fit(train, params)} if block.fitted else {}
        done: list[Any] = [block.apply(part, params, **state) for part in (train, test)]
        train, test = (cast(SpectralDataset, d["spectra"] if type(d) is dict else d) for d in done)
    model = cast(Any, REGISTRY.get(chain.steps[-1].block_id)())
    params = parse_params(cast(type[Any], model.params_type), chain.steps[-1].params)
    fitted = cast(State, model.fit(train, params))
    assert chain.tuning_values is not None
    return predict_sweep(fitted, test)[list(chain.tuning_values), :, 0]


def _cv_errors(
    chains: Sequence[CandidateChain], data: SpectralDataset, folds: Sequence[NDArray[np.intp]]
) -> NDArray[np.float64]:
    """Squared error of every combination and LV count, summed over the ``folds``."""
    assert data.y is not None
    total = 0.0
    for held in folds:
        kept = np.setdiff1d(np.arange(data.n_samples), held)
        parts = data.subset(kept), data.subset(held)
        predicted = np.stack([_sweep(c, *parts) for c in chains])
        total = total + ((predicted - data.y[held, 0]) ** 2).sum(axis=2)
    return np.asarray(total)


def test_nested_cv_over_combinations_does_not_beat_the_mean_on_shuffled_y() -> None:
    """Y is shuffled, so nothing can be learned: the outer error of nested CV must not be below
    that of guessing the training mean. The control is the winning combination's error on the
    folds that chose it, which is lower: that is the bias the outer folds remove."""
    raw = load_reference_dataset("gasoline_nir")
    nodes: dict[str, Spec] = {
        "snv": ("preprocess.snv", {}),
        "sg": ("preprocess.savgol", {"window": [7, 11]}),
        "auto": ("preprocess.autoscale", {}),
        "pls": ("model.pls", {"n_components": {"from": 1, "to": 4}}),
    }
    chains = _expand(_doc(nodes, AROUND, _group("best_of", "snv sg auto")))
    assert len(chains) == 16
    n = 40
    nested: list[float] = []
    chosen_and_reported: list[float] = []
    for seed in range(8):
        rng = np.random.default_rng(seed)
        y = rng.permutation(raw.target.astype(np.float64)[:n])
        data = SpectralDataset(
            raw.spectra[:n, ::10],
            Axis(raw.axis[::10], "nm"),
            signal_unit="absorbance",
            sample_ids=[f"g{i}" for i in range(n)],
            row_index=np.arange(n),
            source_id="gas",
            y=y[:, None],
            y_columns=["octane"],
            y_units=["RON"],
        )
        outer = np.array_split(rng.permutation(n), 5)
        squared = guessed = 0.0
        for held in outer:
            kept = np.setdiff1d(np.arange(n), held)
            train, test = data.subset(kept), data.subset(held)
            inner = np.array_split(rng.permutation(kept.size), 5)
            errors = _cv_errors(chains, train, inner)
            best, lv = np.unravel_index(int(np.argmin(errors)), errors.shape)
            squared += float(((_sweep(chains[best], train, test)[lv] - y[held]) ** 2).sum())
            guessed += float(((y[kept].mean() - y[held]) ** 2).sum())
        nested.append((squared / guessed) ** 0.5)
        winner = float(_cv_errors(chains, data, outer).min())
        chosen_and_reported.append((winner / guessed) ** 0.5)
    assert np.mean(nested) >= 1.0, nested
    assert np.mean(chosen_and_reported) < np.mean(nested), (chosen_and_reported, nested)
