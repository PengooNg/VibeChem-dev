# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/__init__.py
"""File formats of a project folder (DATA_MODEL.md §6): pipeline, template, project, model package.

JSON documents are validated with pydantic models (strict JSON types, unknown keys
rejected); the committed ``*.schema.json`` files are their JSON Schema exports
(:func:`json_schemas`). Nothing here uses pickle (ADR-007).
"""

from __future__ import annotations

from typing import Any

from vibechem_engine.formats._files import FormatError
from vibechem_engine.formats.model import (
    MODEL_PACKAGE_INVALID,
    Applicability,
    AxisSpec,
    ModelManifest,
    ModelPackage,
    read_model,
    write_model,
)
from vibechem_engine.formats.pipeline import (
    PIPELINE_FILE_INVALID,
    AllOfGroup,
    Annotation,
    AnyGroup,
    ArrowAnnotation,
    ArrowNote,
    BestOfGroup,
    CanvasNote,
    Frame,
    Group,
    NoteId,
    OneOfGroup,
    PipelineFile,
    PromotedParam,
    TextAnnotation,
    TextNote,
    load_pipeline,
    save_pipeline,
)
from vibechem_engine.formats.project import (
    PROJECT_FILE_INVALID,
    ProjectFile,
    load_project,
    save_project,
)
from vibechem_engine.formats.template import (
    TEMPLATE_FILE_INVALID,
    TemplateFile,
    load_template,
    save_template,
)
from vibechem_engine.formats.upgrade import upgrade_to_validation_v3

__all__ = [
    "MODEL_PACKAGE_INVALID",
    "PIPELINE_FILE_INVALID",
    "PROJECT_FILE_INVALID",
    "TEMPLATE_FILE_INVALID",
    "AllOfGroup",
    "Annotation",
    "AnyGroup",
    "Applicability",
    "ArrowAnnotation",
    "ArrowNote",
    "AxisSpec",
    "BestOfGroup",
    "CanvasNote",
    "FormatError",
    "Frame",
    "Group",
    "ModelManifest",
    "ModelPackage",
    "NoteId",
    "OneOfGroup",
    "PipelineFile",
    "ProjectFile",
    "PromotedParam",
    "TemplateFile",
    "TextAnnotation",
    "TextNote",
    "json_schemas",
    "load_pipeline",
    "load_project",
    "load_template",
    "read_model",
    "save_pipeline",
    "save_project",
    "save_template",
    "upgrade_to_validation_v3",
    "write_model",
]


def json_schemas() -> dict[str, dict[str, Any]]:
    """JSON Schema of each format, keyed by the committed file name."""
    return {
        "pipeline.schema.json": PipelineFile.model_json_schema(),
        "project.schema.json": ProjectFile.model_json_schema(),
        "model_manifest.schema.json": ModelManifest.model_json_schema(),
    }
