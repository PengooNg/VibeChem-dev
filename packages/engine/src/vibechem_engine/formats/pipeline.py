# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/pipeline.py
"""Pipeline file ``pipelines/<pipeline_id>.vcp.json``, format version 3 (DATA_MODEL.md §6.3).

The file is the pipeline document of §2.6. :class:`PipelineFile` is its schema; the
committed ``pipeline.schema.json`` is its JSON Schema export. Beyond the JSON Schema the
model checks that node, edge, group, frame and annotation ids are unique, that every edge,
group and frame names existing nodes (RISKS.md R50), that groups are disjoint over
``node_ids``, and that every promoted parameter names a node inside its group. Ports,
types, block parameters and promoted parameter existence on the inner block are checked by
``vibechem_engine.graph`` and ``vibechem_engine.pipeline`` when the pipeline is validated.

Phase 7 fields (DATA_MODEL.md §9.6, ADR-013, ADR-015), all optional and written only when
set: ``node.try`` (values to try), ``node.tests`` (the pills of a ``validate.validation``
node), ``node.auto_run_override``, the executable groups ``one_of``, ``all_of`` and
``best_of`` beside the visual groups of ADR-012, and ``notes`` beside ``annotations``.
What their values mean is checked where they are used, not here.
"""

from __future__ import annotations

import os
from typing import Annotated, Literal, cast

from pydantic import (
    ConfigDict,
    Discriminator,
    Field,
    JsonValue,
    Tag,
    field_validator,
    model_validator,
)

from vibechem_engine.formats._files import (
    SEMVER_PATTERN,
    StrictModel,
    Timestamp,
    dump,
    id_pattern,
    read_json,
    repeated,
    validate,
    write_atomic,
)
from vibechem_engine.formats.migrations import migrate

__all__ = [
    "MAX_NOTE_LENGTH",
    "PIPELINE_FILE_INVALID",
    "AllOfGroup",
    "Annotation",
    "AnyGroup",
    "ArrowAnnotation",
    "ArrowNote",
    "BestOfGroup",
    "CanvasNote",
    "Edge",
    "Frame",
    "FrameColor",
    "FrameId",
    "Group",
    "GroupId",
    "Node",
    "NodeId",
    "NoteId",
    "OneOfGroup",
    "PipelineFile",
    "Position",
    "PromotedParam",
    "TextAnnotation",
    "TextNote",
    "check_references",
    "load_pipeline",
    "save_pipeline",
]

PIPELINE_FILE_INVALID = "PIPELINE_FILE_INVALID"
MAX_NOTE_LENGTH = 2000

NodeId = Annotated[str, Field(pattern=id_pattern("nd"))]
GroupId = Annotated[str, Field(pattern=id_pattern("grp"))]
FrameId = Annotated[str, Field(pattern=id_pattern("frm"))]
NoteId = Annotated[str, Field(pattern=id_pattern("nt"))]
MemberId = Annotated[str, Field(pattern=r"^(nd|grp)_[0-9A-Za-z]+$")]
PortId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*$")]
ParamId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*$")]
Note = Annotated[str, Field(max_length=MAX_NOTE_LENGTH)]
FrameColor = Literal[
    "data",
    "explore",
    "preprocess",
    "split",
    "select",
    "model",
    "transfer",
    "stats",
    "imaging",
    "deploy",
]


def _unset(value: object) -> bool:
    return value is None or value == ()


class Position(StrictModel):
    x: float
    y: float


class Node(StrictModel):
    model_config = ConfigDict(serialize_by_alias=True)  # ``try_`` is ``try`` in the file

    node_id: NodeId
    block_id: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")]
    block_version: Annotated[str, Field(pattern=SEMVER_PATTERN)]
    params: dict[str, JsonValue]
    position: Position
    label: str | None
    auto_run: bool | None = None
    notes: Note | None = None
    try_: dict[ParamId, JsonValue] | None = Field(default=None, alias="try", exclude_if=_unset)
    tests: tuple[dict[str, JsonValue], ...] | None = Field(default=None, exclude_if=_unset)
    auto_run_override: Literal["auto", "always", "wait"] | None = Field(
        default=None, exclude_if=_unset
    )

    @model_validator(mode="after")
    def _tests_on_validation_only(self) -> Node:
        if self.tests is not None and self.block_id != "validate.validation":
            raise ValueError("only a validate.validation node has tests")
        return self


class Edge(StrictModel):
    edge_id: Annotated[str, Field(pattern=id_pattern("eg"))]
    from_node: NodeId
    from_port: PortId
    to_node: NodeId
    to_port: PortId


class PromotedParam(StrictModel):
    node_id: NodeId
    param: ParamId


