# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/pipelines.py
"""Pipeline routes: create, list, read, replace, delete, validate, save-as-template
(DATA_MODEL.md §2.6).

Each pipeline is ``pipelines/<pipeline_id>.vcp.json`` (§6.3), listed in
``project.pipelines``. ``create`` makes a blank pipeline or copies a template's nodes,
edges, groups and frames (``GET /templates``, §6.7), optionally binding its
``data.dataset`` nodes to a dataset. ``PUT`` replaces the whole document under optimistic
concurrency: header ``If-Match: <revision>``, a stale revision →
``409 PIPELINE_REVISION_CONFLICT``; the engine sets ``revision + 1``, keeps
``created_at`` and sets ``updated_at``. ``validate`` runs ``vibechem.Pipeline.validate``
(graph, types, parameters, leakage, block versions, implicit conversions, targets the
pipeline's datasets lack) without running anything. ``save-as-template`` writes the stored
pipeline (dataset ids reset to the block default) as ``templates/<template_id>.vct.json``.
The routes read and write the files under ``session.files``, not under the engine lock.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Callable, Mapping
from dataclasses import asdict, replace
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Body, Header, Response
from pydantic import BaseModel, ConfigDict, Field

from vibechem_core.blocks import default_registry
from vibechem_core.blocks.data.dataset import DATASET_PORT, dataset_output_ports
from vibechem_core.errors import ErrorParam, ParamError
from vibechem_engine.api.estimates import NodeLimits, estimate_pipeline, pipeline_limits
from vibechem_engine.api.models import PipelineList, TemplateEntry, Validation, documented
from vibechem_engine.api.projects import Session, invalid
from vibechem_engine.api.routes import limit_preset
from vibechem_engine.api.templates import TEMPLATE_NOT_FOUND, find_template, summary
from vibechem_engine.compiler import PIPELINE_FOLDS_SOURCE_MISMATCH
from vibechem_engine.compiler.leakage import PIPELINE_LEAKAGE
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import (
    PIPELINE_FILE_INVALID,
    PipelineFile,
    ProjectFile,
    TemplateFile,
    load_pipeline,
    save_pipeline,
    save_template,
)
from vibechem_engine.formats._files import timestamp
from vibechem_engine.formats._files import validate as validate_document
from vibechem_engine.formats.migrations import migrate
from vibechem_engine.graph import (
    PIPELINE_PORT_UNKNOWN,
    GraphIssue,
)
from vibechem_engine.ids import new_id
from vibechem_engine.pipeline import DATASET_BLOCK, PIPELINE_BLOCK_VERSION_CHANGED, Pipeline
from vibechem_engine.project import not_writable
from vibechem_engine.project.datasets import DATASET_NOT_FOUND, dataset_info
from vibechem_engine.templates import instantiate

__all__ = [
    "PIPELINE_NOT_FOUND",
    "PIPELINE_REVISION_CONFLICT",
    "CreatePipeline",
    "SaveAsTemplate",
    "dataset_port_issues",
    "make_pipelines_router",
]

_log = logging.getLogger(__name__)

PIPELINE_NOT_FOUND = "PIPELINE_NOT_FOUND"
PIPELINE_REVISION_CONFLICT = "PIPELINE_REVISION_CONFLICT"

_LEAKAGE_CODES = {PIPELINE_LEAKAGE, PIPELINE_FOLDS_SOURCE_MISMATCH}


class CreatePipeline(BaseModel):
    """``POST …/pipelines`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Annotated[str, Field(min_length=1)]
    template_id: str | None = None
    dataset_id: str | None = None


class SaveAsTemplate(BaseModel):
    """``POST …/pipelines/{pipeline_id}/save-as-template`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Annotated[str, Field(min_length=1)]


def _file(path: Path, pipeline_id: str) -> Path:
    return path / "pipelines" / f"{pipeline_id}.vcp.json"


