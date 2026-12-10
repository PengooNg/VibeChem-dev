# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/projects.py
"""Project routes: create, open, get, close (DATA_MODEL.md §2.4).

One open project per engine process (§1): create also opens the new project, and
create or open while a project is open → ``409 PROJECT_ALREADY_OPEN``. A ``project_id``
other than the open project's → ``404 PROJECT_NOT_FOUND``. Close drops the open
project and its pending imports, after the ``on_close`` hooks (the run route's: cancel
the project's runs and wait for them).
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field

from vibechem_engine.api.models import ProjectManifest, documented
from vibechem_engine.api.routes import Settings, default_settings
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import ProjectFile, save_project
from vibechem_engine.project import (
    PROJECT_ALREADY_OPEN,
    PROJECT_NOT_FOUND,
    create_project,
    not_writable,
    open_project,
)

__all__ = ["CreateProject", "OpenProject", "Session", "absolute", "invalid", "make_projects_router"]


class OpenProject(BaseModel):
    """``POST /projects/open`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    path: Annotated[str, Field(min_length=1)]


class CreateProject(OpenProject):
    """``POST /projects`` body."""

    name: Annotated[str, Field(min_length=1)]


def invalid(location: tuple[str | int, ...], msg: str) -> RequestValidationError:
    """``422 REQUEST_INVALID`` for one field (``location`` as in ``params.errors``)."""
    return RequestValidationError([{"type": "value_error", "loc": location, "msg": msg}])


def absolute(path: str, *location: str | int) -> Path:
    """``path`` as a ``Path``; ``REQUEST_INVALID`` at ``body.<location>`` if it is relative."""
    # a relative path would depend on the engine's working directory
    if not Path(path).is_absolute():
        raise invalid(("body", *location), "Path must be absolute")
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


@dataclass
class Session:
    """The one open project (``path``, ``project``), its pending imports and the engine
    settings, shared by the routers. Routes hold ``lock`` while they read or change it
    (sync routes run in a thread pool). ``on_close`` runs (under ``lock``) before a
    project closes."""

    lock: threading.Lock = field(default_factory=threading.Lock)
    current: tuple[Path, ProjectFile] | None = None
    imports: dict[str, Any] = field(default_factory=dict[str, Any])
    settings: Settings = field(default_factory=default_settings)
    on_close: list[Callable[[], None]] = field(default_factory=list[Callable[[], None]])

    def opened(self, project_id: str) -> tuple[Path, ProjectFile]:
        """The open project if its id is ``project_id``, else ``404 PROJECT_NOT_FOUND``."""
        if self.current is None or self.current[1].project_id != project_id:
            raise ApiError(
                404, PROJECT_NOT_FOUND, "Project is not open", {"project_id": project_id}
            )
        return self.current

    def save(self, **changes: Any) -> ProjectFile:
        """Write ``project.json`` with ``changes`` and a new ``updated_at``; keep it open.

        ``422 PROJECT_PATH_NOT_WRITABLE`` if the file cannot be written.
        """
        assert self.current is not None
        path, project = self.current
        stamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        updated = project.model_copy(update={**changes, "updated_at": stamp})
        try:
            save_project(updated, path / "project.json")
        except OSError as exc:
            raise not_writable(path, exc) from exc
        self.current = (path, updated)
        return updated


def make_projects_router(session: Session) -> APIRouter:
    """Router for the §2.4 project routes, holding the one open project in ``session``."""
    router = APIRouter()

    def already_open() -> ApiError:
        assert session.current is not None
        return ApiError(
            409,
            PROJECT_ALREADY_OPEN,
            "Another project is open",
            {"project_id": session.current[1].project_id},
        )

    @router.post("/projects", status_code=201, **documented(ProjectManifest, 201))
    def create(body: CreateProject) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        path = absolute(body.path, "path")
        with session.lock:
            if session.current is not None:
                raise already_open()
            session.current = (path, create_project(path, body.name))
            return _manifest(*session.current)

    @router.post("/projects/open", **documented(ProjectManifest))
    def open_(body: OpenProject) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        path = absolute(body.path, "path")
        with session.lock:
            if session.current is not None:
                raise already_open()
            session.current = (path, open_project(path))
            return _manifest(*session.current)

    @router.get("/projects/{project_id}", **documented(ProjectManifest))
    def get(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            return _manifest(*session.opened(project_id))

    @router.post("/projects/{project_id}/close", status_code=204)
    def close(project_id: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            session.opened(project_id)
            for hook in session.on_close:
                hook()
            session.current = None
            session.imports.clear()
        return Response(status_code=204)

    return router
