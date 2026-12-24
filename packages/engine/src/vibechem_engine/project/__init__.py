# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/project/__init__.py
"""Create and open project folders (DATA_MODEL.md §2.4, §6.2; ARCHITECTURE.md §2.3).

A project folder holds ``project.json`` and the sub-folders ``data/``, ``pipelines/``,
``cache/``, ``models/`` and ``reports/``. Opening a folder whose ``project.json`` has an
older ``format_version`` first copies it to ``project.json.bak-<YYYYMMDDTHHMMSSZ>``, then
writes the migrated file (§2.4). Errors are ``ApiError`` with the HTTP status
of DATA_MODEL.md §7; an invalid ``project.json`` is the ``FormatError``
``PROJECT_FILE_INVALID``.
"""

from __future__ import annotations

import shutil
from datetime import UTC, datetime
from pathlib import Path

from vibechem_engine.errors import ApiError
from vibechem_engine.formats import ProjectFile, load_project, save_project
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
    "create_project",
    "not_writable",
    "open_project",
]

PROJECT_PATH_NOT_EMPTY = "PROJECT_PATH_NOT_EMPTY"
PROJECT_PATH_NOT_WRITABLE = "PROJECT_PATH_NOT_WRITABLE"
PROJECT_ALREADY_OPEN = "PROJECT_ALREADY_OPEN"
PROJECT_NOT_FOUND = "PROJECT_NOT_FOUND"
PROJECT_PATH_NOT_FOUND = "PROJECT_PATH_NOT_FOUND"

SUBFOLDERS = ("data", "pipelines", "cache", "models", "reports")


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
    """Read ``path/project.json``, migrating an older format in place after a backup.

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
    return project
