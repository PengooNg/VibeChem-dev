# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/graph/groups.py
"""Executable groups and values to try (ADR-013, plan_phase7.md §6.7 and §6.8).

A group of kind ``best_of``, ``one_of`` or ``all_of`` stands for one or more ways to
preprocess (or, for ``one_of``, to model); a node's ``try`` lists parameter values. The
``validate.validation`` node downstream chooses among all their combinations.
:class:`SearchGraph` reads them from a pipeline document, finds the way from the data to
each validated model and counts its combinations without listing them
(``vibechem_engine.compiler.combinations`` lists them). Groups of kind ``visual`` (the
default, so every group saved before) are canvas frames and are ignored here.

**Wires.** The members of a group are not wired one by one. A wire that enters the group
(to the group's id or to any member's first input) feeds the group; a wire that leaves it
(from the group's id or any member) carries its result. A wire between two members of a
``best_of`` ties them in that order, like an entry of ``ties``; in an ``all_of``, whose
order is that of ``members``, it may only repeat that order; in a ``one_of`` it has no meaning.

**Counts.** ``best_of`` uses its members in any order; with ``allow_skip`` each may be left
out (all of them too), with ``scaling_last`` nothing comes after a scaling step. A
``best_of`` whose members are all tied has nothing left to choose: it is their ``all_of``.
The parameter a model sweeps in one fit (``tuning_param``, the LV count of PLS and PCR) never
multiplies the count. Equal combinations are only found when they are listed, so
:data:`MAX_COMBINATIONS` applies to the count before duplicates are removed.
"""

from __future__ import annotations

import dataclasses
import itertools
import json
import math
from collections.abc import Iterator, Mapping, Sequence
from typing import Annotated, Any, Literal, NamedTuple, cast

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator

from vibechem_core.block import BLOCK_PARAM_INVALID, BlockMeta, ParamSpec, parse_params
from vibechem_core.errors import ErrorParam, ParamError
from vibechem_core.registry import Registry
from vibechem_engine.graph.issues import GraphIssue

__all__ = [
    "MAX_COMBINATIONS",
    "MAX_GROUP_DEPTH",
    "PIPELINE_GROUP_MEMBER_INVALID",
    "PIPELINE_GROUP_TIES_INVALID",
    "PIPELINE_GROUP_TOO_DEEP",
    "PIPELINE_GROUP_TOO_SMALL",
    "PIPELINE_GROUP_UNRESOLVED",
    "PIPELINE_TOO_MANY_COMBINATIONS",
    "PIPELINE_VALIDATION_REQUIRED",
    "ROW_BLOCKS",
    "SCALING_BLOCKS",
    "VALIDATION_BLOCK",
    "GraphGroup",
    "GraphNode",
    "SearchGraph",
    "search_issues",
]

PIPELINE_GROUP_MEMBER_INVALID = "PIPELINE_GROUP_MEMBER_INVALID"
PIPELINE_GROUP_TOO_DEEP = "PIPELINE_GROUP_TOO_DEEP"
# "Add another block."
PIPELINE_GROUP_TOO_SMALL = "PIPELINE_GROUP_TOO_SMALL"
PIPELINE_GROUP_TIES_INVALID = "PIPELINE_GROUP_TIES_INVALID"
# "Press Use this first."
PIPELINE_GROUP_UNRESOLVED = "PIPELINE_GROUP_UNRESOLVED"
# "Add Validation so that the best can be chosen."
PIPELINE_VALIDATION_REQUIRED = "PIPELINE_VALIDATION_REQUIRED"
PIPELINE_TOO_MANY_COMBINATIONS = "PIPELINE_TOO_MANY_COMBINATIONS"

MAX_COMBINATIONS = 1000
MAX_GROUP_DEPTH = 2
MAX_TRY_VALUES = 1000  # of one parameter; more could never pass MAX_COMBINATIONS
MAX_BRANCHES = 10 * MAX_COMBINATIONS  # of one node; they are listed to be counted
WHEN_KEY = "when"  # reserved key inside node.try for per-method/per-parent scoped sweeps

