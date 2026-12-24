# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/project/__init__.py
"""Create and open project folders (DATA_MODEL.md §2.4, §6.2; ARCHITECTURE.md §2.3).

A project folder holds ``project.json`` and the sub-folders ``data/``, ``pipelines/``,
``models/`` and ``reports/``; its result cache is not in it but in :func:`cache_dir`.
Opening a folder whose ``project.json`` has an
older ``format_version`` first copies it to ``project.json.bak-<YYYYMMDDTHHMMSSZ>``, then
writes the migrated file (§2.4); older pipelines are upgraded the same way (§6.5). Errors are ``ApiError`` with the HTTP status
of DATA_MODEL.md §7; an invalid ``project.json`` is the ``FormatError``
``PROJECT_FILE_INVALID``.
"""

from __future__ import annotations

import logging
import os
import shutil
import sys
from datetime import UTC, datetime
from pathlib import Path

from vibechem_engine.errors import ApiError
from vibechem_engine.formats import (
    FormatError,
    ProjectFile,
    load_pipeline,
    load_project,
    save_pipeline,
    save_project,
)
from vibechem_engine.formats._files import read_json
from vibechem_engine.formats.migrations import CURRENT_VERSIONS
from vibechem_engine.formats.project import PROJECT_FILE_INVALID
from vibechem_engine.ids import new_id

__all__ = [
    "PROJECT_ALREADY_OPEN",
    "PROJECT_NOT_FOUND",
    "PROJECT_PATH_NOT_EMPTY",
    "PROJECT_PATH_NOT_FOUND",
    "PROJECT_PATH_NOT_WRITABLE",
    "SUBFOLDERS",
    "cache_dir",
    "create_project",
    "not_writable",
    "open_project",
]

PROJECT_PATH_NOT_EMPTY = "PROJECT_PATH_NOT_EMPTY"
PROJECT_PATH_NOT_WRITABLE = "PROJECT_PATH_NOT_WRITABLE"
PROJECT_ALREADY_OPEN = "PROJECT_ALREADY_OPEN"
PROJECT_NOT_FOUND = "PROJECT_NOT_FOUND"
PROJECT_PATH_NOT_FOUND = "PROJECT_PATH_NOT_FOUND"

SUBFOLDERS = ("data", "pipelines", "models", "reports")

_log = logging.getLogger(__name__)


def cache_dir(project_id: str) -> Path:
    """The result cache folder of a project, outside the project folder (ADR-006): in
    ``VIBECHEM_CACHE_DIR`` when it is set, else in the user's cache folder of the system."""
    if root := os.environ.get("VIBECHEM_CACHE_DIR"):
        return Path(root) / project_id
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA")
        base = Path(local) if local else Path.home() / "AppData" / "Local"
        return base / "VibeChem" / "cache" / project_id
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Caches" / "VibeChem" / project_id
    xdg = Path(os.environ.get("XDG_CACHE_HOME", ""))  # a relative path is ignored (XDG rules)
    return (xdg if xdg.is_absolute() else Path.home() / ".cache") / "vibechem" / project_id


def _now() -> datetime:
    return datetime.now(UTC).replace(microsecond=0)


def create_project(path: Path, name: str) -> ProjectFile:
    """Create the project folder at ``path`` and its ``project.json``.

    ``422 PROJECT_PATH_NOT_FOUND`` if the folder it goes in is missing: the path may be
    mistyped, so only the project folder itself is made. ``409 PROJECT_PATH_NOT_EMPTY``
    if ``path`` exists and is not an empty folder; ``422 PROJECT_PATH_NOT_WRITABLE`` if the
    folder cannot be read or written (a failed create may leave empty sub-folders behind).
    """
    stamp = _now().strftime("%Y-%m-%dT%H:%M:%SZ")
    project = ProjectFile(
        format_version=1,
        project_id=new_id("prj"),
        name=name,
        created_at=stamp,
        updated_at=stamp,
        datasets=(),
        pipelines=(),
    )
    if not path.parent.is_dir():
        raise ApiError(
            422, PROJECT_PATH_NOT_FOUND, "No such folder", {"path": path.parent.as_posix()}
        )
    try:
        if path.exists() and (not path.is_dir() or any(path.iterdir())):
            raise ApiError(
                409, PROJECT_PATH_NOT_EMPTY, "Folder is not empty", {"path": path.as_posix()}
            )
        for sub in SUBFOLDERS:
            (path / sub).mkdir(parents=True, exist_ok=True)
        save_project(project, path / "project.json")
    except OSError as exc:
        raise not_writable(path, exc) from exc
    return project


def not_writable(path: Path, exc: OSError) -> ApiError:
    """``422 PROJECT_PATH_NOT_WRITABLE`` for ``path`` with the OS message."""
    return ApiError(
        422,
        PROJECT_PATH_NOT_WRITABLE,
        "Folder is not writable",
        {"path": path.as_posix(), "detail": str(exc)[:200]},
    )


def open_project(path: Path) -> ProjectFile:
    """Read ``path/project.json``, migrating an older format in place after a backup, and
    upgrade the project's older pipelines (:func:`_upgrade_pipelines`).

    ``422 PROJECT_PATH_NOT_FOUND`` if the folder has no ``project.json``; the
    ``FormatError`` ``PROJECT_FILE_INVALID`` if the file is invalid; ``422
    PROJECT_PATH_NOT_WRITABLE`` if the backup or the migrated file cannot be written.
    """
    file = path / "project.json"
    if not file.is_file():
        raise ApiError(
            422, PROJECT_PATH_NOT_FOUND, "No project in this folder", {"path": path.as_posix()}
        )
    found = read_json(file, PROJECT_FILE_INVALID).get("format_version")
    project = load_project(file)  # migrates in memory, or raises before anything is written
    if type(found) is int and found < CURRENT_VERSIONS["project"]:
        backup = file.with_name(f"project.json.bak-{_now().strftime('%Y%m%dT%H%M%SZ')}")
        try:  # the original stays intact: save_project replaces it atomically
            shutil.copy2(file, backup)
            save_project(project, file)
        except OSError as exc:
            raise not_writable(path, exc) from exc
    _upgrade_pipelines(path, project)
    return project


def _upgrade_pipelines(path: Path, project: ProjectFile) -> None:
    """Rewrite each pipeline that :func:`load_pipeline` upgrades, after a backup beside it.

    ``revision`` goes up, so a client that still shows the old document notices. A pipeline
    that cannot be read or written never keeps the project from opening: it stays as it is,
    and the routes that use it report what is wrong.
    """
    for pipeline_id in project.pipelines:
        file = path / "pipelines" / f"{pipeline_id}.vcp.json"
        try:
            stored = load_pipeline(file, upgrade=False)
            new = load_pipeline(file)
            if new == stored:
                continue
            now = _now()
            shutil.copy2(file, file.with_name(f"{file.name}.bak-{now.strftime('%Y%m%dT%H%M%SZ')}"))
            changes = {"revision": stored.revision + 1,
                       "updated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ")}  # fmt: skip
            save_pipeline(new.model_copy(update=changes), file)
        except (OSError, FormatError):
            _log.warning("pipeline %s is not upgraded", pipeline_id, exc_info=True)
