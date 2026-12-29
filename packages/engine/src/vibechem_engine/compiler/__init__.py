# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/compiler/__init__.py
"""Graph compiler: user graph -> task graph (ARCHITECTURE.md §2.2 step 3, §3.2).

:func:`compile_pipeline` turns a pipeline document (DATA_MODEL.md §2.6) into
:class:`Task` items. It never runs a block.

- A stateless block becomes one ``run`` task. A fitted block becomes a ``fit`` task and
  an ``apply`` task that receives the fit task's state as input ``state``. The fit task
  has one output, ``state``; it is also what the block's ``Model``/``Transform`` output
  ports carry. Every other output port comes from the apply task.
- An implicit conversion of §4.4 is recorded on the task input (``rule``).
- Validation (DATA_MODEL.md §4.6, §4.7.2 decided: option 1): a node with a connected
  ``refit_per_fold`` input gets a :class:`FoldPlan`. The fold source is the ``Spectra``
  stream feeding the node that produced its ``folds`` input; the refit subgraph is every
  node downstream of that stream that feeds the ``refit_per_fold`` port. The number of
  folds is only known at run time, so the runner calls :meth:`FoldPlan.expand` per
  fold: two ``select`` tasks take the fold's ``train`` and ``validation`` rows by
  ``row_index`` (:func:`fold_rows`), each subgraph node is fitted on the ``train``
  stream only and applied (or run) on both streams. Inputs from outside the subgraph
  stay wired to the full-row tasks. A ``refit_per_fold`` source that is not downstream
  of the fold source is ``PIPELINE_FOLDS_SOURCE_MISMATCH``.
- A ``validate.validation`` node (ADR-013) has no ``folds`` input: it makes its folds itself,
  on the one ``Spectra`` stream all its models start from (:func:`_row_source`). It gets a
  :class:`ValidationPlan` with the refit subgraph of each model; models that start from
  different streams cannot share folds (``PIPELINE_FOLDS_SOURCE_MISMATCH``).
- Executable groups and ``try`` values (ADR-013) are replaced by steps before anything is
  compiled (:mod:`vibechem_engine.compiler.resolve`). The tasks are those of the first
  option everywhere; a :class:`ModelPath` with something to choose lists its ``chains``, and
  the runner compiles the pipeline again with what validation chose. The rules see every
  step and model of every group.
- A model with a wired ``y`` input (Stage 7.4) is validated against it: the ``select`` tasks
  attach those targets to the rows they take, and the refits do not get the input again.
- Leakage (``PIPELINE_LEAKAGE``): the rules in :mod:`vibechem_engine.compiler.leakage`
  (a fitted block upstream of a fold source; a fit input with rows outside its
  training subset, inside or outside the folds).
- Outside a fold every task sees all rows of its inputs, so the validation node's own
  ``run`` task gets the model refitted on all training rows (§4.6).
"""

from __future__ import annotations

import graphlib
import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, cast

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BlockMeta, parse_params
from vibechem_core.blocks.validate import ValidationBlock
from vibechem_core.data import Fold, SpectralDataset
from vibechem_core.errors import ErrorParam, ParamError
from vibechem_core.registry import Registry
from vibechem_engine.compiler.combinations import CandidateChain, expand_path
from vibechem_engine.compiler.leakage import (
    PIPELINE_LEAKAGE,
    FoldScope,
    edges_into,
    fitted_before,
    row_leaks,
    split_nodes,
    upstream,
)
from vibechem_engine.compiler.resolve import Resolver, is_open
from vibechem_engine.graph import (
    PIPELINE_GROUP_MEMBER_INVALID,
    PIPELINE_GROUP_UNRESOLVED,
    Y_PORT,
    GraphIssue,
    SearchGraph,
    known_metas,
    target_wire,
    validate_graph,
)
from vibechem_engine.ports import RuleName, edge_rule

__all__ = [
    "PIPELINE_FOLDS_SOURCE_MISMATCH",
    "PIPELINE_LEAKAGE",
    "STATE",
    "CompiledPipeline",
    "FoldPlan",
    "FoldTasks",
    "ModelPath",
    "Task",
    "TaskInput",
    "ValidationPlan",
    "compile_pipeline",
    "flatten_pipeline",
    "fold_rows",
]