class Group(StrictModel):
    group_id: GroupId
    label: Annotated[str, Field(min_length=1)]
    node_ids: Annotated[tuple[NodeId, ...], Field(min_length=1)]
    promoted_params: tuple[PromotedParam, ...] = ()
    collapsed: bool = False

    @field_validator("node_ids")
    @classmethod
    def _unique_node_ids(cls, node_ids: tuple[NodeId, ...]) -> tuple[NodeId, ...]:
        if twice := repeated(list(node_ids)):
            raise ValueError(f"repeated node_id {twice} in group")
        return node_ids

    @model_validator(mode="after")
    def _promoted_params_valid(self) -> Group:
        members = set(self.node_ids)
        seen: set[tuple[str, str]] = set()
        for item in self.promoted_params:
            if item.node_id not in members:
                raise ValueError(
                    f"promoted param {item.param} names node {item.node_id} outside group"
                )
            key = (item.node_id, item.param)
            if key in seen:
                raise ValueError(f"repeated promoted param {item.node_id}.{item.param}")
            seen.add(key)
        return self


class _ExecutableGroup(StrictModel):
    """A group that says which combinations exist (ADR-013). ``members`` are nodes or
    executable groups; an empty group is a frame still to be filled."""

    group_id: GroupId
    members: tuple[MemberId, ...] = ()
    folded: bool = False

    @field_validator("members")
    @classmethod
    def _unique_members(cls, members: tuple[MemberId, ...]) -> tuple[MemberId, ...]:
        if twice := repeated(list(members)):
            raise ValueError(f"repeated member {twice} in group")
        return members


class OneOfGroup(_ExecutableGroup):
    kind: Literal["one_of"]
    allow_none: bool = False


class AllOfGroup(_ExecutableGroup):
    kind: Literal["all_of"]


class BestOfGroup(_ExecutableGroup):
    kind: Literal["best_of"]
    allow_skip: bool = True
    scaling_last: bool = True
    ties: tuple[tuple[MemberId, MemberId], ...] = ()

    @model_validator(mode="after")
    def _ties_name_members(self) -> BestOfGroup:
        if unknown := sorted({m for tie in self.ties for m in tie} - set(self.members)):
            raise ValueError(f"ties name {unknown}, not members of group {self.group_id}")
        return self


def _group_tag(value: object) -> str:
    """A visual group has no ``kind``. The ``@`` keeps the tag out of error locations."""
    if isinstance(value, dict):
        kind = cast(dict[str, object], value).get("kind")
    else:
        kind = getattr(value, "kind", None)
    return "@visual" if kind is None else f"@{kind}"


AnyGroup = Annotated[
    Annotated[Group, Tag("@visual")]
    | Annotated[OneOfGroup, Tag("@one_of")]
    | Annotated[AllOfGroup, Tag("@all_of")]
    | Annotated[BestOfGroup, Tag("@best_of")],
    Discriminator(_group_tag),
]


class Frame(StrictModel):
    frame_id: FrameId
    label: Annotated[str, Field(min_length=1)]
    node_ids: tuple[NodeId, ...] = ()
    color: FrameColor | None = None
    notes: Note | None = None

    @field_validator("node_ids")
    @classmethod
    def _unique_node_ids(cls, node_ids: tuple[NodeId, ...]) -> tuple[NodeId, ...]:
        if twice := repeated(list(node_ids)):
            raise ValueError(f"repeated node_id {twice} in frame")
        return node_ids


def check_references(
    nodes: tuple[Node, ...],
    edges: tuple[Edge, ...],
    groups: tuple[AnyGroup, ...],
    frames: tuple[Frame, ...],
) -> None:
    """Cross-checks shared by ``PipelineFile`` and ``TemplateFile`` (DATA_MODEL.md §6.3).

    Every edge, group and frame names existing nodes (RISKS.md R50), no node or group
    belongs to more than one group, and executable groups nest two levels at most.
    """
    known = {n.node_id for n in nodes}
    for edge in edges:
        for node_id in (edge.from_node, edge.to_node):
            if node_id not in known:
                raise ValueError(f"edge {edge.edge_id} names unknown node {node_id}")
    executable = {g.group_id: g.members for g in groups if not isinstance(g, Group)}
    grouped: set[str] = set()
    for group in groups:
        visual = isinstance(group, Group)
        for member in group.node_ids if visual else group.members:
            if member not in known and (visual or member not in executable):
                raise ValueError(f"group {group.group_id} names unknown node {member}")
            if member in grouped:
                raise ValueError(f"{member} belongs to more than one group")
            grouped.add(member)
    # two levels at most, which also rules out a group that holds itself
    for group_id, members in executable.items():
        if any(m in executable for child in members for m in executable.get(child, ())):
            raise ValueError(f"group {group_id}: groups nest two levels at most")
    for frame in frames:
        for node_id in frame.node_ids:
            if node_id not in known:
                raise ValueError(f"frame {frame.frame_id} names unknown node {node_id}")