VALIDATION_BLOCK = "validate.validation"
# Blocks whose output rows are not their input rows (as in ``vibechem_engine.compiler``)
ROW_BLOCKS = frozenset(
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
SUBSET_PORTS = frozenset({"train", "test"})
SCALING_BLOCKS = frozenset(
    f"preprocess.{name}"
    for name in ("mean_centre", "autoscale", "pareto", "range_scale", "scale", "shift_scale")
)
_STEP_CLASSES = frozenset({"preprocess", "data", "select"})

type Edge = Mapping[str, Any]


class GraphNode(BaseModel):
    """What the search reads of a node; every other key of the document is left alone."""

    model_config = ConfigDict(extra="ignore", frozen=True, populate_by_name=True)

    node_id: str
    block_id: str
    params: Any = Field(default_factory=dict[str, Any])  # checked by ``parse_params``
    try_params: Annotated[
        dict[str, Any],
        BeforeValidator(lambda v: {} if v is None else v),  # pyright: ignore[reportUnknownLambdaType]
    ] = Field(default_factory=dict[str, Any], alias="try")
    tests: list[dict[str, Any]] | None = None
    auto_run_override: Literal["auto", "always", "wait"] | None = None

    @property
    def values(self) -> Mapping[str, Any]:
        """``params``, or none when they are not an object."""
        is_object = isinstance(self.params, Mapping)
        return cast(Mapping[str, Any], self.params) if is_object else {}


class GraphGroup(BaseModel):
    """A group; ``members`` are node ids or ids of groups inside it, in order."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    group_id: str
    kind: Literal["visual", "best_of", "one_of", "all_of"] = "visual"
    members: list[str] = Field(default_factory=list[str])
    allow_skip: bool = True
    scaling_last: bool = True
    allow_none: bool = False
    ties: list[tuple[str, str]] = Field(default_factory=list[tuple[str, str]])
    folded: bool = False

    @model_validator(mode="before")
    @classmethod
    def _members_of_a_frame(cls, value: Any) -> Any:
        """A group saved before ``members`` existed lists its ``node_ids``."""
        if isinstance(value, Mapping) and "members" not in value and "node_ids" in value:
            group = cast(Mapping[str, Any], value)
            return {**group, "members": group["node_ids"]}
        return cast(Any, value)


class Size(NamedTuple):
    """Combinations of a part of the way by how they end: with another step, with a scaling
    step, or without any step (0 or 1: leaving everything out is one combination)."""

    plain: int
    scaling: int
    empty: int

    @property
    def total(self) -> int:
        return sum(self)

    def then(self, following: Size) -> Size:
        """This part followed by ``following``."""
        return Size(
            self.total * following.plain + self.plain * following.empty,
            self.total * following.scaling + self.scaling * following.empty,
            self.empty * following.empty,
        )


class Tie(NamedTuple):
    """A tie to add to ``best_of`` group ``group_id``."""

    group_id: str
    first: str
    second: str


class SearchGraph:
    """The executable groups and ``try`` values of ``pipeline``.

    ``metas`` are the known nodes' metadata (``known_metas``). Raises ``ValueError`` for a
    malformed document: a repeated group id, a member that does not exist, is listed twice or
    is in two groups, a group inside itself, or a tie of something else than members.
    """

    def __init__(
        self, pipeline: Mapping[str, Any], metas: Mapping[str, BlockMeta], registry: Registry
    ) -> None:
        self.registry = registry
        self.metas = metas
        self.nodes = {
            n.node_id: n for n in (GraphNode.model_validate(n) for n in pipeline["nodes"])
        }
        self.groups: dict[str, GraphGroup] = {}
        for raw in pipeline.get("groups") or ():
            group = GraphGroup.model_validate(raw)
            if group.kind == "visual":
                continue
            if group.group_id in self.groups or group.group_id in self.nodes:
                raise ValueError(f"duplicate group_id {group.group_id!r}")
            self.groups[group.group_id] = group
        self.parent = self._parents()
        self.edges = [e for e in map(self._between_nodes, pipeline["edges"]) if e is not None]
        self._into: dict[str, list[Edge]] = {}
        for e in self.edges:
            self._into.setdefault(e["to_node"], []).append(e)

    def _parents(self) -> dict[str, str]:
        parent: dict[str, str] = {}
        for group_id, group in self.groups.items():
            for member in group.members:
                if member not in self.nodes and member not in self.groups:
                    raise ValueError(f"group {group_id!r}: unknown member {member!r}")
                if member in parent:
                    raise ValueError(f"group member {member!r} is listed more than once")
                parent[member] = group_id
            if strangers := {m for tie in group.ties for m in tie} - set(group.members):
                raise ValueError(f"group {group_id!r}: ties of {sorted(strangers)}, not members")
        for group_id in self.groups:
            above, seen = parent.get(group_id), {group_id}
            while above is not None:
                if above in seen:
                    raise ValueError(f"group {group_id!r} is inside itself")
                seen.add(above)
                above = parent.get(above)
        return parent

    def _between_nodes(self, edge: Edge) -> Edge | None:
        """``edge`` with a member in place of a group; ``None`` when that group is empty."""
        src, dst = edge["from_node"], edge["to_node"]
        if src not in self.groups and dst not in self.groups:
            return edge
        out, into = self.leaves(src), self.leaves(dst)
        return {**edge, "from_node": out[-1], "to_node": into[0]} if out and into else None

    # ---- Structure ------------------------------------------------------------------

    @property
    def is_plain(self) -> bool:
        """True when there is nothing to choose anywhere: no group and no ``try``."""
        return not self.groups and not any(n.try_params for n in self.nodes.values())

    def leaves(self, unit: str) -> list[str]:
        """The nodes of ``unit`` (a node, or a group with its inner groups), in order."""
        group = self.groups.get(unit)
        return [unit] if group is None else [n for m in group.members for n in self.leaves(m)]

    def ancestors(self, member: str) -> list[GraphGroup]:
        """The groups around ``member``, innermost first."""
        out: list[GraphGroup] = []
        while (above := self.parent.get(member)) is not None:
            out.append(self.groups[above])
            member = above
        return out

    def top(self, node_id: str) -> str:
        """The outermost group around ``node_id``, or the node itself."""
        above = self.ancestors(node_id)
        return above[-1].group_id if above else node_id

    def first_port(self, node_id: str) -> str | None:
        """The input a step or model takes its spectra from (a group feeds only this one)."""
        meta = self.metas.get(node_id)
        return meta.inputs[0].port_id if meta is not None and meta.inputs else None

    def feeds(self, unit: str) -> list[Edge]:
        """Wires from outside ``unit`` into the first input of its nodes."""
        inside = self.leaves(unit)
        return [
            e
            for n in inside
            for e in self._into.get(n, ())
            if e["from_node"] not in inside and e["to_port"] == self.first_port(n)
        ]

    def side_inputs(self, node_id: str) -> list[tuple[str, str, str]]:
        """``(port, from node, from port)`` of every other input, e.g. an MSC reference."""
        return sorted(
            (e["to_port"], e["from_node"], e["from_port"])
            for e in self._into.get(node_id, ())
            if e["to_port"] != self.first_port(node_id)
        )

    def fed_edges(self) -> list[Edge]:
        """The edges, plus one from a group's feed to each of its members."""
        extra: list[Edge] = []
        for group_id in self.groups:
            feeds = self.feeds(group_id) if group_id not in self.parent else []
            for node_id in self.leaves(group_id) if feeds else ():
                port_id = self.first_port(node_id)
                if port_id is not None and all(e["to_node"] != node_id for e in feeds):
                    extra.append({**feeds[0], "to_node": node_id, "to_port": port_id})
        return [*self.edges, *extra]

    def sequences(
        self, group: GraphGroup, tie: Tie | None = None
    ) -> tuple[list[list[str]], list[tuple[str, str]]]:
        """The members of ``group`` that stay together, in order, and the ties that cannot
        hold. Only in a ``best_of`` can the sequences move; ``tie`` is added to its ties."""
        inside = {n: m for m in group.members for n in self.leaves(m)}
        wires = [
            (inside[e["from_node"]], inside[e["to_node"]])
            for n in inside
            for e in self._into.get(n, ())
            if e["from_node"] in inside
            and inside[e["from_node"]] != inside[n]
            and e["to_port"] == self.first_port(n)
        ]
        extra = [(tie.first, tie.second)] if tie and tie.group_id == group.group_id else []
        after: dict[str, str] = {}
        bad: list[tuple[str, str]] = []
        for a, b in dict.fromkeys([*group.ties, *wires, *extra]):
            last = b
            while last in after:
                last = after[last]
            refused = group.kind == "one_of" or (
                group.kind == "all_of" and (a, b) not in itertools.pairwise(group.members)
            )
            if refused or a in after or b in after.values() or last == a:
                bad.append((a, b))
            else:
                after[a] = b
        sequences: list[list[str]] = []
        for member in group.members:
            if member not in after.values():
                sequences.append([member])
                while sequences[-1][-1] in after:
                    sequences[-1].append(after[sequences[-1][-1]])
        return sequences, bad

    # ---- Values to try --------------------------------------------------------------

    def tuning_param(self, node_id: str) -> str | None:
        """The parameter whose every value one fit gives, e.g. ``n_components`` of PLS."""
        if node_id not in self.metas:
            return None
        return getattr(self.registry.get(self.nodes[node_id].block_id), "tuning_param", None)

    def tuning_values(self, node_id: str) -> list[Any] | None:
        """The ``try`` values of :meth:`tuning_param`, if it has any."""
        name, tried = self.tuning_param(node_id), self.nodes[node_id].try_params
        return _values(name, tried[name]) if name is not None and name in tried else None

    def try_values(self, node_id: str) -> dict[str, list[Any]]:
        """The flat ``try`` values that need a fit each, by parameter; ``ParamError`` when bad."""
        swept = self.tuning_param(node_id)
        tried = self.nodes[node_id].try_params
        return {
            name: _values(name, raw) for name, raw in tried.items() if name not in (swept, WHEN_KEY)
        }

    def _when_values(
        self, node_id: str, spec_by_name: Mapping[str, ParamSpec]
    ) -> dict[str, dict[str, dict[str, list[Any]]]]:
        """Parse and validate ``try["when"]`` per-parent scoped parameter sweeps."""
        raw = self.nodes[node_id].try_params.get(WHEN_KEY)
        if raw is None:
            return {}
        return _parse_when(raw, spec_by_name, self.tuning_param(node_id))

    def _node_branches(
        self, node_id: str
    ) -> tuple[
        dict[str, Any],
        list[tuple[dict[str, Any], dict[str, list[Any]]]],
        dict[str, ParamSpec],
    ]:
        """Partition a node's ``try`` space by controlling parameters (``visible_if`` and ``when``).

        Returns ``(base, branches, spec_by_name)`` where each branch is
        ``(controller_overrides, active_leaf_sweeps)``. Parameters whose ``visible_if``
        condition is not satisfied in a branch are pruned rather than multiplied.
        """
        node = self.nodes[node_id]
        meta = self.metas.get(node_id)
        spec_by_name = dict(meta.params) if meta is not None else {}
        defaults = {name: spec.default for name, spec in spec_by_name.items()}
        base: dict[str, Any] = {}
        if tuning := self.tuning_values(node_id):
            name = cast(str, self.tuning_param(node_id))
            base[name] = max(tuning)
            if "n_components_mode" in spec_by_name:
                base["n_components_mode"] = "search_max"

        flat = self.try_values(node_id)
        when = self._when_values(node_id, spec_by_name)
        if not spec_by_name and not when:
            return base, [({}, flat)], spec_by_name

        # Parameters that control visibility of others or own scoped ``when`` branches.
        controllers = {
            spec.visible_if[0] for spec in spec_by_name.values() if spec.visible_if is not None
        } | set(when)
        ordered_controllers = _order_controllers(controllers, spec_by_name)

        initial_values: dict[str, Any] = {**defaults, **node.values, **base}
        branches: list[tuple[dict[str, Any], dict[str, list[Any]]]] = []

        def recurse(
            index: int,
            ctrl_overrides: dict[str, Any],
            current: dict[str, Any],
        ) -> None:
            if len(branches) > MAX_BRANCHES:
                first = ordered_controllers[0]
                limit = f"at most {MAX_BRANCHES} combinations of methods"
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {"param_id": first, "reason": "constraint", "constraint": limit},
                )
            if index == len(ordered_controllers):
                leaf_sweeps: dict[str, list[Any]] = {
                    k: v
                    for k, v in flat.items()
                    if k not in controllers and _is_visible(k, current, spec_by_name)
                }
                for ctrl_name, ctrl_branches in when.items():
                    if not _is_visible(ctrl_name, current, spec_by_name):
                        continue
                    branch_map = ctrl_branches.get(when_key(current.get(ctrl_name)))
                    if not branch_map:
                        continue
                    for sub_name, sub_vals in branch_map.items():
                        if sub_name not in controllers and _is_visible(
                            sub_name, current, spec_by_name
                        ):
                            leaf_sweeps[sub_name] = sub_vals
                branches.append((ctrl_overrides, leaf_sweeps))
                return

            ctrl = ordered_controllers[index]
            if not _is_visible(ctrl, current, spec_by_name):
                recurse(index + 1, ctrl_overrides, {**current, ctrl: defaults.get(ctrl)})
                return

            # Check if an ancestor controller's ``when`` branch sweeps this controller.
            swept_vals: list[Any] | None = None
            for prev_ctrl in ordered_controllers[:index]:
                branch_map = when.get(prev_ctrl, {}).get(when_key(current.get(prev_ctrl)))
                if branch_map and ctrl in branch_map:
                    swept_vals = branch_map[ctrl]
            if swept_vals is None and ctrl in flat:
                swept_vals = flat[ctrl]

            if swept_vals is None:
                recurse(index + 1, ctrl_overrides, current)
            else:
                for val in swept_vals:
                    recurse(
                        index + 1,
                        {**ctrl_overrides, ctrl: val},
                        {**current, ctrl: val},
                    )

        recurse(0, {}, initial_values)
        return base, branches, spec_by_name

    def settings(self, node_id: str) -> Iterator[dict[str, Any]]:
        """The parameters of each setting of a node, checked against its block; values of
        :meth:`tuning_param` stay together as the largest one, and parameters whose
        ``visible_if`` condition is not met are omitted (reverted to default) and
        identical effective settings are yielded once."""
        node = self.nodes[node_id]
        params_type: type[object] = self.registry.get(node.block_id).params_type
        if tuning := self.tuning_values(node_id):
            name = cast(str, self.tuning_param(node_id))
            for value in tuning:
                parse_params(params_type, {**node.values, name: value})
        base, branches, spec_by_name = self._node_branches(node_id)
        defaults = {name: spec.default for name, spec in spec_by_name.items()}
        seen: set[str] = set()
        for ctrl_overrides, leaf_sweeps in branches:
            for values in itertools.product(*leaf_sweeps.values()):
                merged = {
                    **node.values,
                    **base,
                    **ctrl_overrides,
                    **dict(zip(leaf_sweeps, values, strict=True)),
                }
                if spec_by_name:
                    full = {**defaults, **merged}
                    params = {k: v for k, v in merged.items() if _is_visible(k, full, spec_by_name)}
                else:
                    params = merged
                parsed = parse_params(params_type, params)
                key = json.dumps(dataclasses.asdict(cast(Any, parsed)), sort_keys=True)
                if key not in seen:
                    seen.add(key)
                    yield params

    # ---- Counts ---------------------------------------------------------------------

    def size(self, unit: str, tie: Tie | None = None) -> Size:
        """The combinations of ``unit``; ``ParamError`` for a bad ``try``."""
        group = self.groups.get(unit)
        if group is None:
            _, branches, _ = self._node_branches(unit)
            n = sum(math.prod(len(v) for v in leaf.values()) for _, leaf in branches)
            return Size(0, n, 0) if self.nodes[unit].block_id in SCALING_BLOCKS else Size(n, 0, 0)
        if group.kind == "one_of":
            sizes = [self.size(m, tie) for m in group.members]
            none = group.allow_none or any(s.empty for s in sizes)
            return Size(sum(s.plain for s in sizes), sum(s.scaling for s in sizes), int(none))
        if group.kind == "all_of":
            return self._sequence_size(group.members, tie)
        sequences, _ = self.sequences(group, tie)
        sizes = [self._sequence_size(s, tie) for s in sequences]
        return sizes[0] if len(sizes) == 1 else _any_order(sizes, group)

    def _sequence_size(self, units: Sequence[str], tie: Tie | None = None) -> Size:
        size = Size(0, 0, 1)
        for unit in units:
            size = size.then(self.size(unit, tie))
        return size

    def is_open(self, unit: str) -> bool:
        """True when there is something to choose in ``unit`` (or a ``try`` cannot be read)."""
        try:
            tuned = any(len(self.tuning_values(n) or ()) > 1 for n in self.leaves(unit))
            return tuned or self.size(unit).total > 1
        except ParamError:
            return True

    # ---- The way to a model ---------------------------------------------------------

    def targets(self, validation_id: str) -> list[str]:
        """The models (nodes, or ``one_of`` groups of models) wired into a Validation node."""
        return list(dict.fromkeys(self.top(e["from_node"]) for e in self.feeds(validation_id)))

    def path(self, target: str) -> tuple[str, ...] | None:
        """The nodes and outermost groups from the rows Validation folds up to ``target``;
        ``None`` when the way is not complete (nothing wired, unknown block, cycle)."""
        units = [target]
        while all(n in self.metas for n in self.leaves(units[0])):
            feed = next(iter(self.feeds(units[0])), None)
            meta = None if feed is None else self.metas.get(feed["from_node"])
            if feed is None or meta is None:
                return None
            if not meta.inputs or feed["from_port"] in SUBSET_PORTS or meta.block_id in ROW_BLOCKS:
                return tuple(units)
            unit = self.top(feed["from_node"])
            if meta.inputs[0].port_type != "Spectra" or unit in units:
                return None
            units.insert(0, unit)
        return None

    def path_size(self, path: Sequence[str], tie: Tie | None = None) -> int:
        """All combinations along ``path``."""
        return math.prod(self.size(unit, tie).total for unit in path)

    def sequential_size(self, path: Sequence[str]) -> int:
        """Combinations when the choices along ``path`` are made one after another."""
        return sum(t for unit in path if (t := self.size(unit).total) > 1) or 1

    def best_tie(self, path: Sequence[str]) -> tuple[Tie, int] | None:
        """The tie that lowers :meth:`path_size` most, and the size with it."""
        found: list[tuple[int, Tie]] = []
        for group in self.groups.values():
            if group.kind != "best_of" or self.top(group.group_id) not in path:
                continue
            for a, b in itertools.combinations(self.sequences(group)[0], 2):
                # a scaling step goes last
                first, second = (b, a) if not self._sequence_size(a).plain else (a, b)
                tie = Tie(group.group_id, first[-1], second[0])
                found.append((self.path_size(path, tie), tie))
        if not found:
            return None
        size, tie = min(found, key=lambda f: f[0])
        return tie, size

    def too_many(self, path: Sequence[str]) -> dict[str, ErrorParam] | None:
        """The ``params`` of ``PIPELINE_TOO_MANY_COMBINATIONS``, or ``None`` within the limit."""
        n = self.path_size(path)
        if n <= MAX_COMBINATIONS:
            return None
        hint = self.best_tie(path)
        return {
            "n_combinations": n,
            "limit": MAX_COMBINATIONS,
            "n_one_after_another": self.sequential_size(path),
            "tie": None if hint is None else [hint[0].first, hint[0].second],
            "n_tied": None if hint is None else hint[1],
        }


