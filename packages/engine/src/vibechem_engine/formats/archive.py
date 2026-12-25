# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/archive.py
"""Reading a ``.vcz`` project archive: a zip of a project folder (DATA_MODEL.md §6.6, audit F11).

The archive may be hostile. Every entry is checked before the first file is written: its
name (it must be a plain relative path that means the same on Windows, macOS and Linux),
its kind (no links or other special files), and that no two entries share a file. Sizes are
counted again while unpacking, because the declared ones cannot be trusted. Files are only
created, never replaced, and a failure removes the whole new folder.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import stat
import struct
import unicodedata
import zipfile
import zlib
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from vibechem_engine.formats._files import (
    MAX_JSON_BYTES,
    FormatError,
    fail,
    parse_json,
    validate,
)
from vibechem_engine.formats.migrations import migrate
from vibechem_engine.formats.project import PROJECT_FILE_INVALID, ProjectFile

__all__ = ["ZIP_ERRORS", "readable", "refused_name", "unpack_project"]

_log = logging.getLogger(__name__)

_COMPRESSIONS = (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
_UNSUPPORTED_FLAGS = 0x1 | 0x20 | 0x40  # encrypted, patched data, strong encryption
ZIP_ERRORS = (
    zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError,
    ValueError, OverflowError, RuntimeError, struct.error,
)  # fmt: skip
"""What ``zipfile`` raises on a damaged file; not all of it is ``BadZipFile`` (audit F20)."""

MAX_ARCHIVE_ENTRIES = 100_000
MAX_ARCHIVE_BYTES = 16 * 1024**3
"""Largest total uncompressed size of an archive that is unpacked (§6.6)."""

_PROJECT = "project.json"
_CHUNK = 1024 * 1024
_MAX_NAME = 1024  # characters
_MAX_PART = 255  # UTF-16 units, the limit of NTFS
_BAD_CHARACTER = re.compile(r'[\x00-\x1f\x7f<>:"\\|?*]')
_RESERVED = re.compile(
    r"(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\..*)?", re.IGNORECASE
)


def readable(info: zipfile.ZipInfo) -> bool:
    """Whether an entry is plain (not encrypted, stored or deflated) and its place is possible."""
    return (
        not info.flag_bits & _UNSUPPORTED_FLAGS
        and info.compress_type in _COMPRESSIONS
        and info.header_offset >= 0  # else opening it is an OSError, as for an unreadable disk
    )


def _safe(name: str) -> bool:
    """Whether ``name`` is a relative path that every system reads as the same plain path."""
    return len(name) <= _MAX_NAME and all(
        part not in ("", ".", "..")
        and not part.endswith((".", " "))
        and not _BAD_CHARACTER.search(part)
        and not _RESERVED.fullmatch(part)
        and len(part.encode("utf-16-le")) <= 2 * _MAX_PART
        for part in name.removesuffix("/").split("/")
    )


def _key(name: str) -> str:
    """One key for all names that some file system takes for the same file."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


def _checked(
    infos: Iterable[zipfile.ZipInfo], subfolders: Iterable[str]
) -> dict[str, zipfile.ZipInfo]:
    """The entries by name; ``PROJECT_FILE_INVALID`` if one is unsafe or two clash."""
    entries: dict[str, zipfile.ZipInfo] = {}
    taken: set[str] = set()
    files: set[str] = set()
    folders = {_key(sub) for sub in subfolders}
    for info in infos:
        # zipfile cleans the name (it cuts at NUL, on Windows it turns \ into /), so the name as
        # stored is checked too. The clean one can also come from an extra field.
        for name in (info.orig_filename, info.filename):
            if not _safe(name):
                raise fail(PROJECT_FILE_INVALID, "entry", entry=name[:200])
        name = info.filename
        # the Unix mode, whatever system the entry claims to come from; 0: not recorded
        if stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR):
            raise fail(PROJECT_FILE_INVALID, "entry", entry=name[:200])
        if not readable(info):
            detail = f"{name[:200]}: damaged, encrypted or unsupported compression"
            raise fail(PROJECT_FILE_INVALID, "zip", detail=detail)
        key = _key(name.removesuffix("/"))
        if key in taken:
            raise fail(PROJECT_FILE_INVALID, "entry", entry=name[:200])
        taken.add(key)
        (folders if name.endswith("/") else files).add(key)
        while (key := key.rpartition("/")[0]) and key not in folders:
            folders.add(key)
        if len(files) + len(folders) > MAX_ARCHIVE_ENTRIES:  # deep names make many folders
            raise fail(PROJECT_FILE_INVALID, "too_large", limit=MAX_ARCHIVE_ENTRIES)
        entries[name] = info
    if clash := files & folders:
        raise fail(PROJECT_FILE_INVALID, "entry", entry=min(clash)[:200])
    if _PROJECT not in entries:
        raise fail(PROJECT_FILE_INVALID, "entry", entry=_PROJECT)
    return entries