def _save(session: Session, path: Path, pipeline: PipelineFile) -> None:
    """Write the pipeline's file. The caller holds ``session.files``."""
    final = _file(path, pipeline.pipeline_id)
    staging = _file(path, f"tmp-{pipeline.pipeline_id}")
    try:
        try:
            save_pipeline(pipeline, staging)
            # Windows cannot replace a file that is open: the run, result and export routes
            # read pipelines under the engine lock, so take it for the rename (only)
            with session.lock:
                staging.replace(final)
        finally:
            staging.unlink(missing_ok=True)
    except OSError as exc:
        raise not_writable(path, exc) from exc


def _contents(path: Path, project: ProjectFile, pipeline: PipelineFile) -> dict[str, set[str]]:
    """The targets (``y``, ``classes``) each project dataset in ``pipeline`` has, by id."""
    contents: dict[str, set[str]] = {}
    for dataset_id in Pipeline(pipeline).dataset_ids:
        if dataset_id not in project.datasets:
            continue
        try:
            info = dataset_info(path, dataset_id)
            has = {"y": info["y_columns"], "classes": info["class_columns"]}
        except (
            OSError,
            KeyError,
            TypeError,
            ValueError,
        ):  # not judged; a run reports the damaged dataset
            _log.warning("validate: cannot read dataset %s metadata", dataset_id, exc_info=True)
            continue
        contents[dataset_id] = {target for target, columns in has.items() if columns}
    return contents


def dataset_port_issues(
    path: Path, project: ProjectFile, doc: Mapping[str, Any]
) -> list[GraphIssue]:
    """``PIPELINE_PORT_UNKNOWN`` for each ``output_ports`` id of a data node that its dataset
    has no range for. A dataset that is missing or damaged is not judged."""
    issues: list[GraphIssue] = []
    for node in doc["nodes"]:
        params = node.get("params", {})
        dataset_id = params.get("dataset_id")
        if node["block_id"] != DATASET_BLOCK or dataset_id not in project.datasets:
            continue
        try:
            named = [p for p in dataset_output_ports(params) if p != DATASET_PORT]
            if not named:
                continue
            has = {o["port_id"] for o in dataset_info(path, dataset_id)["outputs"]}
        except ParamError:
            continue  # an issue of the graph rules
        except (OSError, KeyError, TypeError, ValueError):
            _log.warning("validate: cannot read dataset %s metadata", dataset_id, exc_info=True)
            continue
        where: dict[str, ErrorParam] = {"direction": "output", "edge_id": None}
        issues += [
            GraphIssue(PIPELINE_PORT_UNKNOWN, node["node_id"], p, where)
            for p in named
            if p not in has
        ]
    return issues


def _validation(
    pipeline: PipelineFile, contents: Mapping[str, set[str]], port_issues: list[GraphIssue]
) -> dict[str, Any]:
    try:
        issues, leakage_checked = Pipeline(pipeline).validate_with_status(contents)
    except ValueError as exc:  # a graph the file schema accepts but the compiler cannot read
        raise ApiError(
            422,
            PIPELINE_FILE_INVALID,
            "Malformed pipeline",
            {"pipeline_id": pipeline.pipeline_id, "reason": str(exc)},
        ) from exc
    issues = _one_version_note([*issues, *port_issues])
    errors = {i.code for i in issues if i.severity == "error"}
    return {
        "valid": not errors,
        "issues": [i.to_dict() for i in issues],
        # true only when the leakage rules ran and found nothing (§2.6, R80)
        "leakage_safe": leakage_checked and not errors & {PIPELINE_PORT_UNKNOWN, *_LEAKAGE_CODES},
    }


def _one_version_note(issues: list[GraphIssue]) -> list[GraphIssue]:
    """The blocks whose results may differ from those of the version that made them, as one issue
    of the pipeline instead of one per block (Quan 2026-12-25)."""
    changed = [i for i in issues if i.code == PIPELINE_BLOCK_VERSION_CHANGED]
    if not changed:
        return issues
    note = replace(
        changed[0], node_id=None, params={"node_ids": [i.node_id for i in changed if i.node_id]}
    )
    return [*(i for i in issues if i.code != PIPELINE_BLOCK_VERSION_CHANGED), note]


