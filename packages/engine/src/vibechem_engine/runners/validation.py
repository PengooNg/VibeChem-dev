# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/validation.py
"""``validate.validation`` as pipeline documents (ADR-013).

Every model wired into a node ``V`` becomes one sub-run of :func:`model_pipeline`: the nodes
upstream of the model and, per test ``t``, the existing validation blocks that run it::

    fold test        V.t.folds -> V.t (validate.cv)
    with inner       V.t.folds -> V.t (validate.nested_cv, inner_folds = the inner test)
    test_set         V.t.split -> V.t (validate.test_set); inner: V.t.inner_folds -> V.t.inner
    permutation      V.t.folds -> V.t (validate.permutation)

So a test's numbers are those of the hand-built pipeline with these node ids, the compiler
checks each sub-run for leakage, and a failing model cannot stop its siblings. All sub-runs
get the run's root seed and a seed follows its node id: the models are tested on the same
folds, and the order of the tests changes nothing. With a ``test_set`` the model's subgraph
and every fold hang on ``V.t.split``'s ``train`` output.

When the first test is nested, no single LV count was chosen: ``V.t.final`` repeats the inner
test on all allowed rows to choose the settings of the ``model`` output.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Mapping, Sequence
from typing import Any, cast

from vibechem_core.block import (  # fmt: skip
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    State,
    parse_params,
)
from vibechem_core.blocks.model.pls import truncate
from vibechem_core.blocks.validate import (
    ModelRun,
    ValidationBlock,
    ValidationFolds,
    ValidationParams,
    ValidationTest,
    dump_tests,
    parse_tests,
)
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.grid_search import GridSearch
from vibechem_core.blocks.validate.nested_cv import NestedCV
from vibechem_core.blocks.validate.permutation import PermutationTest
from vibechem_core.blocks.validate.test_set import TestSet
from vibechem_core.blocks.validate.validation import cv_params, folds_params
from vibechem_core.data import FoldSet, Results
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.registry import Registry
from vibechem_engine.compiler import STATE, ModelPath, ValidationPlan
from vibechem_engine.compiler.leakage import ancestors
from vibechem_engine.ports import refuses_unsupervised_model

__all__ = [
    "VALIDATION",
    "check_model",
    "check_validation",
    "model_pipeline",
    "model_run",
    "validation_registry",
    "with_test_text",
]

type Wire = tuple[str, str, str, str]  # (from node, port, to node, port)

VALIDATION = ValidationBlock.block_id
_BLOCKS: tuple[type[Block], ...] = (
    CrossValidation,
    GridSearch,
    NestedCV,
    TestSet,
    PermutationTest,
    ValidationFolds,
)


def with_test_text(pipeline: Mapping[str, Any]) -> Mapping[str, Any]:
    """``pipeline`` with every ``tests`` list as the JSON text the block's parameter holds."""
    if all(n["block_id"] != VALIDATION for n in pipeline["nodes"]):
        return pipeline
    nodes = [
        {**n, "params": {**n["params"], "tests": dump_tests(n["params"]["tests"])}}
        if n["block_id"] == VALIDATION and "tests" in n.get("params", {})
        else n
        for n in pipeline["nodes"]
    ]
    return {**pipeline, "nodes": nodes}


def validation_registry(registry: Registry) -> Registry:
    """``registry`` with the blocks the tests run on (:class:`ValidationFolds` is no palette
    block, so the user's registry never has it)."""
    full = Registry()
    for block in dict.fromkeys((*registry, *_BLOCKS)):
        full.register(block)
    return full


def check_validation(
    params: Mapping[str, Any], registry: Registry
) -> tuple[ValidationParams, tuple[ValidationTest, ...]]:
    """The node's parsed parameters and tests; ``ParamError`` before anything runs."""
    parsed = parse_params(ValidationParams, params)
    tests = parse_tests(parsed.tests)
    for test in tests:
        if test.type != "test_set":
            continue
        block_id = test.split.block_id
        where: dict[str, Any] = {"param_id": "tests", "test": test.id, "value": block_id}
        if block_id not in registry:
            raise ParamError(BLOCK_PARAM_INVALID, {**where, "reason": "unknown_block"})
        if registry.meta(block_id).block_class != "split":
            raise ParamError(BLOCK_PARAM_INVALID, {**where, "reason": "not_a_choice"})
        try:
            _split_params(test, registry)
        except ParamError as exc:
            reason = exc.params.get("reason")
            raise ParamError(BLOCK_PARAM_INVALID, {**where, "reason": reason, "value": exc.params.get("param_id")}) from exc  # fmt: skip
    return parsed, tests


def _split_params(test: ValidationTest, registry: Registry) -> dict[str, Any]:
    """The split's parameters, always group-aware where the block has the choice."""
    params_type: type[object] = registry.get(test.split.block_id).params_type
    parse_params(params_type, test.split.params)
    names = {f.name for f in dataclasses.fields(cast(Any, params_type))}
    return {**test.split.params, **({"group_aware": True} if "group_aware" in names else {})}


def check_model(
    pipeline: Mapping[str, Any],
    path: ModelPath,
    tests: Sequence[ValidationTest],
    registry: Registry,
) -> None:
    """``BlockInputError`` when the model cannot take the tests: it learns no y or classes, or
    its LV count is still open for a ``test_set``, which cannot choose, without inner test."""
    node = next(n for n in pipeline["nodes"] if n["node_id"] == path.node_id)
    meta = registry.meta(node["block_id"])
    port_id = ValidationBlock.inputs[0].port_id
    if refuses_unsupervised_model(meta, path.port_id, ValidationBlock.metadata(), port_id):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": port_id, "requirement": "predictive_model"}
        )
    params_type: type[object] = registry.get(node["block_id"]).params_type
    params = cast(Any, parse_params(params_type, node.get("params", {})))
    unchosen = any(t.type == "test_set" and t.inner is None for t in tests)
    if unchosen and getattr(params, "n_components_mode", None) == "search_max":
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {
                "port_id": port_id,
                "requirement": "validated_n_components",
                "n_components": params.n_components,
            },
        )


