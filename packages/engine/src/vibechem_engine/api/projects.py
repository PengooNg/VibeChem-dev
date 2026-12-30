# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/projects.py
"""Project routes: create, open, unpack, get, close (DATA_MODEL.md §2.4).

One open project per engine process (§1): create also opens the new project, and
create or open while a project is open → ``409 PROJECT_ALREADY_OPEN``. A ``project_id``
other than the open project's → ``404 PROJECT_NOT_FOUND``. Close drops the open
project and its pending imports, and runs the ``on_close`` hooks (cancel the running
imports; cancel the project's runs and wait for them).

Two locks (:class:`Session`): ``lock`` is the engine lock every route takes, held only to
read or swap what is in memory; ``files`` serialises the small project files and may be
held during disk access. Unpacking an archive takes neither: it makes a new folder that no
project uses yet.
"""

from __future__ import annotations

import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from vibechem_engine.api.models import ProjectManifest, UnpackedProject, documented
from vibechem_engine.api.routes import Settings, default_settings
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import ProjectFile, save_project
from vibechem_engine.formats.archive import unpack_project
from vibechem_engine.project import (
    PROJECT_ALREADY_OPEN,
    PROJECT_NOT_FOUND,
    PROJECT_PATH_NOT_FOUND,
    SUBFOLDERS,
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
    create_subfolder: bool = False
    """If ``path`` holds files, create the project in a new folder in it, named after
    ``name``, instead of refusing it."""


class RenameProject(BaseModel):
    """``PATCH /projects/{project_id}`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class UnpackProject(OpenProject):
    """``POST /projects/unpack`` body: ``path`` is the folder that gets the new one."""

    archive_path: Annotated[str, Field(min_length=1)]


def invalid(location: tuple[str | int, ...], msg: str) -> RequestValidationError:
    """``422 REQUEST_INVALID`` for one field (``location`` as in ``params.errors``)."""
    return RequestValidationError([{"type": "value_error", "loc": location, "msg": msg}])


def absolute(path: str, *location: str | int) -> Path:
    """``path`` as a ``Path``; ``REQUEST_INVALID`` at ``body.<location>`` if it is relative."""
    # a relative path would depend on the engine's working directory
    if not Path(path).is_absolute():
        raise invalid(("body", *location), "Path must be absolute")
    return Path(path)


_NOT_IN_FILE_NAMES = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _subfolder(parent: Path, name: str) -> Path:
    """A new, empty folder in ``parent``: ``<name>``, else ``<name> 2``, ``<name> 3``, …"""
    base = _NOT_IN_FILE_NAMES.sub("_", name)[:100].strip(" .") or "project"
    number = 1
    while True:
        folder = parent / (base if number == 1 else f"{base} {number}")
        try:
            folder.mkdir()  # claims the name: fails if anything has it
        except FileExistsError:
            number += 1
        else:
            return folder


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
    """The one open project (``path``, ``project``), its imports and the engine settings,
    shared by the routers (sync routes run in a thread pool).

    ``lock`` is needed to change any field, and is only held for that or to read several
    fields together: never for file work, which would stall every other request. ``files``
    is held by whoever changes ``current`` or reads or writes ``project.json``, the
    pipelines and the datasets' ``state.json``, so a holder of ``files`` may read
    ``current`` without ``lock``. Reading, checking and writing whole datasets needs
    neither. Take ``files`` before ``lock``, never the other way round.

    ``generation`` counts openings and closings: work that ran without a lock passes the
    value it started with to :meth:`opened` before it keeps its result. ``on_close`` runs
    (under ``files``) when a project closes, after it stopped being the open one."""

    lock: threading.Lock = field(default_factory=threading.Lock)
    files: threading.Lock = field(default_factory=threading.Lock)
    current: tuple[Path, ProjectFile] | None = None
    generation: int = 0
    imports: dict[str, Any] = field(default_factory=dict[str, Any])
    settings: Settings = field(default_factory=default_settings)
    on_close: list[Callable[[], None]] = field(default_factory=list[Callable[[], None]])

    def opened(self, project_id: str, generation: int | None = None) -> tuple[Path, ProjectFile]:
        """The open project if its id is ``project_id`` (and it was not closed since
        ``generation``), else ``404 PROJECT_NOT_FOUND``."""
        if (
            self.current is None
            or self.current[1].project_id != project_id
            or generation not in (None, self.generation)
        ):
            raise ApiError(
                404, PROJECT_NOT_FOUND, "Project is not open", {"project_id": project_id}
            )
        return self.current

    def switch(self, current: tuple[Path, ProjectFile] | None) -> None:
        """Make ``current`` the open project. The caller holds ``files``, not ``lock``."""
        with self.lock:
            self.current = current
            self.generation += 1

    def save(self, **changes: Any) -> ProjectFile:
        """Write ``project.json`` with ``changes`` and a new ``updated_at``; keep it open.
        The caller holds ``files``, not ``lock``.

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
        with self.lock:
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
        with session.files:
            if session.current is not None:
                raise already_open()
            if body.create_subfolder:
                try:
                    if path.is_dir() and any(path.iterdir()):
                        path = _subfolder(path, body.name)
                except OSError as exc:
                    raise not_writable(path, exc) from exc
            project = create_project(path, body.name)
            session.switch((path, project))
        return _manifest(path, project)

    @router.post("/projects/open", **documented(ProjectManifest))
    def open_(body: OpenProject) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        path = absolute(body.path, "path")
        with session.files:
            if session.current is not None:
                raise already_open()
            project = open_project(path)
            session.switch((path, project))
        return _manifest(path, project)

    @router.post("/projects/unpack", status_code=201, **documented(UnpackedProject, 201))
    def unpack(body: UnpackProject) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        archive = absolute(body.archive_path, "archive_path")
        parent = absolute(body.path, "path")
        if not archive.is_file():
            raise invalid(("body", "archive_path"), "Not a file")
        try:
            archive.open("rb").close()
        except OSError as exc:
            msg = f"Cannot read the file: {exc.strerror or exc}"
            raise invalid(("body", "archive_path"), msg) from None
        if not parent.is_dir():
            raise ApiError(
                422, PROJECT_PATH_NOT_FOUND, "No such folder", {"path": parent.as_posix()}
            )
        folder = parent
        try:
            folder = _subfolder(parent, archive.stem)
            unpack_project(archive, folder, SUBFOLDERS)
        except OSError as exc:
            raise not_writable(folder, exc) from exc
        return {"path": folder.as_posix()}

    @router.get("/projects/{project_id}", **documented(ProjectManifest))
    def get(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            return _manifest(*session.opened(project_id))

    @router.patch("/projects/{project_id}", **documented(ProjectManifest))
    def rename(  # pyright: ignore[reportUnusedFunction]
        project_id: str, body: RenameProject
    ) -> dict[str, Any]:
        with session.files:
            path, _ = session.opened(project_id)
            return _manifest(path, session.save(name=body.name))

    @router.post("/projects/{project_id}/close", status_code=204)
    def close(project_id: str) -> Response:  # pyright: ignore[reportUnusedFunction]
        with session.files:  # until the hooks end: no project opens while the last one stops
            session.opened(project_id)
            session.switch(None)  # from here on no route starts anything in the project
            for hook in session.on_close:
                hook()
            with session.lock:
                session.imports.clear()
        return Response(status_code=204)

    return router