PIPELINE_FOLDS_SOURCE_MISMATCH = "PIPELINE_FOLDS_SOURCE_MISMATCH"
STATE = "state"
ROWS = "rows"  # the one output of a select task

type TaskKind = Literal["run", "fit", "apply", "select"]
type Part = Literal["train", "validation"]
type Edge = Mapping[str, Any]
type Producer = Callable[[str, str], tuple[str, str]]

_PARTS: tuple[Part, Part] = ("train", "validation")
_STATE_TYPES = frozenset({"Model", "Transform"})
# Blocks whose output rows are not their input rows: folds index the rows after them
_ROW_BLOCKS = frozenset(
    {
        "data.average",
        "data.select",
        "explore.snr",
        "plot.spectra",
        "plot.scatter",
        "plot.box",
        "plot.violin",
        "plot.distribution",
        "plot.bar",
        "plot.line",
        "plot.heatmap",
        "plot.spectral_map",
        "plot.linear_projection",
    }
)
_SUBSET_PORTS = frozenset({"train", "test"})


@dataclass(frozen=True, slots=True)
class TaskInput:
    """Input ``port_id`` of a task is output ``output`` of task ``task_id``."""

    port_id: str
    task_id: str
    output: str
    rule: RuleName | None = None


@dataclass(frozen=True, slots=True)
class Task:
    """One unit of work. ``fold``/``part`` are set only inside a fold expansion."""

    task_id: str
    node_id: str
    kind: TaskKind
    inputs: tuple[TaskInput, ...]
    fold: tuple[int, int] | None = None  # (fold, repeat)
    part: Part | None = None


@dataclass(frozen=True, slots=True)
class _Graph:
    metas: Mapping[str, BlockMeta]
    incoming: Mapping[str, Sequence[Edge]]  # by node, in edge order
    rank: Mapping[str, int]  # node -> topological position, in that order

    def port_type(self, node_id: str, port_id: str, direction: Literal["inputs", "outputs"]) -> str:
        return next(
            p.port_type for p in getattr(self.metas[node_id], direction) if p.port_id == port_id
        )

    def into(self, node_id: str) -> Sequence[Edge]:
        return self.incoming.get(node_id, ())

    def wire(self, edge: Edge, producer: Producer, port_id: str | None = None) -> TaskInput:
        src, port = edge["from_node"], edge["from_port"]
        to_type = self.port_type(edge["to_node"], edge["to_port"], "inputs")
        rule = edge_rule(self.port_type(src, port, "outputs"), to_type)
        return TaskInput(port_id or edge["to_port"], *producer(src, port), rule)

    def node_tasks(
        self,
        node_id: str,
        inputs: Callable[[Part | None], tuple[TaskInput, ...]],
        task_id: Callable[[TaskKind, Part | None], str],
        parts: Sequence[Part | None],
        fold: tuple[int, int] | None,
    ) -> list[Task]:
        if not self.metas[node_id].fitted:
            return [Task(task_id("run", p), node_id, "run", inputs(p), fold, p) for p in parts]
        fit_part: Part | None = None if fold is None else "train"
        fit = Task(task_id("fit", None), node_id, "fit", inputs(fit_part), fold, fit_part)
        state = TaskInput(STATE, fit.task_id, STATE)
        return [fit] + [
            Task(task_id("apply", p), node_id, "apply", (*inputs(p), state), fold, p) for p in parts
        ]

    def top(self, node_id: str, port_id: str) -> tuple[str, str]:
        """Producer outside any fold: task id and output of ``node_id.port_id``."""
        meta = self.metas[node_id]
        if not meta.fitted:
            return f"{node_id}:run", port_id
        if self.port_type(node_id, port_id, "outputs") in _STATE_TYPES:
            return f"{node_id}:fit", STATE
        return f"{node_id}:apply", port_id


@dataclass(frozen=True, slots=True)
class FoldTasks:
    """Tasks of one fold; ``state`` feeds the ``refit_per_fold`` port, ``validation``
    is the task that applies the refit source to the fold's validation rows."""

    tasks: tuple[Task, ...]
    state: TaskInput
    validation: str