def _any_order(sizes: Sequence[Size], group: GraphGroup) -> Size:
    """A ``best_of``: the parts in every order, each used once or, if allowed, left out."""
    # ways[j, k]: choices of j parts that end plain and k that end with scaling
    ways = {(0, 0): 1}
    for size in sizes:
        out: dict[tuple[int, int], int] = {}
        skip = int(group.allow_skip or size.empty > 0)
        for (j, k), n in ways.items():
            for key, m in (((j, k), skip), ((j + 1, k), size.plain), ((j, k + 1), size.scaling)):
                out[key] = out.get(key, 0) + n * m
        ways = out
    plain = scaling = 0
    for (j, k), n in ways.items():
        if group.scaling_last:
            orders = n * math.factorial(j) * math.factorial(k)
            plain += orders if k == 0 < j else 0
            scaling += orders if k else 0
        elif j + k:
            ending = n * math.factorial(j + k - 1)  # orders with one given part at the end
            plain += j * ending
            scaling += k * ending
    return Size(plain, scaling, ways.get((0, 0), 0))


def _values(name: str, raw: object) -> list[Any]:
    """The values in ``raw``: a list, or a range ``{"from", "to", "step"}`` with both ends."""

    def bad(reason: str, **params: ErrorParam) -> ParamError:
        return ParamError(BLOCK_PARAM_INVALID, {"param_id": name, "reason": reason, **params})

    if isinstance(raw, list) and raw:
        # by JSON text: ``True`` and ``1`` are not the same value; ``1`` and ``1.0`` are
        unique = list({_value_key(v): v for v in cast(list[Any], raw)}.values())
    elif isinstance(raw, Mapping):
        spec = {"step": 1, **cast(Mapping[str, Any], raw)}
        if set(spec) != {"from", "to", "step"}:
            raise bad("type")
        if any(type(v) not in (int, float) or not math.isfinite(v) for v in spec.values()):
            raise bad("type")
        start, stop, step = spec["from"], spec["to"], spec["step"]
        if step <= 0 or stop < start:
            raise bad("constraint", constraint="from <= to and step > 0")
        # 1e-9: 0.1 ... 0.3 in steps of 0.1 has three values
        last = math.floor(min((stop - start) / step, MAX_TRY_VALUES) + 1e-9)
        unique = [start + i * step for i in range(last + 1)]
    else:
        raise bad("type")
    if len(unique) > MAX_TRY_VALUES:
        raise bad("constraint", constraint=f"at most {MAX_TRY_VALUES} values")
    return unique