def refused_name(names: Iterable[str], subfolders: Iterable[str]) -> str | None:
    """The first of ``names`` that :func:`unpack_project` would refuse, for the exporter.

    ``FormatError`` ``PROJECT_FILE_INVALID`` when it refuses them for another reason: there is no
    ``project.json``, or there are too many."""
    names = list(names)
    infos: list[zipfile.ZipInfo] = []
    for name in names:
        info = zipfile.ZipInfo(name)
        info.header_offset = 0
        infos.append(info)
    try:
        _checked(infos, subfolders)
    except FormatError as exc:
        entry = exc.params.get("entry")
        if entry is None or (entry == _PROJECT and _PROJECT not in names):
            raise  # no name is at fault
        return str(entry)
    return None


def _claimed_entries(archive: str | os.PathLike[str]) -> int:
    """The number of entries the end record gives; ``ZipFile`` reads them all to count them."""
    with Path(archive).open("rb") as file:
        try:
            end: Any = zipfile._EndRecData(file)  # type: ignore[attr-defined]
        except OSError:
            end = None  # a damaged record: ``ZipFile`` refuses it
    return 0 if end is None else int(end[zipfile._ECD_ENTRIES_TOTAL])  # type: ignore[attr-defined]


def _check_project(zf: zipfile.ZipFile, info: zipfile.ZipInfo) -> None:
    """Refuse a ``project.json`` that :func:`load_project` would refuse."""
    if info.file_size > MAX_JSON_BYTES:
        raise fail(PROJECT_FILE_INVALID, "too_large", limit=MAX_JSON_BYTES)
    with zf.open(info) as stream:
        doc = parse_json(stream.read(MAX_JSON_BYTES + 1), PROJECT_FILE_INVALID)
    validate(ProjectFile, migrate("project", doc, PROJECT_FILE_INVALID), PROJECT_FILE_INVALID)


def _extract(zf: zipfile.ZipFile, entries: Mapping[str, zipfile.ZipInfo], folder: Path) -> None:
    remaining = MAX_ARCHIVE_BYTES
    # project.json last: a folder left by a stopped engine is not a project
    for name in sorted(entries, key=lambda n: n == _PROJECT):
        target = folder / name
        try:
            if name.endswith("/"):
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            out = target.open("xb")  # never replaces a file
        except FileExistsError:
            raise fail(PROJECT_FILE_INVALID, "entry", entry=name[:200]) from None
        with out, zf.open(entries[name]) as stream:
            while chunk := stream.read(min(_CHUNK, remaining + 1)):
                remaining -= len(chunk)
                if remaining < 0:
                    raise fail(PROJECT_FILE_INVALID, "too_large", limit=MAX_ARCHIVE_BYTES)
                out.write(chunk)


def unpack_project(
    archive: str | os.PathLike[str], folder: Path, subfolders: Iterable[str]
) -> None:
    """Unpack ``archive`` into ``folder``, which the caller has just made and which is empty.

    ``subfolders`` are created if the archive has none (it stores no empty folders). On any
    failure ``folder`` is removed: ``FormatError`` ``PROJECT_FILE_INVALID`` for an archive that
    is refused, ``OSError`` if it cannot be read or a file cannot be written.
    """
    subfolders = tuple(subfolders)
    try:
        try:
            # an archive may give a smaller number than it has, so they are counted again below
            if _claimed_entries(archive) > MAX_ARCHIVE_ENTRIES:
                raise fail(PROJECT_FILE_INVALID, "too_large", limit=MAX_ARCHIVE_ENTRIES)
            with zipfile.ZipFile(archive) as zf:
                infos = zf.infolist()
                if len(infos) > MAX_ARCHIVE_ENTRIES:
                    raise fail(PROJECT_FILE_INVALID, "too_large", limit=MAX_ARCHIVE_ENTRIES)
                entries = _checked(infos, subfolders)
                if sum(info.file_size for info in infos) > MAX_ARCHIVE_BYTES:
                    raise fail(PROJECT_FILE_INVALID, "too_large", limit=MAX_ARCHIVE_BYTES)
                _check_project(zf, entries[_PROJECT])
                for sub in subfolders:
                    (folder / sub).mkdir(exist_ok=True)
                _extract(zf, entries, folder)
        except ZIP_ERRORS as exc:
            raise fail(PROJECT_FILE_INVALID, "zip", detail=str(exc)[:200]) from None
    except BaseException:
        try:
            shutil.rmtree(folder)
        except OSError:
            _log.exception("cannot remove the half unpacked folder")
        raise