def _limits_out(limits: Mapping[str, NodeLimits]) -> dict[str, dict[str, Any]]:
    """For JSON, which has no infinity: a limit that does not apply is ``null``."""
    return {
        node_id: {
            name: None if value == math.inf else value for name, value in asdict(found).items()
        }
        for node_id, found in limits.items()
    }


type StaleNodes = Callable[[ProjectFile, PipelineFile, int, int], list[str]]


def make_pipelines_router(session: Session, stale_nodes: StaleNodes) -> APIRouter:
    """Router for the §2.6 pipeline routes of the open project in ``session``;
    ``stale_nodes(project, pipeline, cache_cap_bytes, default_seed)`` lists the nodes whose run
    results are out of date."""
    router = APIRouter()

    def known(project_id: str, pipeline_id: str) -> Path:
        path, project = session.opened(project_id)
        if pipeline_id not in project.pipelines:
            raise ApiError(
                404, PIPELINE_NOT_FOUND, "Unknown pipeline", {"pipeline_id": pipeline_id}
            )
        return path

    @router.post(
        "/projects/{project_id}/pipelines", status_code=201, **documented(PipelineFile, 201)
    )
    def create(project_id: str, body: CreatePipeline) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        if body.template_id is None and body.dataset_id is not None:
            raise invalid(("body", "dataset_id"), "dataset_id requires a template_id")
        with session.files:
            path, project = session.opened(project_id)
            content: dict[str, Any] = {"nodes": (), "edges": (), "groups": (), "frames": ()}
            if body.template_id is not None:
                template = find_template((path, project), body.template_id)
                if template is None:
                    raise ApiError(
                        404,
                        TEMPLATE_NOT_FOUND,
                        "Unknown template",
                        {"template_id": body.template_id},
                    )
                if body.dataset_id is not None and body.dataset_id not in project.datasets:
                    raise ApiError(
                        404, DATASET_NOT_FOUND, "Unknown dataset", {"dataset_id": body.dataset_id}
                    )
                content = instantiate(template, body.dataset_id)
            stamp = timestamp()
            pipeline = PipelineFile(
                format_version=3,
                pipeline_id=new_id("ppl"),
                name=body.name,
                revision=0,
                nodes=content["nodes"],
                edges=content["edges"],
                groups=content["groups"],
                frames=content["frames"],
                created_at=stamp,
                updated_at=stamp,
            )
            _save(session, path, pipeline)
            try:
                session.save(pipelines=(*project.pipelines, pipeline.pipeline_id))
            except ApiError:
                _file(path, pipeline.pipeline_id).unlink(missing_ok=True)  # no unlisted file
                raise
            return pipeline.model_dump(mode="json")

    @router.get("/projects/{project_id}/pipelines", **documented(PipelineList))
    def pipelines(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.files:
            path, project = session.opened(project_id)
            docs = [load_pipeline(_file(path, p), upgrade=False) for p in project.pipelines]
        return {
            "pipelines": [
                {"pipeline_id": d.pipeline_id, "name": d.name, "revision": d.revision,
                 "updated_at": d.updated_at}
                for d in docs
            ]
        }  # fmt: skip

    @router.get("/projects/{project_id}/pipelines/{pipeline_id}", **documented(PipelineFile))
    def get(project_id: str, pipeline_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.files:
            path = known(project_id, pipeline_id)
            return load_pipeline(_file(path, pipeline_id), upgrade=False).model_dump(mode="json")

    @router.put("/projects/{project_id}/pipelines/{pipeline_id}", **documented(PipelineFile))
    def put(  # pyright: ignore[reportUnusedFunction]
        project_id: str,
        pipeline_id: str,
        body: Annotated[dict[str, Any], Body()],
        if_match: Annotated[str | None, Header()] = None,
    ) -> dict[str, Any]:
        if if_match is None or not (if_match.isascii() and if_match.isdecimal()):
            raise invalid(("header", "if-match"), "If-Match must be the pipeline's revision")
        with session.files:
            path = known(project_id, pipeline_id)
            stored = load_pipeline(_file(path, pipeline_id), upgrade=False)
            if int(if_match) != stored.revision:
                raise ApiError(
                    409,
                    PIPELINE_REVISION_CONFLICT,
                    "The pipeline was changed elsewhere",
                    {"pipeline_id": pipeline_id, "revision": stored.revision},
                )
            migrated = migrate("pipeline", dict(body), PIPELINE_FILE_INVALID)
            new = validate_document(PipelineFile, migrated, PIPELINE_FILE_INVALID)
            if new.pipeline_id != pipeline_id:
                raise invalid(("body", "pipeline_id"), "pipeline_id must match the path")
            saved = new.model_copy(
                update={
                    "revision": stored.revision + 1,
                    "created_at": stored.created_at,
                    "updated_at": timestamp(),
                }
            )
            _save(session, path, saved)
            return saved.model_dump(mode="json")

    @router.delete("/projects/{project_id}/pipelines/{pipeline_id}", status_code=204)
    def delete(project_id: str, pipeline_id: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        with session.files:
            path = known(project_id, pipeline_id)
            project = session.opened(project_id)[1]
            session.save(pipelines=tuple(p for p in project.pipelines if p != pipeline_id))
            _file(path, pipeline_id).unlink(missing_ok=True)
        return Response(status_code=204)

    @router.post(
        "/projects/{project_id}/pipelines/{pipeline_id}/save-as-template",
        status_code=201,
        **documented(TemplateEntry, 201),
    )
    def save_as_template(  # pyright: ignore[reportUnusedFunction]
        project_id: str, pipeline_id: str, body: SaveAsTemplate
    ) -> dict[str, Any]:
        with session.files:
            path = known(project_id, pipeline_id)
            pipeline = load_pipeline(_file(path, pipeline_id), upgrade=False)
            template = TemplateFile(
                format_version=1,
                template_id=new_id("tpl"),
                title_key=None,
                name=body.name,
                description_key=None,
                task=None,
                nodes=tuple(
                    node.model_copy(update={"params": {**node.params, "dataset_id": "dataset"}})
                    if node.block_id == "data.dataset"
                    else node
                    for node in pipeline.nodes
                ),
                edges=pipeline.edges,
                groups=pipeline.groups,
                frames=pipeline.frames,
            )
            folder = path / "templates"
            try:
                folder.mkdir(parents=True, exist_ok=True)
                save_template(template, folder / f"{template.template_id}.vct.json")
            except OSError as exc:
                raise not_writable(path, exc) from exc
            return summary(template)

    @router.post(
        "/projects/{project_id}/pipelines/{pipeline_id}/validate", **documented(Validation)
    )
    def validate(project_id: str, pipeline_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.files:
            generation = session.generation
            path = known(project_id, pipeline_id)
            project = session.opened(project_id)[1]
            pipeline = load_pipeline(_file(path, pipeline_id), upgrade=False)
            contents = _contents(path, project, pipeline)
            port_issues = dataset_port_issues(path, project, pipeline.model_dump(mode="json"))
        found = _validation(pipeline, contents, port_issues)
        with session.files:  # a closing project waits: stale_nodes may open its cache
            path, project = session.opened(project_id, generation)
            cap, seed = session.settings.cache_cap_bytes, session.settings.default_seed
            return {
                **found,
                "stale_nodes": stale_nodes(project, pipeline, cap, seed),
                "est_s": estimate_pipeline(path, project, pipeline, default_registry()),
                "limits": _limits_out(
                    pipeline_limits(
                        path,
                        project,
                        pipeline,
                        default_registry(),
                        preset=limit_preset(session.settings),
                    )
                ),
            }

    return router