def _value_key(value: Any) -> str:
    """Equal for values that a parameter reads as the same one."""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return json.dumps(value, sort_keys=True)


def when_key(value: Any) -> str:
    """Canonical JSON object key for a controlling parameter value inside ``try['when']``."""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _is_visible(
    name: str, values: Mapping[str, Any], spec_by_name: Mapping[str, ParamSpec]
) -> bool:
    """Whether ``name`` is active under ``values`` according to ``visible_if`` chains."""
    seen: set[str] = set()
    curr = name
    while (spec := spec_by_name.get(curr)) is not None and spec.visible_if is not None:
        parent, allowed = spec.visible_if
        if parent in seen:
            break
        seen.add(parent)
        if values.get(parent) not in allowed:
            return False
        curr = parent
    return True


def _order_controllers(controllers: set[str], spec_by_name: Mapping[str, ParamSpec]) -> list[str]:
    """Order controlling parameters so parents precede children, preserving block param order."""
    ordered = [name for name in spec_by_name if name in controllers]
    ordered += sorted(controllers - set(ordered))
    result: list[str] = []
    visiting: set[str] = set()

    def visit(name: str) -> None:
        if name in result or name in visiting:
            return
        visiting.add(name)
        spec = spec_by_name.get(name)
        if spec is not None and spec.visible_if is not None and spec.visible_if[0] in controllers:
            visit(spec.visible_if[0])
        visiting.discard(name)
        result.append(name)

    for name in ordered:
        visit(name)
    return result