@dataclass(frozen=True, slots=True)
class FoldPlan:
    """Per-fold expansion hook of one validation node (see the module docstring)."""

    node_id: str
    port_id: str
    source: TaskInput  # the Spectra stream the folds index, as select input "data"
    folds: TaskInput  # the validation node's folds, as select input "folds"
    nodes: tuple[str, ...]  # refit subgraph, topological order
    refit_edge: Edge
    target: TaskInput | None  # the model's wired y, as select input "y" or "classes"
    _graph: _Graph = field(repr=False)
    _source_key: tuple[str, str] = field(repr=False)

    def scope(self) -> FoldScope:
        """What the leakage rules check per fold."""
        return FoldScope(self.node_id, self._source_key, frozenset(self.nodes))

    def expand(self, fold: int, repeat: int) -> FoldTasks:
        """The tasks of fold ``fold`` of repeat ``repeat`` (task ids carry both)."""
        g, inside, at = self._graph, set(self.nodes), (fold, repeat)
        tag = f"@{self.node_id}/f{fold}r{repeat}"

        def task_id(node_id: str, kind: TaskKind, part: Part | None) -> str:
            return f"{node_id}:{kind}{tag}" + ("" if part is None else f"/{part}")

        def producer(part: Part) -> Producer:
            def produce(src: str, port: str) -> tuple[str, str]:
                if (src, port) == self._source_key:
                    return task_id(src, "select", part), ROWS
                if src not in inside:
                    return g.top(src, port)
                if g.metas[src].fitted and g.port_type(src, port, "outputs") in _STATE_TYPES:
                    return task_id(src, "fit", None), STATE
                return task_id(src, "apply" if g.metas[src].fitted else "run", part), port

            return produce

        src_node = self._source_key[0]
        rows = (self.source, self.folds, *(() if self.target is None else (self.target,)))
        tasks = [
            Task(task_id(src_node, "select", p), src_node, "select", rows, at, p) for p in _PARTS
        ]
        for node_id in self.nodes:
            edges = g.into(node_id)
            if self.target is not None and node_id == self.refit_edge["from_node"]:
                edges = [e for e in edges if e["to_port"] != Y_PORT]  # its rows have it already

            def inputs(part: Part | None, edges: Sequence[Edge] = edges) -> tuple[TaskInput, ...]:
                assert part is not None  # every fold task sees one part
                return tuple(g.wire(e, producer(part)) for e in edges)

            tasks += g.node_tasks(
                node_id, inputs, lambda k, p, n=node_id: task_id(n, k, p), _PARTS, at
            )
        refit = self.refit_edge
        state = g.wire(refit, producer("train"))
        src = refit["from_node"]
        validation = task_id(src, "apply" if g.metas[src].fitted else "run", "validation")
        return FoldTasks(tuple(tasks), state, validation)


@dataclass(frozen=True, slots=True)
class ModelPath:
    """One model wired into a ``validate.validation`` node: its node and output port, and the
    nodes re-fitted in every fold (itself included), in topological order.

    With ``chains`` there is a choice to make: they are the combinations, ``path`` is the way
    they take (:meth:`~vibechem_engine.graph.SearchGraph.path`), ``nodes`` every node of any
    of them and ``node_id`` the model of the first."""

    node_id: str
    port_id: str
    nodes: tuple[str, ...]
    path: tuple[str, ...] = ()
    chains: tuple[CandidateChain, ...] = ()


@dataclass(frozen=True, slots=True)
class ValidationPlan:
    """The models of one ``validate.validation`` node in edge order, and the ``Spectra``
    stream (node, port) whose rows its tests split."""

    node_id: str
    source: tuple[str, str]
    models: tuple[ModelPath, ...]

    def scopes(self) -> list[FoldScope]:
        """What the leakage rules check per fold, one scope per model."""
        return [FoldScope(self.node_id, self.source, frozenset(m.nodes)) for m in self.models]


