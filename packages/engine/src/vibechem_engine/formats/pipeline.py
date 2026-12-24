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
"""

from __future__ import annotations

import os
from typing import Annotated, Literal

from pydantic import Field, JsonValue, field_validator, model_validator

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
    "Annotation",
    "ArrowAnnotation",
    "Edge",
    "Frame",
    "FrameColor",
    "FrameId",
    "Group",
    "GroupId",
    "Node",
    "NodeId",
    "NoteId",
    "PipelineFile",
    "Position",
    "PromotedParam",
    "TextAnnotation",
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


class Position(StrictModel):
    x: float
    y: float


class Node(StrictModel):
    node_id: NodeId
    block_id: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")]
    block_version: Annotated[str, Field(pattern=SEMVER_PATTERN)]
    params: dict[str, JsonValue]
    position: Position
    label: str | None
    auto_run: bool | None = None
    notes: Note | None = None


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
    groups: tuple[Group, ...],
    frames: tuple[Frame, ...],
) -> None:
    """Cross-checks shared by ``PipelineFile`` and ``TemplateFile`` (DATA_MODEL.md §6.3).

    Every edge, group and frame names existing nodes (RISKS.md R50) and no node belongs
    to more than one group.
    """
    known = {n.node_id for n in nodes}
    for edge in edges:
        for node_id in (edge.from_node, edge.to_node):
            if node_id not in known:
                raise ValueError(f"edge {edge.edge_id} names unknown node {node_id}")
    grouped: set[str] = set()
    for group in groups:
        for node_id in group.node_ids:
            if node_id not in known:
                raise ValueError(f"group {group.group_id} names unknown node {node_id}")
            if node_id in grouped:
                raise ValueError(f"node {node_id} belongs to more than one group")
            grouped.add(node_id)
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


class PipelineFile(StrictModel):
    format_version: Literal[3]
    pipeline_id: Annotated[str, Field(pattern=id_pattern("ppl"))]
    name: Annotated[str, Field(min_length=1)]
    revision: Annotated[int, Field(ge=0)]
    nodes: tuple[Node, ...]
    edges: tuple[Edge, ...]
    groups: tuple[Group, ...] = ()
    frames: tuple[Frame, ...] = ()
    annotations: tuple[Annotation, ...] = ()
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
    def _unique_groups(cls, groups: tuple[Group, ...]) -> tuple[Group, ...]:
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

    @model_validator(mode="after")
    def _validate_references(self) -> PipelineFile:
        check_references(self.nodes, self.edges, self.groups, self.frames)
        return self


def load_pipeline(path: str | os.PathLike[str]) -> PipelineFile:
    """Read, migrate and validate a pipeline file; ``FormatError`` if it is invalid."""
    doc = migrate("pipeline", read_json(path, PIPELINE_FILE_INVALID), PIPELINE_FILE_INVALID)
    return validate(PipelineFile, doc, PIPELINE_FILE_INVALID)


def save_pipeline(pipeline: PipelineFile, path: str | os.PathLike[str]) -> None:
    """Write ``pipeline`` to ``path`` (UTF-8 JSON, replaced atomically)."""
    write_atomic(path, dump(pipeline))