def _parse_when(
    raw: object, spec_by_name: Mapping[str, ParamSpec], swept: str | None
) -> dict[str, dict[str, dict[str, list[Any]]]]:
    """Validate and parse ``try['when']`` -> ``{ctrl: {branch_key: {sub_param: values}}}``."""
    if not isinstance(raw, Mapping):
        raise ParamError(BLOCK_PARAM_INVALID, {"param_id": WHEN_KEY, "reason": "type"})
    parsed: dict[str, dict[str, dict[str, list[Any]]]] = {}
    for ctrl, raw_branches in cast(Mapping[Any, Any], raw).items():
        if not isinstance(ctrl, str):
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": WHEN_KEY, "reason": "type"})
        if spec_by_name and ctrl not in spec_by_name:
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": ctrl, "reason": "unknown"})
        if not isinstance(raw_branches, Mapping):
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": ctrl, "reason": "type"})
        branches: dict[str, dict[str, list[Any]]] = {}
        for branch_key, raw_sub in cast(Mapping[Any, Any], raw_branches).items():
            if not isinstance(branch_key, str) or not isinstance(raw_sub, Mapping):
                raise ParamError(BLOCK_PARAM_INVALID, {"param_id": ctrl, "reason": "type"})
            sub_parsed: dict[str, list[Any]] = {}
            for sub_name, sub_raw in cast(Mapping[Any, Any], raw_sub).items():
                if not isinstance(sub_name, str):
                    raise ParamError(BLOCK_PARAM_INVALID, {"param_id": ctrl, "reason": "type"})
                if sub_name == WHEN_KEY or (spec_by_name and sub_name not in spec_by_name):
                    raise ParamError(
                        BLOCK_PARAM_INVALID, {"param_id": sub_name, "reason": "unknown"}
                    )
                if sub_name == swept:  # one fit gives all of them, whatever the parent
                    raise ParamError(
                        BLOCK_PARAM_INVALID,
                        {"param_id": sub_name, "reason": "constraint", "constraint": "not in when"},
                    )
                sub_parsed[sub_name] = _values(sub_name, sub_raw)
            branches[branch_key] = sub_parsed
        parsed[ctrl] = branches
    return parsed