@dataclass(frozen=True, slots=True)
class CompiledPipeline:
    """Tasks in topological order, fold plans by validation ``node_id``, issues, and the
    plans of ``validate.validation`` nodes by ``node_id``.

    With an ``error`` issue there are no tasks and no plans. ``resolver`` is set when the
    pipeline has executable groups or values to try.
    """

    tasks: tuple[Task, ...]
    fold_plans: Mapping[str, FoldPlan]
    issues: tuple[GraphIssue, ...]
    validations: Mapping[str, ValidationPlan] = field(default_factory=dict[str, ValidationPlan])
    resolver: Resolver | None = None
    leakage_checked: bool = False


def fold_rows(data: SpectralDataset, fold: Fold, part: Part) -> SpectralDataset:
    """What a ``select`` task does: the fold's ``part`` rows, by ``row_index`` (R40)."""
    return data.rows(fold.train if part == "train" else fold.validation)


def flatten_pipeline(pipeline: Mapping[str, Any]) -> dict[str, Any]:
    """Strip canvas overlays (visual ``groups``, ``frames``, ``annotations``, ``notes``) before compiling (ADR-012).

    Executable groups stay: they say what is computed (ADR-013)."""
    flat: dict[str, Any] = {
        k: v for k, v in pipeline.items() if k not in ("groups", "frames", "annotations", "notes")
    }
    groups = [g for g in pipeline.get("groups") or () if g.get("kind", "visual") != "visual"]
    if groups:
        flat["groups"] = groups
    nodes: Any = flat.get("nodes")
    if isinstance(nodes, Sequence) and not isinstance(nodes, str | bytes):
        cleaned: list[Any] = []
        for node in cast(Sequence[Any], nodes):
            if isinstance(node, Mapping):
                node_map = cast(Mapping[str, Any], node)
                cleaned.append({k: v for k, v in node_map.items() if k != "notes"})
            else:
                cleaned.append(node)
        flat["nodes"] = cleaned
    return flat


def compile_pipeline(pipeline: Mapping[str, Any], registry: Registry) -> CompiledPipeline:
    """Validate ``pipeline`` (``validate_graph`` + the fold-source rule) and compile it.

    Raises ``ValueError`` for a malformed pipeline, as ``validate_graph`` does.
    """
    pipeline = flatten_pipeline(pipeline)
    issues = validate_graph(pipeline, registry)
    if any(i.severity == "error" for i in issues):
        return CompiledPipeline((), {}, tuple(issues))
    metas = known_metas(pipeline, registry)
    search = SearchGraph(pipeline, metas, registry)
    if not search.is_plain:
        return _compile_choices(pipeline, registry, search, issues)
    edges = tuple(pipeline["edges"])
    predecessors: dict[str, set[str]] = {node_id: set() for node_id in metas}
    for e in edges:
        predecessors[e["to_node"]].add(e["from_node"])
    order = graphlib.TopologicalSorter(predecessors).static_order()
    g = _Graph(metas, edges_into(edges), {n: i for i, n in enumerate(order)})

    tasks: list[Task] = []
    for node_id in g.rank:
        wired = tuple(g.wire(e, g.top) for e in g.into(node_id))
        tasks += g.node_tasks(
            node_id, lambda _p, w=wired: w, lambda k, _p, n=node_id: f"{n}:{k}", (None,), None
        )

    plans: dict[str, FoldPlan] = {}
    validations: dict[str, ValidationPlan] = {}
    for node_id, meta in metas.items():
        refit_ports = {p.port_id for p in meta.inputs if p.refit_per_fold}
        refits = [e for e in g.into(node_id) if e["to_port"] in refit_ports]
        if meta.block_id == ValidationBlock.block_id:
            found = _validation_plan(g, node_id, refits)
            if isinstance(found, ValidationPlan):
                validations[node_id] = found
            else:
                issues += found
            continue
        if len(refits) > 1:
            raise ValueError(f"node {node_id!r} has more than one refit_per_fold input")
        if refits:
            plan = _fold_plan(g, node_id, refits[0])
            if isinstance(plan, FoldPlan):
                plans[node_id] = plan
            else:
                issues += plan
    sources = {n["node_id"]: _source_identity(n) for n in pipeline["nodes"]}
    issues += fitted_before(metas, g.incoming, g.rank, split_nodes(edges))
    scopes = [p.scope() for p in plans.values()]
    scopes += [s for v in validations.values() for s in v.scopes()]
    issues += row_leaks(metas, g.incoming, g.rank, scopes, sources)
    issues = list({(i.code, i.node_id, i.port_id): i for i in issues}.values())
    if any(i.severity == "error" for i in issues):
        return CompiledPipeline((), {}, tuple(issues), leakage_checked=True)
    return CompiledPipeline(tuple(tasks), plans, tuple(issues), validations, leakage_checked=True)


