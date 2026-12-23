# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/template.py
"""Pipeline template file ``templates/<template_id>.vct.json``, format version 1
(DATA_MODEL.md §6.7).

A template is a pipeline's nodes, edges, groups and frames without pipeline id, name or
timestamps. Built-in templates carry i18n keys (``title_key``, ``description_key``) and
a ``task`` hint; user templates carry a ``name``: exactly one of ``title_key`` and
``name`` is set. The node, edge, group and frame shapes and the reference checks are
those of the pipeline file (§6.3). Invalid files raise ``TEMPLATE_FILE_INVALID``.
"""

from __future__ import annotations

import os
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator

from vibechem_engine.formats._files import (
    StrictModel,
    dump,
    read_json,
    repeated,
    validate,
    write_atomic,
)
from vibechem_engine.formats.pipeline import AnyGroup, Edge, Frame, Node, check_references

__all__ = [
    "TEMPLATE_FILE_INVALID",
    "TemplateFile",
    "load_template",
    "save_template",
]

TEMPLATE_FILE_INVALID = "TEMPLATE_FILE_INVALID"
TEMPLATE_ID_PATTERN = r"^tpl_[0-9A-Za-z_]+$"

TemplateId = Annotated[str, Field(pattern=TEMPLATE_ID_PATTERN)]
TemplateTask = Literal["regression", "classification", "exploration"]


class TemplateFile(StrictModel):
    format_version: Literal[1]
    template_id: TemplateId
    title_key: str | None
    name: Annotated[str, Field(min_length=1)] | None
    description_key: str | None
    task: TemplateTask | None
    nodes: tuple[Node, ...]
    edges: tuple[Edge, ...]
    groups: tuple[AnyGroup, ...] = ()
    frames: tuple[Frame, ...] = ()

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

    @model_validator(mode="after")
    def _validate_template(self) -> TemplateFile:
        if (self.title_key is None) == (self.name is None):
            raise ValueError("exactly one of title_key and name must be set")
        check_references(self.nodes, self.edges, self.groups, self.frames)
        return self


def load_template(path: str | os.PathLike[str]) -> TemplateFile:
    """Read and validate a template file; ``FormatError`` if it is invalid."""
    return validate(TemplateFile, read_json(path, TEMPLATE_FILE_INVALID), TEMPLATE_FILE_INVALID)


def save_template(template: TemplateFile, path: str | os.PathLike[str]) -> None:
    """Write ``template`` to ``path`` (UTF-8 JSON, replaced atomically)."""
    write_atomic(path, dump(template))