# ---- Rules --------------------------------------------------------------------------


def search_issues(search: SearchGraph) -> list[GraphIssue]:
    """Every broken rule of §6.7 and every bad ``try``, group by group, then by node."""
    if search.is_plain:
        return []
    issues: list[GraphIssue] = []
    for group in search.groups.values():
        issues += _structure_issues(search, group)
    chosen = _chosen_units(search)
    for unit in dict.fromkeys(search.top(n) for n in [*search.nodes, *search.groups]):
        if unit in search.groups:
            issues += _wiring_issues(search, unit)
        if unit not in chosen and search.is_open(unit):
            grouped = unit in search.groups
            where: dict[str, ErrorParam] = {"group_id": unit} if grouped else {}
            # "rows_change": Validation is there, but a step between makes new rows
            where["reason"] = "rows_change" if _is_validated(search, unit) else "no_validation"
            node_id = None if grouped else unit
            issues.append(GraphIssue(PIPELINE_VALIDATION_REQUIRED, node_id, params=where))
    for node_id, node in search.nodes.items():
        if node.try_params and node_id in search.metas:
            issues += _try_issues(search, node_id)
    if not issues:
        issues += _size_issues(search)
    return issues


def _structure_issues(search: SearchGraph, group: GraphGroup) -> list[GraphIssue]:
    """Rules 1 to 4 on one group: its members, its depth, its size, its ties."""
    where: dict[str, ErrorParam] = {"group_id": group.group_id, "kind": group.kind}
    issues: list[GraphIssue] = []
    # "SNV or nothing" is a choice too
    minimum = 1 if group.kind == "all_of" or group.allow_none else 2
    if len(group.members) < minimum:
        params = {**where, "n_members": len(group.members), "minimum": minimum}
        issues.append(GraphIssue(PIPELINE_GROUP_TOO_SMALL, None, params=params))
    if len(search.ancestors(group.group_id)) >= MAX_GROUP_DEPTH:
        params = {**where, "limit": MAX_GROUP_DEPTH}
        issues.append(GraphIssue(PIPELINE_GROUP_TOO_DEEP, None, params=params))
    for member in group.members:
        if member in search.nodes and (reason := _member_problem(search, member)):
            params = {**where, "block_id": search.nodes[member].block_id, "reason": reason}
            issues.append(GraphIssue(PIPELINE_GROUP_MEMBER_INVALID, member, params=params))
    issues += [
        GraphIssue(PIPELINE_GROUP_TIES_INVALID, search.leaves(b)[0] if search.leaves(b) else None,
                   params={**where, "tie": [a, b]})
        for a, b in search.sequences(group)[1]
    ]  # fmt: skip
    return issues