def _compile_choices(
    pipeline: Mapping[str, Any],
    registry: Registry,
    search: SearchGraph,
    issues: list[GraphIssue],
) -> CompiledPipeline:
    """:func:`compile_pipeline` for a pipeline with executable groups or ``try`` values."""
    for node_id, node in search.nodes.items():  # else a combination cannot be written down
        params_type: type[object] = registry.get(node.block_id).params_type
        try:
            parse_params(params_type, node.values)
        except ParamError as error:
            issues.append(GraphIssue(error.code, node_id, params=error.params))
    if any(i.severity == "error" for i in issues):
        return CompiledPipeline((), {}, tuple(issues))
    resolver = Resolver(pipeline, search)
    first = compile_pipeline(resolver.document(), registry)
    every = [compile_pipeline(doc, registry) for doc in resolver.supersets()]
    issues += [i for c in (first, *every) for i in c.issues]
    plans: dict[str, ValidationPlan] = {}
    for node_id, plan in first.validations.items():
        models: list[ModelPath] = []
        for k, (target, first_model) in enumerate(
            zip(search.targets(node_id), plan.models, strict=True)
        ):
            path = search.path(target)
            assert path is not None  # the first chain has a plan
            chains, model = tuple(expand_path(search, path)), first_model
            if is_open(chains):
                found = [c.validations[node_id].models[k].nodes for c in every if node_id in c.validations]  # fmt: skip
                nodes = tuple(dict.fromkeys(n for part in (*found, model.nodes) for n in part))
                model = ModelPath(model.node_id, model.port_id, nodes, path, chains)
                issues += _choice_issues(search, target, nodes)
            models.append(model)
        plans[node_id] = ValidationPlan(node_id, plan.source, tuple(models))
    issues = list({(i.code, i.node_id, i.port_id): i for i in issues}.values())
    checked = first.leakage_checked and all(c.leakage_checked for c in every)
    if any(i.severity == "error" for i in issues):
        return CompiledPipeline((), {}, tuple(issues), leakage_checked=checked)
    return CompiledPipeline(
        first.tasks, first.fold_plans, tuple(issues), plans, resolver, leakage_checked=checked
    )


def _choice_issues(search: SearchGraph, target: str, nodes: Sequence[str]) -> list[GraphIssue]:
    """What stands in the way of comparing the chains that end in ``target``: models that learn
    different targets, and an input that reads a step which some chains leave out."""
    issues: list[GraphIssue] = []
    learned: dict[object, str] = {}
    for model in search.leaves(target):
        requires = search.metas[model].inputs[0].requires
        learned.setdefault((requires, target_wire(search.metas, search.edges, model)), model)
    for model in list(learned.values())[1:]:
        params: dict[str, ErrorParam] = {
            "group_id": target,
            "kind": "one_of",
            "block_id": search.nodes[model].block_id,
            "reason": "mixed",
        }
        issues.append(GraphIssue(PIPELINE_GROUP_MEMBER_INVALID, model, params=params))
    into = edges_into(search.edges)
    issues += [
        GraphIssue(PIPELINE_GROUP_UNRESOLVED, n, port, {"group_id": search.top(n)})
        for n in nodes
        for port, source, _ in search.side_inputs(n)
        if port != Y_PORT and upstream(into, [source]) & set(nodes)
    ]
    return issues


def _source_identity(node: Mapping[str, Any]) -> str:
    """What the leakage rules compare to tell whether two data nodes hold the same rows.

    Every output of a dataset has the same rows, so ``output_ports`` does not count.
    """
    params = {k: v for k, v in node.get("params", {}).items() if k != "output_ports"}
    return json.dumps([node["block_id"], params], sort_keys=True)


