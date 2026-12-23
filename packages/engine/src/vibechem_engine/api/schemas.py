# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/schemas.py
"""pydantic models of the ``GET /blocks/{block_id}`` object (DATA_MODEL.md §2.3, §4.3, §5).

:class:`BlockDetail` is DATA_MODEL.md §5 written as a model: it validates what
``vibechem_core.block.BlockMeta.to_detail_dict()`` produces, and
``BlockDetail.model_json_schema()`` gives its JSON Schema for the API description.
The models check the shape only (types, patterns, required fields). The rules between
values (bounds, odd, choices, constraints, ``visible_if``) are checked once, where a
block is defined (``vibechem_core.block``); value validation of a pipeline's
parameters is ``vibechem_core.block.parse_params`` (§5.3).
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

__all__ = [
    "BlockDetail",
    "BlockRefParam",
    "BlockSummary",
    "BoolParam",
    "EnumParam",
    "FloatParam",
    "Implementation",
    "InputPort",
    "IntParam",
    "OutputPort",
    "ParamEntry",
    "SearchOption",
    "SearchSpaceParam",
    "StringParam",
    "VisibleIf",
    "WavelengthRangesParam",
]

type Scalar = str | int | float | bool
SnakeId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*$")]
Key = Annotated[str, Field(min_length=1)]
Constraint = Annotated[
    str,
    Field(
        pattern=r"^[a-z][a-z0-9_]* (<=|>=|<|>|!=) ([a-z][a-z0-9_]*|-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?)$"
    ),
]
PortType = Literal[
    "Spectra", "Table", "Model", "Transform", "Folds", "Results", "ImageCube", "Figure"
]
ParamControl = Literal["slider", "segmented", "range_on_spectrum", "column_picker"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class VisibleIf(_Model):
    """Show the parameter only while ``param_id`` has one of ``values`` (§5.1)."""

    param_id: SnakeId
    values: Annotated[list[Scalar], Field(min_length=1)]


class _Param(_Model):
    param_id: SnakeId
    label_key: Key
    tooltip_key: Key
    advanced: bool
    visible_if: VisibleIf | None = None
    essential: bool | None = None
    control: ParamControl | None = None
    preview: bool | None = None


class _Number(_Param):
    min: int | float | None = None
    max: int | float | None = None
    unit: Key | None = None
    constraint: Constraint | None = None


class IntParam(_Number):
    type: Literal["int"]
    default: int
    odd_only: Literal[True] | None = None


class FloatParam(_Number):
    type: Literal["float"]
    default: float


class BoolParam(_Param):
    type: Literal["bool"]
    default: bool


class StringParam(_Param):
    type: Literal["string"]
    default: str


class EnumParam(_Param):
    type: Literal["enum"]
    default: Scalar
    choices: Annotated[list[Scalar], Field(min_length=1)]


FiniteNumber = Annotated[float, Field(allow_inf_nan=False)]
RangePair = Annotated[list[FiniteNumber], Field(min_length=2, max_length=2)]


class WavelengthRangesParam(_Param):
    """``[[a, b], ...]``: at least one pair in the input axis unit, either order (§5.2)."""

    type: Literal["wavelength_ranges"]
    default: Annotated[list[RangePair], Field(min_length=1)]


class SearchOption(_Model):
    """One option of a ``search_space`` slot (§5.2): a block id and its parameter values."""

    block_id: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")]
    params: dict[str, object]


class SearchSpaceParam(_Param):
    """Ordered slots of options, ``null`` = skip the slot (§5.2, proposed T2.10c)."""

    type: Literal["search_space"]
    default: Annotated[
        list[Annotated[list[SearchOption | None], Field(min_length=1)]], Field(min_length=1)
    ]


class BlockRefParam(_Param):
    """``{"block_id", "params"}`` of one registered block (§5.2, proposed T2.10d)."""

    type: Literal["block_ref"]
    default: SearchOption


ParamEntry = Annotated[
    IntParam
    | FloatParam
    | BoolParam
    | EnumParam
    | StringParam
    | WavelengthRangesParam
    | SearchSpaceParam
    | BlockRefParam,
    Field(discriminator="type"),
]
"""One entry of ``params`` (§5.1, implemented types of §5.2)."""


class InputPort(_Model):
    port_id: SnakeId
    port_type: PortType
    required: bool
    multiple: bool
    requires: list[Literal["y", "classes", "groups", "spatial"]] | None = None
    rows_match: SnakeId | None = None
    axis_match: SnakeId | None = None
    refit_per_fold: Literal[True] | None = None


class OutputPort(_Model):
    port_id: SnakeId
    port_type: PortType


class Implementation(_Model):
    library: Key
    function: Key


class BlockSummary(_Model):
    """One ``GET /blocks`` entry (DATA_MODEL.md §2.3)."""

    block_id: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")]
    version: Annotated[str, Field(pattern=r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")]
    block_class: SnakeId
    title_key: Key
    tooltip_key: Key
    search_key: Key
    icon: Key
    fitted: bool
    cost: Literal["light", "heavy"]
    tier: Literal["P0", "P1", "P2"]
    inputs: list[InputPort]
    outputs: list[OutputPort]


class BlockDetail(BlockSummary):
    """``GET /blocks/{block_id}``: the list entry plus parameters (DATA_MODEL.md §2.3)."""

    params: list[ParamEntry]
    references: list[Key]
    implementation: Implementation
    help_key: Key
    custom_panel: Key | None