class TextAnnotation(StrictModel):
    id: NoteId
    kind: Literal["text"]
    x: float
    y: float
    text: Note


class ArrowAnnotation(StrictModel):
    id: NoteId
    kind: Literal["arrow"]
    x1: float
    y1: float
    x2: float
    y2: float


Annotation = Annotated[TextAnnotation | ArrowAnnotation, Field(discriminator="kind")]


class TextNote(StrictModel):
    note_id: NoteId
    kind: Literal["text"]
    x: float
    y: float
    text: Note


class ArrowNote(StrictModel):
    note_id: NoteId
    kind: Literal["arrow"]
    x: float
    y: float
    x2: float
    y2: float


CanvasNote = Annotated[TextNote | ArrowNote, Field(discriminator="kind")]


class PipelineFile(StrictModel):
    format_version: Literal[3]
    pipeline_id: Annotated[str, Field(pattern=id_pattern("ppl"))]
    name: Annotated[str, Field(min_length=1)]
    revision: Annotated[int, Field(ge=0)]
    nodes: tuple[Node, ...]
    edges: tuple[Edge, ...]
    groups: tuple[AnyGroup, ...] = ()
    frames: tuple[Frame, ...] = ()
    annotations: tuple[Annotation, ...] = ()
    notes: tuple[CanvasNote, ...] = Field(default=(), exclude_if=_unset)
    created_at: Timestamp
    updated_at: Timestamp

    @field_validator("nodes")
    @classmethod
    def _unique_nodes(cls, nodes: tuple[Node, ...]) -> tuple[Node, ...]:
        if twice := repeated([n.node_id for n in nodes]):
            raise ValueError(f"repeated node_id {twice}")
        return nodes

    @field_validator("edges")
    @classmethod
    def _unique_edges(cls, edges: tuple[Edge, ...]) -> tuple[Edge, ...]:
        if twice := repeated([e.edge_id for e in edges]):
            raise ValueError(f"repeated edge_id {twice}")
        return edges

    @field_validator("groups")
    @classmethod
    def _unique_groups(cls, groups: tuple[AnyGroup, ...]) -> tuple[AnyGroup, ...]:
        if twice := repeated([g.group_id for g in groups]):
            raise ValueError(f"repeated group_id {twice}")
        return groups

    @field_validator("frames")
    @classmethod
    def _unique_frames(cls, frames: tuple[Frame, ...]) -> tuple[Frame, ...]:
        if twice := repeated([f.frame_id for f in frames]):
            raise ValueError(f"repeated frame_id {twice}")
        return frames

    @field_validator("annotations")
    @classmethod
    def _unique_annotations(cls, annotations: tuple[Annotation, ...]) -> tuple[Annotation, ...]:
        if twice := repeated([a.id for a in annotations]):
            raise ValueError(f"repeated annotation id {twice}")
        return annotations

    @field_validator("notes")
    @classmethod
    def _unique_notes(cls, notes: tuple[CanvasNote, ...]) -> tuple[CanvasNote, ...]:
        if twice := repeated([n.note_id for n in notes]):
            raise ValueError(f"repeated note_id {twice}")
        return notes

    @model_validator(mode="after")
    def _validate_references(self) -> PipelineFile:
        check_references(self.nodes, self.edges, self.groups, self.frames)
        return self


def load_pipeline(path: str | os.PathLike[str], *, upgrade: bool = True) -> PipelineFile:
    """Read, migrate and validate a pipeline file; ``FormatError`` if it is invalid.

    A file of format 1 or 2, or one with an older validation block, comes back in the Phase 7
    forms (:func:`~vibechem_engine.formats.upgrade.upgraded`). ``upgrade=False`` reads it as
    stored: the open project's pipelines were upgraded when it opened, and the engine must
    hold the nodes the canvas shows.
    """
    found = read_json(path, PIPELINE_FILE_INVALID)
    version = found.get("format_version")
    doc = migrate("pipeline", found, PIPELINE_FILE_INVALID)
    pipeline = validate(PipelineFile, doc, PIPELINE_FILE_INVALID)
    if not upgrade:
        return pipeline
    from vibechem_engine.formats.upgrade import upgraded  # noqa: PLC0415  (it imports this module)

    return upgraded(pipeline, old_format=version != doc["format_version"])


def save_pipeline(pipeline: PipelineFile, path: str | os.PathLike[str]) -> None:
    """Write ``pipeline`` to ``path`` (UTF-8 JSON, replaced atomically)."""
    write_atomic(path, dump(pipeline))