def _fold_plan(g: _Graph, node_id: str, refit: Edge) -> FoldPlan | list[GraphIssue]:
    """The plan of validation node ``node_id``, or the issues that prevent it."""
    folds_edge = next((e for e in g.into(node_id) if e["to_port"] == "folds"), None)
    if folds_edge is None:
        raise ValueError(f"validation node {node_id!r} has refit_per_fold but no folds edge")
    producer = folds_edge["from_node"]
    spectra = [
        e for e in g.into(producer) if g.port_type(producer, e["to_port"], "inputs") == "Spectra"
    ]
    if len(spectra) != 1:
        raise ValueError(f"folds producer {producer!r} must have exactly one Spectra input edge")
    source_key = (spectra[0]["from_node"], spectra[0]["from_port"])

    nodes = _refit_nodes(g, source_key, refit["from_node"])
    if refit["from_node"] not in nodes:
        return [GraphIssue(PIPELINE_FOLDS_SOURCE_MISMATCH, node_id, refit["to_port"])]

    leaky = fitted_before(g.metas, g.incoming, g.rank, [source_key[0]])
    if leaky:
        return leaky

    return FoldPlan(
        node_id=node_id,
        port_id=refit["to_port"],
        source=g.wire(spectra[0], g.top, "data"),
        folds=g.wire(folds_edge, g.top, "folds"),
        nodes=nodes,
        refit_edge=refit,
        target=None
        if (y := target_wire(g.metas, g.into(refit["from_node"]), refit["from_node"])) is None
        else TaskInput(y[2], *g.top(y[0], y[1])),
        _graph=g,
        _source_key=source_key,
    )


def _refit_nodes(g: _Graph, source: tuple[str, str], model: str) -> tuple[str, ...]:
    """The refit subgraph: what lies between the ``source`` stream and node ``model``. Walked
    from the model upwards, so other branches of a search are never visited (R108). What only
    feeds the model's ``y`` is not fitted again: the targets of a row are the same in any fold."""
    nodes: dict[str, None] = {}
    into = g.incoming
    if target_wire(g.metas, g.into(model), model) is not None:
        into = {**into, model: [e for e in g.into(model) if e["to_port"] != Y_PORT]}
    for n in sorted(upstream(into, [model]), key=g.rank.__getitem__):
        if any(
            (e["from_node"], e["from_port"]) == source or e["from_node"] in nodes
            for e in into.get(n, ())
        ):
            nodes[n] = None
    return tuple(nodes)


def _row_source(g: _Graph, model: str) -> tuple[str, str] | None:
    """The stream that gives node ``model`` its rows, before every step that can be refitted:
    along first inputs up to a data node, a split's ``train``/``test`` output or a block that
    makes new rows. ``None`` when ``model`` is not fitted on ``Spectra``."""
    if not g.metas[model].fitted:
        return None
    node = model
    while True:
        inputs = g.metas[node].inputs
        if not inputs or inputs[0].port_type != "Spectra":
            return None
        edge = next(e for e in g.into(node) if e["to_port"] == inputs[0].port_id)
        node, port = edge["from_node"], edge["from_port"]
        meta = g.metas[node]
        if not meta.inputs or port in _SUBSET_PORTS or meta.block_id in _ROW_BLOCKS:
            return node, port


def _validation_plan(
    g: _Graph, node_id: str, refits: Sequence[Edge]
) -> ValidationPlan | list[GraphIssue]:
    """The plan of ``validate.validation`` node ``node_id``, or the issues that prevent it."""
    sources = [_row_source(g, e["from_node"]) for e in refits]
    port_id = refits[0]["to_port"]
    if None in sources:
        params = {"port_id": port_id, "requirement": "predictive_model"}
        return [GraphIssue(BLOCK_INPUT_REQUIREMENT_MISSING, node_id, port_id, params)]
    if len(set(sources)) > 1:
        return [GraphIssue(PIPELINE_FOLDS_SOURCE_MISMATCH, node_id, port_id)]
    source = cast(tuple[str, str], sources[0])
    leaky = fitted_before(g.metas, g.incoming, g.rank, [source[0]])
    if leaky:
        return leaky
    models = tuple(
        ModelPath(e["from_node"], e["from_port"], _refit_nodes(g, source, e["from_node"]))
        for e in refits
    )
    return ValidationPlan(node_id, source, models)