def _block_class(search: SearchGraph, node_id: str) -> str:
    meta = search.metas.get(node_id)
    return search.nodes[node_id].block_id.partition(".")[0] if meta is None else meta.block_class


def _only_in_one_of(search: SearchGraph, node_id: str) -> bool:
    return all(g.kind == "one_of" for g in search.ancestors(node_id))


def _member_problem(search: SearchGraph, node_id: str) -> str | None:
    """Why node ``node_id`` cannot be in its group, or ``None``."""
    if _block_class(search, node_id) == "model":
        return None if _only_in_one_of(search, node_id) else "model"
    node, meta = search.nodes[node_id], search.metas.get(node_id)
    if _block_class(search, node_id) not in _STEP_CLASSES or node.block_id == "data.dataset":
        return "not_a_step"
    if node.block_id in ROW_BLOCKS or _removes_rows(node):
        return "rows_change"
    if meta is not None and not (
        meta.inputs
        and meta.inputs[0].port_type == "Spectra"
        and any(p.port_type == "Spectra" for p in meta.outputs)
    ):
        return "not_a_step"
    around = search.leaves(search.top(node_id))
    models = (n for n in around if _block_class(search, n) == "model")
    return "mixed" if any(_only_in_one_of(search, n) for n in models) else None


def _removes_rows(node: GraphNode) -> bool:
    if node.block_id != "data.impute":
        return False
    actions = [node.values.get("action")]
    tried = node.try_params.get("action")
    if isinstance(tried, list):
        actions += cast(list[Any], tried)
    raw_when = node.try_params.get(WHEN_KEY)
    if isinstance(raw_when, Mapping):
        for branches in cast(Mapping[Any, Any], raw_when).values():
            if isinstance(branches, Mapping):
                for sub in cast(Mapping[Any, Any], branches).values():
                    if isinstance(sub, Mapping):
                        sub_action = cast(Mapping[Any, Any], sub).get("action")
                        if isinstance(sub_action, list):
                            actions += cast(list[Any], sub_action)
    return "remove_rows" in actions


