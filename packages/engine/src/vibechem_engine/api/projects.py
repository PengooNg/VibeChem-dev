# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/projects.py
"""Project routes: create, open, get, close (DATA_MODEL.md §2.4).

One open project per engine process (§1): create also opens the new project, and
create or open while a project is open → ``409 PROJECT_ALREADY_OPEN``. A ``project_id``
other than the open project's → ``404 PROJECT_NOT_FOUND``. Close drops the open
project (T4.02 adds stopping its runs and flushing writes).
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field

from vibechem_engine.errors import ApiError
from vibechem_engine.formats import ProjectFile
from vibechem_engine.project import (
    PROJECT_ALREADY_OPEN,
    PROJECT_NOT_FOUND,
    create_project,
    open_project,
)

__all__ = ["CreateProject", "OpenProject", "make_projects_router"]


class OpenProject(BaseModel):
    """``POST /projects/open`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    path: Annotated[str, Field(min_length=1)]


class CreateProject(OpenProject):
    """``POST /projects`` body."""

    name: Annotated[str, Field(min_length=1)]


def _absolute(path: str) -> Path:
    # a relative path would depend on the engine's working directory
    if not Path(path).is_absolute():
        raise RequestValidationError(
            [{"type": "value_error", "loc": ("body", "path"), "msg": "Path must be absolute"}]
        )
    return Path(path)


def _manifest(path: Path, project: ProjectFile) -> dict[str, Any]:
    return {
        "project_id": project.project_id,
        "name": project.name,
        "path": path.as_posix(),
        "format_version": project.format_version,
        "created_at": project.created_at,
        "updated_at": project.updated_at,
        "datasets": list(project.datasets),
        "pipelines": list(project.pipelines),
    }


def make_projects_router() -> APIRouter:
    """Router for the §2.4 project routes, holding the one open project."""
    router = APIRouter()
    lock = threading.Lock()  # sync routes run in a thread pool
    current: tuple[Path, ProjectFile] | None = None

    def already_open() -> ApiError:
        assert current is not None
        return ApiError(
            409,
            PROJECT_ALREADY_OPEN,
            "Another project is open",
            {"project_id": current[1].project_id},
        )

    def opened(project_id: str) -> tuple[Path, ProjectFile]:
        if current is None or current[1].project_id != project_id:
            raise ApiError(
                404, PROJECT_NOT_FOUND, "Project is not open", {"project_id": project_id}
            )
        return current

    @router.post("/projects", status_code=201)
    def create(body: CreateProject) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        nonlocal current
        path = _absolute(body.path)
        with lock:
            if current is not None:
                raise already_open()
            current = (path, create_project(path, body.name))
            return _manifest(*current)

    @router.post("/projects/open")
    def open_(body: OpenProject) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        nonlocal current
        path = _absolute(body.path)
        with lock:
            if current is not None:
                raise already_open()
            current = (path, open_project(path))
            return _manifest(*current)

    @router.get("/projects/{project_id}")
    def get(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with lock:
            return _manifest(*opened(project_id))

    @router.post("/projects/{project_id}/close", status_code=204)
    def close(project_id: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        nonlocal current
        with lock:
            opened(project_id)
            current = None
        return Response(status_code=204)

    return router