def _split_id(plan: ValidationPlan, tests: Sequence[ValidationTest]) -> str | None:
    test = next((t for t in tests if t.type == "test_set"), None)
    return None if test is None else f"{plan.node_id}.{test.id}.split"


def model_pipeline(
    pipeline: Mapping[str, Any],
    plan: ValidationPlan,
    path: ModelPath,
    params: ValidationParams,
    tests: Sequence[ValidationTest],
    registry: Registry,
    *,
    max_workers: int,
) -> dict[str, Any]:
    """The pipeline that runs every test of ``plan``'s node on the model of ``path``."""
    edges: list[Mapping[str, Any]] = list(pipeline["edges"])
    keep = ancestors(edges, path.node_id)
    nodes: list[Mapping[str, Any]] = [n for n in pipeline["nodes"] if n["node_id"] in keep]
    wires: list[Wire] = [
        (e["from_node"], e["from_port"], e["to_node"], e["to_port"])
        for e in edges
        if e["to_node"] in keep
    ]
    cv = cv_params(params)
    model = (path.node_id, path.port_id)
    rows: tuple[str, str] = plan.source  # the rows the tests may use

    def add(node_id: str, block: type[Block] | str, values: Mapping[str, Any]) -> None:
        block_id = block if isinstance(block, str) else block.block_id
        nodes.append({"node_id": node_id, "block_id": block_id, "params": dict(values)})

    def add_folds(node_id: str, test: ValidationTest) -> None:
        add(node_id, ValidationFolds, folds_params(test))
        wires.append((*rows, node_id, "spectra"))

    def add_cv(node_id: str, folds_id: str, test: ValidationTest) -> None:
        add_folds(folds_id, test)
        add(node_id, CrossValidation, cv)
        wires.extend([(*model, node_id, "model"), (folds_id, "folds", node_id, "folds")])

    split = _split_id(plan, tests)
    if split is not None:
        held_out = next(t for t in tests if t.type == "test_set")
        rows = (split, "train")
        wires = [(*rows, *w[2:]) if w[:2] == plan.source and w[2] in path.nodes else w for w in wires]  # fmt: skip
        add(split, held_out.split.block_id, _split_params(held_out, registry))
        first_port = registry.meta(held_out.split.block_id).inputs[0].port_id
        wires.append((*plan.source, split, first_port))

    for k, test in enumerate(tests):
        base = f"{plan.node_id}.{test.id}"
        if test.type == "test_set":
            assert split is not None
            source = model
            if test.inner is not None:
                add_cv(f"{base}.inner", f"{base}.inner_folds", test.inner)
                source = (f"{base}.inner", "model")
            add(base, TestSet, {f.name: cv[f.name] for f in dataclasses.fields(TestSet.params_type)})  # fmt: skip
            wires.extend([(source[0], source[1], base, "model"), (split, "test", base, "spectra")])
        elif test.type == "permutation":
            add_folds(f"{base}.folds", test.folds)
            own = {k: v for k, v in test.params.items() if k != "folds"}
            add(base, PermutationTest, {"lv_rule": cv["lv_rule"], "aggregation": cv["aggregation"], **own})  # fmt: skip
            wires.extend([(*model, base, "model"), (f"{base}.folds", "folds", base, "folds")])
        elif test.inner is None:
            add_cv(base, f"{base}.folds", test)
        else:
            add_folds(f"{base}.folds", test)
            inner = {"block_id": ValidationFolds.block_id, "params": folds_params(test.inner)}
            # the run's cores already bound the inner search: no second limit from n_jobs
            add(base, NestedCV, {**cv, "inner_folds": inner, "n_jobs": max_workers})
            wires.extend([(*model, base, "model"), (f"{base}.folds", "folds", base, "folds")])
            if k == 0:
                add_cv(f"{base}.final", f"{base}.final_folds", test.inner)
    return {
        "nodes": nodes,
        "edges": [
            {"edge_id": f"{plan.node_id}.e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(wires)
        ],
    }  # fmt: skip


def model_run(
    plan: ValidationPlan,
    path: ModelPath,
    tests: Sequence[ValidationTest],
    block_id: str,
    outputs: Mapping[str, Mapping[str, object]],
) -> ModelRun:
    """The results and the final model in the ``outputs`` (by task id) of a finished sub-run."""
    split = _split_id(plan, tests)
    if split is not None and not cast(FoldSet, outputs[f"{split}:run"]["folds"]).groups_respected:
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {
                "param_id": "tests",
                "reason": "constraint",
                "constraint": "groups must not span train and test",
            },
        )
    results = tuple(cast(Results, outputs[f"{plan.node_id}.{t.id}:run"]["results"]) for t in tests)
    first, base = tests[0], f"{plan.node_id}.{tests[0].id}"
    fitted = cast(State, outputs[f"{path.node_id}:fit"][STATE])
    if first.type == "permutation":
        model = truncate(fitted, int(results[0].metrics["n_lv"]))
    elif first.type == "test_set":
        model = fitted if first.inner is None else outputs[f"{base}.inner:run"]["model"]
    else:
        chosen = base if first.inner is None else f"{base}.final"
        model = outputs[f"{chosen}:run"]["model"]
    return ModelRun(path.node_id, block_id, results, cast(State, model))