def _wiring_issues(search: SearchGraph, group_id: str) -> list[GraphIssue]:
    """One stream enters an outermost group, and no plot reads it while it is open."""
    issues: list[GraphIssue] = []
    inside = search.leaves(group_id)
    streams = {(search.top(e["from_node"]), e["from_port"]): e for e in search.feeds(group_id)}
    if inside and not streams:
        first = inside[0]
        if first in search.metas:
            missing = "PIPELINE_REQUIRED_INPUT_MISSING"
            issues.append(GraphIssue(missing, first, search.first_port(first)))
    issues += [
        GraphIssue("PIPELINE_INPUT_MULTIPLE_EDGES", e["to_node"], e["to_port"])
        for e in list(streams.values())[1:]
    ]
    if search.is_open(group_id):
        issues += [
            GraphIssue(
                PIPELINE_GROUP_UNRESOLVED, e["to_node"], e["to_port"], {"group_id": group_id}
            )
            for e in search.edges
            if e["from_node"] in inside
            and e["to_node"] in search.nodes
            and _block_class(search, e["to_node"]) == "plot"
        ]
    return issues


def _chosen_units(search: SearchGraph) -> set[str]:
    """Every node and group on the way to a model that a Validation node tests. A way that is
    not complete counts as far as it is wired: its other issues say what is missing."""
    chosen: set[str] = set()
    for node in search.nodes.values():
        if node.block_id != VALIDATION_BLOCK:
            continue
        for target in search.targets(node.node_id):
            path = search.path(target)
            chosen.update(_upstream(search, target) if path is None else path)
    return chosen


def _upstream(search: SearchGraph, unit: str) -> set[str]:
    seen: set[str] = set()
    todo = [unit]
    while todo:
        unit = todo.pop()
        if unit not in seen:
            seen.add(unit)
            todo += [search.top(e["from_node"]) for e in search.feeds(unit)]
    return seen


def _is_validated(search: SearchGraph, unit: str) -> bool:
    return any(
        unit in _upstream(search, node.node_id)
        for node in search.nodes.values()
        if node.block_id == VALIDATION_BLOCK
    )


def _try_issues(search: SearchGraph, node_id: str) -> list[GraphIssue]:
    """Values the block refuses; ``try`` on a block that is neither a step nor a model."""
    node = search.nodes[node_id]
    if _block_class(search, node_id) not in _STEP_CLASSES | {"model"}:
        params = {"param_id": next(iter(node.try_params)), "reason": "constraint",
                  "constraint": "only steps and models try values"}  # fmt: skip
        return [GraphIssue(BLOCK_PARAM_INVALID, node_id, params=params)]
    try:
        if search.size(node_id).total <= MAX_COMBINATIONS:  # else refused below
            for _ in search.settings(node_id):
                pass
    except ParamError as error:
        return [GraphIssue(error.code, node_id, params=error.params)]
    return []


def _size_issues(search: SearchGraph) -> list[GraphIssue]:
    """Validation nodes with a way of more than :data:`MAX_COMBINATIONS` combinations."""
    issues: list[GraphIssue] = []
    for node in search.nodes.values():
        if node.block_id != VALIDATION_BLOCK or node.node_id not in search.metas:
            continue
        for target in search.targets(node.node_id):
            path = search.path(target)
            if path is not None and (params := search.too_many(path)) is not None:
                issues.append(
                    GraphIssue(PIPELINE_TOO_MANY_COMBINATIONS, node.node_id, params=params)
                )
    return issues
