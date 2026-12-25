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

**Something to choose** (groups and values to try before the model, ADR-013). The same tests run
on a *search* over the combinations (:class:`~vibechem_engine.runners.search.Choices`): a fold
test is a ``validate.grid_search``, with an inner test a ``validate.nested_cv``, so in every
outer fold the inner test chooses on the training rows and the outer one judges. A
``test_set`` runs again as above with the combination its inner test chose. A ``permutation``
runs for every combination on the same shuffles, and each round keeps its best score, as the
original data do: a p-value for one combination alone would ignore that it was picked. The
first test chooses the combination that is refitted for the ``model`` output.

**A wired** ``y`` (Stage 7.4) replaces the targets of the validated rows before anything is
split (:func:`with_target`), so folds, refits and every metric use it.

:func:`comparison` makes the rows of the Compare models view.
"""

from __future__ import annotations

import dataclasses
import json
import math
import re
import warnings
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, cast

import numpy as np

from vibechem_core.block import (  # fmt: skip
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    State,
    parse_params,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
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
from vibechem_core.blocks.validate.compare import ModelComparison, ModelComparisonParams
from vibechem_core.blocks.validate.cv import CrossValidation, CVParams, FoldRun, cross_validate
from vibechem_core.blocks.validate.grid_search import GridSearch
from vibechem_core.blocks.validate.nested_cv import NestedCV
from vibechem_core.blocks.validate.permutation import (
    PermutationBaseline,
    PermutationParams,
    PermutationScore,
    PermutationTest,
)
from vibechem_core.blocks.validate.test_set import TestSet
from vibechem_core.blocks.validate.validation import cv_params, folds_params
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemError
from vibechem_core.registry import Registry
from vibechem_engine.compiler import STATE, ModelPath, ValidationPlan
from vibechem_engine.compiler.combinations import CandidateChain, Step
from vibechem_engine.compiler.leakage import ancestors
from vibechem_engine.compiler.resolve import Resolver, downstream, is_open
from vibechem_engine.errors import WARNINGS_LOCK
from vibechem_engine.graph import Y_PORT, known_metas, target_wire
from vibechem_engine.ports import refuses_unsupervised_model
from vibechem_engine.runners.search import CHOICES, Choice, Choices

__all__ = [
    "VALIDATION",
    "Tested",
    "best_of_rounds",
    "check_choice",
    "check_model",
    "check_validation",
    "choices_on",
    "comparison",
    "fixed_lv_chains",
    "fixed_path",
    "model_pipeline",
    "model_run",
    "replicates",
    "search_outcome",
    "steps_before",
    "validation_registry",
    "with_target",
    "with_test_text",
]

type Wire = tuple[str, str, str, str]  # (from node, port, to node, port)

VALIDATION = ValidationBlock.block_id


@dataclass(frozen=True)
class _ListedCVParams(CVParams):
    values: str = Param("[]")


class _ListedCV(CrossValidation):
    """``validate.cv`` that may only choose an LV count in ``values`` (engine-internal, for
    ``try`` counts with gaps): the smallest RMSECV among them, or, with another LV rule, the
    first one that has at least the LV count the rule accepts."""

    block_id = "validate.listed_cv"
    params_type = _ListedCVParams

    def apply(  # pyright: ignore[reportIncompatibleMethodOverride]
        self,
        model: State,
        folds: FoldSet,
        params: _ListedCVParams,
        fold_runs: Sequence[FoldRun],
        rng: np.random.Generator | None = None,
    ) -> dict[str, Results | State]:
        free = cross_validate(model, folds, params, fold_runs, rng)
        curve = cast(list[float], free.details["rmsecv"])
        listed = [v for v in cast(list[int], json.loads(params.values)) if v < len(curve)]
        if not listed:  # the training rows of a fold allow fewer
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "n_components", "reason": "constraint", "constraint": f"<= {len(curve) - 1} in every fold"},
            )  # fmt: skip
        picked = int(free.metrics["n_lv"])
        if params.lv_rule == "global_min":
            n_lv = min(listed, key=curve.__getitem__)
        else:
            n_lv = next((v for v in listed if v >= picked), listed[-1])
        results = free
        if n_lv != picked:
            at = cross_validate(model, folds, params, fold_runs, n_lv_per_fold=[n_lv] * len(fold_runs))  # fmt: skip
            # the curves over the LV counts are those of the sweep, the rest is at ``n_lv``
            whole = ("n_lv_global_min", "randomisation_seed")
            curves: dict[str, Any] = {k: v for k, v in free.details.items() if isinstance(v, list) or k in whole}  # fmt: skip
            results = dataclasses.replace(
                at,
                metrics={**at.metrics, "n_lv": float(n_lv)},
                details={**at.details, **curves},
            )
        return {"results": results, "model": truncate(model, n_lv)}


_BLOCKS: tuple[type[Block], ...] = (
    CrossValidation,
    GridSearch,
    NestedCV,
    TestSet,
    PermutationTest,
    ValidationFolds,
    _ListedCV,
)


def with_test_text(pipeline: Mapping[str, Any]) -> Mapping[str, Any]:
    """``pipeline`` with the tests of every validation node as the JSON text its ``tests``
    parameter holds. In format 3 they are the node's own ``tests`` (they win), before that a
    parameter."""

    def text(node: Mapping[str, Any]) -> Mapping[str, Any]:
        params = node.get("params", {})
        own = node.get("tests")
        tests = params.get("tests") if own is None else own
        if node["block_id"] != VALIDATION or tests is None:
            return node
        return {**node, "params": {**params, "tests": dump_tests(tests)}}

    if all(n["block_id"] != VALIDATION for n in pipeline["nodes"]):
        return pipeline
    return {**pipeline, "nodes": [text(n) for n in pipeline["nodes"]]}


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


def check_choice(tests: Sequence[ValidationTest]) -> None:
    """``ParamError`` when a test cannot run on a model with something to choose: a
    ``test_set`` judges, so without an inner test nothing chooses."""
    for test in tests:
        if test.type == "test_set" and test.inner is None:
            constraint = "a test_set needs an inner test to choose a combination"
            where: dict[str, Any] = {"param_id": "tests", "test": test.id}
            raise ParamError(BLOCK_PARAM_INVALID, {**where, "reason": "constraint", "constraint": constraint})  # fmt: skip


def _held_out(tests: Sequence[ValidationTest]) -> ValidationTest | None:
    return next((t for t in tests if t.type == "test_set"), None)


def _split_id(plan: ValidationPlan, held_out: ValidationTest | None) -> str | None:
    return None if held_out is None else f"{plan.node_id}.{held_out.id}.split"


def seed_names(plan: ValidationPlan, tests: Sequence[ValidationTest]) -> Callable[[str], str]:
    """The name a job of a sub-run of ``tests`` draws its seed under. An upgraded test
    (``seed_node``) has the names its old blocks had: the fold block, and the validation node
    itself, whose id did not change."""
    old: dict[str, str] = {}
    for test in tests:
        if test.seed_node is not None:
            base = f"{plan.node_id}.{test.id}"
            old |= {base: plan.node_id, f"{base}.folds": test.seed_node}
    if not old:
        return str
    longest_first = "|".join(re.escape(name) for name in sorted(old, key=len, reverse=True))
    whole = re.compile(rf"(?<![\w.-])(?:{longest_first})(?![\w-])")
    return lambda name: whole.sub(lambda found: old[found[0]], name)


def model_pipeline(
    pipeline: Mapping[str, Any],
    plan: ValidationPlan,
    path: ModelPath,
    params: ValidationParams,
    tests: Sequence[ValidationTest],
    registry: Registry,
    *,
    max_workers: int,
    held_out: ValidationTest | None = None,
    choice: Choice | None = None,
    choices: Choices | None = None,
) -> dict[str, Any]:
    """The pipeline that runs ``tests`` of ``plan``'s node on the model of ``path``.

    ``held_out``: the ``test_set`` whose rows no test may use, when it is not in ``tests``.
    ``choice`` names the block that cross-validates the model. With ``choices`` the fold tests
    and the inner tests search them, and the tests that need one combination are left out.
    """
    edges: list[Mapping[str, Any]] = list(pipeline["edges"])
    keep = ancestors(edges, path.node_id)
    for sides in () if choices is None else choices.sides.values():
        for _, (source_id, _) in sides:
            keep |= ancestors(edges, source_id)
    nodes: list[Mapping[str, Any]] = [n for n in pipeline["nodes"] if n["node_id"] in keep]
    wires: list[Wire] = [
        (e["from_node"], e["from_port"], e["to_node"], e["to_port"])
        for e in edges
        if e["to_node"] in keep
    ]
    cv = cv_params(params)
    model = (path.node_id, path.port_id)
    rows: tuple[str, str] = plan.source  # the rows the tests may use
    search_keys: dict[str, Any] = {}

    def add(node_id: str, block: type[Block] | str, values: Mapping[str, Any]) -> None:
        block_id = block if isinstance(block, str) else block.block_id
        searches = search_keys if block in (GridSearch, NestedCV) else {}
        nodes.append({"node_id": node_id, "block_id": block_id, "params": dict(values), **searches})

    def add_folds(node_id: str, test: ValidationTest) -> None:
        add(node_id, ValidationFolds, folds_params(test))
        wires.append((*rows, node_id, "spectra"))

    def add_cv(node_id: str, folds_id: str, test: ValidationTest) -> None:
        add_folds(folds_id, test)
        if choices is not None:
            add(node_id, GridSearch, {**cv, "n_jobs": max_workers})
        elif choice is not None:
            add(node_id, choice.cv_block, {**cv, **choice.cv_params})
        else:
            add(node_id, CrossValidation, cv)
        wires.extend([(*model, node_id, "model"), (folds_id, "folds", node_id, "folds")])

    held_out = held_out or _held_out(tests)
    split = _split_id(plan, held_out)
    if held_out is not None and split is not None:
        rows = (split, "train")
        wires = [(*rows, *w[2:]) if w[:2] == plan.source and w[2] in path.nodes else w for w in wires]  # fmt: skip
        add(split, held_out.split.block_id, _split_params(held_out, registry))
        first_port = registry.meta(held_out.split.block_id).inputs[0].port_id
        wires.append((*plan.source, split, first_port))
    if choices is not None:
        moved = {
            n: [(port, rows if source == plan.source else source) for port, source in sides]
            for n, sides in choices.sides.items()
        }
        search_keys = {CHOICES: dataclasses.replace(choices, rows=rows, sides=moved)}

    for k, test in enumerate(tests):
        base = f"{plan.node_id}.{test.id}"
        if test.type == "test_set":
            assert split is not None
            source = model
            if test.inner is not None:
                add_cv(f"{base}.inner", f"{base}.inner_folds", test.inner)
                source = (f"{base}.inner", "model")
            if choices is not None:
                continue  # it needs the one combination this search chooses
            add(base, TestSet, {f.name: cv[f.name] for f in dataclasses.fields(TestSet.params_type)})  # fmt: skip
            wires.extend([(source[0], source[1], base, "model"), (split, "test", base, "spectra")])
        elif test.type == "permutation":
            if choices is not None:
                continue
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


def check_groups(
    plan: ValidationPlan,
    held_out: ValidationTest | None,
    outputs: Mapping[str, Mapping[str, object]],
) -> None:
    """``ParamError`` when the split of the ``test_set`` tore a replicate apart."""
    split = _split_id(plan, held_out)
    if split is not None and not cast(FoldSet, outputs[f"{split}:run"]["folds"]).groups_respected:
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {
                "param_id": "tests",
                "reason": "constraint",
                "constraint": "groups must not span train and test",
            },
        )


def model_run(
    plan: ValidationPlan,
    path: ModelPath,
    tests: Sequence[ValidationTest],
    block_id: str,
    outputs: Mapping[str, Mapping[str, object]],
    held_out: ValidationTest | None = None,
) -> ModelRun:
    """The results and the final model in the ``outputs`` (by task id) of a finished sub-run."""
    check_groups(plan, held_out or _held_out(tests), outputs)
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


# ---- A wired y (Stage 7.4) ----------------------------------------------------------------


def with_target(
    pipeline: Mapping[str, Any],
    plan: ValidationPlan,
    path: ModelPath,
    done: Mapping[str, Any],
    registry: Registry,
) -> tuple[Mapping[str, Any], SpectralDataset | None]:
    """``pipeline`` without the ``y`` wire of ``path``'s model, and the validated rows with the
    targets of that wire; the pipeline itself and ``None`` when nothing is wired."""
    metas = known_metas(pipeline, registry)
    wire = target_wire(metas, pipeline["edges"], path.node_id)
    if wire is None:
        return pipeline, None
    node_id, port_id, target = wire
    rows = done[f"{plan.source[0]}:run"].values[plan.source[1]]
    given = cast(SpectralDataset | Table, done[f"{node_id}:run"].values[port_id])
    edges = [e for e in pipeline["edges"] if (e["to_node"], e["to_port"]) != (path.node_id, Y_PORT)]
    return {**pipeline, "edges": edges}, attach_external_y(rows, given, target=target)


# ---- Something to choose (ADR-013) --------------------------------------------------------


@dataclass(frozen=True)
class Tested:
    """One model of the node after its tests: ``steps`` lead from the validated rows to the
    model, which is the last one; ``n_combinations`` is how many it was chosen from."""

    run: ModelRun
    warnings: tuple[Warning, ...] = ()
    steps: tuple[Step, ...] = ()
    n_combinations: int = 1


def fixed_path(pipeline: Mapping[str, Any], plan: ValidationPlan, path: ModelPath, model: str) -> ModelPath:  # fmt: skip
    """The path of node ``model`` in a plain ``pipeline`` made from one combination of ``path``."""
    edges = pipeline["edges"]
    after = downstream(edges, [e["to_node"] for e in edges if (e["from_node"], e["from_port"]) == plan.source])  # fmt: skip
    inside = after & ancestors(edges, model)
    return ModelPath(model, path.port_id, tuple(sorted(inside)))


def steps_before(
    pipeline: Mapping[str, Any], plan: ValidationPlan, model: str, registry: Registry
) -> tuple[Step, ...]:
    """The steps from the validated rows to node ``model`` (included), along first inputs."""
    nodes = {n["node_id"]: n for n in pipeline["nodes"]}
    into = {(e["to_node"], e["to_port"]): e for e in pipeline["edges"]}
    steps: list[Step] = []
    node_id, port_id = model, ""
    while (node_id, port_id) != plan.source:
        node = nodes[node_id]
        steps.insert(0, Step(node_id, node["block_id"], node.get("params", {})))
        inputs = registry.meta(node["block_id"]).inputs
        edge = into.get((node_id, inputs[0].port_id)) if inputs else None
        if edge is None:
            break
        node_id, port_id = edge["from_node"], edge["from_port"]
    return tuple(steps)


def _choice(chain: CandidateChain) -> Choice:
    if not is_open([chain]):
        return Choice(chain.steps)
    values = json.dumps(sorted(cast(tuple[int, ...], chain.tuning_values)))
    return Choice(chain.steps, _ListedCV.block_id, {"values": values})


def choices_on(
    resolver: Resolver, path: ModelPath, chosen: Mapping[str, tuple[Step, ...]], rows: tuple[str, str]
) -> Choices:  # fmt: skip
    """The combinations of ``path`` for the search nodes of :func:`model_pipeline`."""
    sides: dict[str, list[tuple[str, tuple[str, str]]]] = {}
    metas = resolver.search.metas
    for doc in resolver.supersets(path.path, chosen):
        for e in doc["edges"]:
            node_id, port_id = e["to_node"], e["to_port"]
            is_target = metas[node_id].block_class == "model" and port_id == Y_PORT
            if node_id not in path.nodes or port_id == resolver.search.first_port(node_id) or is_target:  # fmt: skip
                continue
            side = (port_id, (e["from_node"], e["from_port"]))
            if side not in sides.setdefault(node_id, []):
                sides[node_id].append(side)
    return Choices(rows, tuple(_choice(c) for c in path.chains), sides)


def search_outcome(
    outputs: Mapping[str, Mapping[str, object]], node_id: str
) -> tuple[int, Results, State]:
    """What search node ``node_id`` chose: the index of the combination, its results (with the
    table of all of them) and its model refitted on every allowed row."""
    found = cast(Results, outputs[f"{node_id}:run"]["results"])
    best = int(found.details["best"])
    branch = outputs[f"{node_id}.c{best}:run"]
    details = {**cast(Results, branch["results"]).details, **found.details}
    return best, dataclasses.replace(found, details=details), cast(State, branch["model"])


def fixed_lv_chains(
    chains: Sequence[CandidateChain], registry: Registry
) -> list[tuple[int, CandidateChain]]:
    """``chains`` for a permutation test, which refits at one LV count: a chain whose counts
    have gaps becomes one chain per count. Each with its index in ``chains``."""
    found: list[tuple[int, CandidateChain]] = []
    for k, chain in enumerate(chains):
        if not is_open([chain]):
            found.append((k, chain))
            continue
        *before, model = chain.steps
        name = str(getattr(registry.get(model.block_id), "tuning_param", None))
        for value in cast(tuple[int, ...], chain.tuning_values):
            params = {**model.params, name: value}
            if "n_components_mode" in params:
                params["n_components_mode"] = "fixed"
            found.append((k, CandidateChain((*before, model._replace(params=params)))))
    return found


def best_of_rounds(
    runs: Sequence[Results], test: ValidationTest, params: ValidationParams
) -> tuple[int, Results, tuple[Warning, ...]]:
    """One permutation result for a choice among combinations: ``runs`` has theirs, all on the
    same shuffles. The original data and every round each keep their own best CV score."""

    def best(scores: Sequence[float]) -> int | None:
        real = [k for k, s in enumerate(scores) if math.isfinite(s)]
        return max(real, key=scores.__getitem__) if real else None

    details = [r.details for r in runs]
    n_rounds = len(details[0]["scores_cv"])
    rounds: list[PermutationScore] = []
    for b in range(1, n_rounds):
        k = best([d["scores_cv"][b] for d in details])
        correlation = details[0]["correlations"][b]
        if k is None:
            rounds.append(PermutationScore(correlation, math.nan, math.nan, empty_selection=True))
        else:
            rounds.append(PermutationScore(correlation, details[k]["scores_train"][b], details[k]["scores_cv"][b]))  # fmt: skip
    chosen = best([d["scores_cv"][0] for d in details]) or 0
    own = {k: v for k, v in test.params.items() if k != "folds"}
    shown = {"lv_rule": params.lv_rule, "aggregation": params.aggregation, **own}
    d = details[chosen]
    baseline = PermutationBaseline(d["n_lv"], d["scores_train"][0], d["scores_cv"][0], d["score_name"], d["score_name"] == "auc")  # fmt: skip
    with WARNINGS_LOCK, warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        results = PermutationTest().apply(
            cast(Any, None), cast(Any, None), parse_params(PermutationParams, shown), (),
            cast(Any, None), rounds, baseline=baseline, effective_seed=d["seed"],
        )  # fmt: skip
    results = dataclasses.replace(results, details={**results.details, "n_candidates": len(runs)})
    return chosen, results, tuple(w.message for w in caught if isinstance(w.message, Warning))


# ---- Compare models (plan_phase7.md §9) ----------------------------------------------------

_FOLD_OF = ("row_index", "sample_id", "fold", "repeat")


def replicates(rows: object) -> dict[str, str] | None:
    """The ``group_id`` of each sample ID of ``rows``, for ``validate.compare``; ``None`` when
    ``rows`` are no spectra or have no groups. An empty label names no replicate."""
    if not isinstance(rows, SpectralDataset) or rows.group_ids is None:
        return None
    return {s: g for s, g in zip(rows.sample_ids, rows.group_ids, strict=True) if g}


def comparison(
    results: Results,
    tested: Sequence[Tested],
    seconds: Sequence[float],
    units: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """``results`` details with a ``comparison`` row per wired model, in edge order.

    The first fold test gives the headline number (``rmsecv``, or ``accuracy``), the fold
    errors and the p-values: those of ``validate.compare`` (van der Voet, Holm-adjusted over
    all pairs of models) between a model and the best one, on one mean error per replicate
    (``units``: sample ID -> ``group_id``) when the rows have replicates. ``p_value`` is 1 where the
    test points the other way: it is no evidence for the best model. It is ``None`` for the best
    model, for classes, for several Y columns and for models that failed or have other rows.
    ``runtime_s`` adds up the computing time of the model's own jobs, whatever ran beside them.
    """
    rows: list[dict[str, Any]] = []
    cv_of: dict[int, Results] = {}
    entries = cast(list[dict[str, Any]], results.details["models"])
    for k, (entry, found, spent) in enumerate(zip(entries, tested, seconds, strict=True)):
        tests = cast(list[dict[str, Any]], entry["tests"])
        by_kind: dict[str, dict[str, Any]] = {}
        for i, test in enumerate(tests):
            kind = test["type"] if test["type"] in ("test_set", "permutation") else "cv"
            if kind == "cv" and kind not in by_kind:
                cv_of[k] = found.run.results[i]
            by_kind.setdefault(kind, test)
        cv, held, permuted = (by_kind.get(kind, {}).get("metrics", {}) for kind in ("cv", "test_set", "permutation"))  # fmt: skip
        state = found.run.model
        classes = state is not None and state.values.get("classes") is not None
        columns: list[str] = [] if state is None or classes else list(cast(Any, state.values["y_columns"]))  # fmt: skip
        rows.append(
            {
                "node_id": entry["node_id"],
                "block_id": entry["block_id"],
                "status": entry["status"],
                "error": entry["error"],
                "task_type": None if state is None else "classification" if classes else "regression",
                "y_columns": columns,
                "upstream_steps": [s._asdict() for s in found.steps[:-1]],
                "n_combinations": found.n_combinations,
                "fold_errors": by_kind.get("cv", {}).get("fold_errors", []),
                "rmsecv": None if classes else cv.get("rmsecv"),
                "accuracy": cv.get("accuracy_cv"),
                "p_value": None,
                "is_best": False,
                "rmsep": held.get("rmsep"),
                "accuracy_p": held.get("accuracy_p"),
                "r2": cv.get("r2cv"),
                "n_components": entry.get("n_lv"),
                "bias": cv.get("bias_cv"),
                "slope": cv.get("slope_cv"),
                "rpd": cv.get("rpd_cv"),
                "perm_p": permuted.get("p_value"),
                "runtime_s": spent,
            }
        )  # fmt: skip
    _rank(rows, cv_of, units)
    steps = [
        {**e, "steps": [s._asdict() for s in t.steps]} for e, t in zip(entries, tested, strict=True)
    ]
    return {**results.details, "models": steps, "comparison": rows}


def _rank(
    rows: list[dict[str, Any]], cv_of: Mapping[int, Results], units: Mapping[str, str] | None
) -> None:
    """Mark the best row and give the others their p-value against it."""

    def real(k: int, name: str) -> bool:
        return isinstance(rows[k][name], float) and math.isfinite(rows[k][name])

    errors = {k: rows[k]["rmsecv"] for k in cv_of if real(k, "rmsecv")}
    errors = errors or {k: -rows[k]["accuracy"] for k in cv_of if real(k, "accuracy")}
    if not errors:
        return
    best = min(errors, key=errors.__getitem__)
    rows[best]["is_best"] = True
    columns = rows[best]["y_columns"]

    def table(k: int) -> Mapping[str, Any]:
        return cv_of[k].predictions or {}

    same = [
        k
        for k in errors
        if len(columns) == 1
        and rows[k]["y_columns"] == columns
        and all(np.array_equal(table(k)[name], table(best)[name]) for name in _FOLD_OF)
    ]
    if len(same) < 2:
        return
    try:
        with WARNINGS_LOCK, warnings.catch_warnings():
            warnings.simplefilter("ignore")  # it drops no row: the rows are the same
            compared = ModelComparison().apply(
                [cv_of[k] for k in same], ModelComparisonParams(), units=[units] * len(same)
            )
    except VibeChemError:  # fewer than three samples or replicates: there is nothing to test
        return
    pairs = cast(Results, compared["results"]).details["pairs"]
    names = {f"model_{i}": k for i, k in enumerate(same, start=1)}
    for pair in pairs:
        a, b = names[pair["model_a"]], names[pair["model_b"]]
        if best in (a, b):
            # The best has the lowest RMSECV over all rows; the replicates can favour the other
            favours_best = pair["mean_sq_err_diff"] < 0.0 if a == best else pair["mean_sq_err_diff"] > 0.0  # fmt: skip
            rows[b if a == best else a]["p_value"] = pair["voet_p_adj"] if favours_best else 1.0
