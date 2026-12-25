# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/formats/test_archive.py
"""Unpacking a ``.vcz`` project archive, also a hostile one (DATA_MODEL.md §6.6, audit F11)."""

from __future__ import annotations

import json
import shutil
import stat
import struct
import zipfile
import zlib
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_engine.formats.archive as archive_module
from vibechem_engine.formats import FormatError
from vibechem_engine.formats.archive import refused_name, unpack_project

PROJECT: dict[str, Any] = {
    "format_version": 1,
    "project_id": "prj_01JD8P",
    "name": "Honey NIR",
    "created_at": "2026-11-17T05:40:12Z",
    "updated_at": "2026-11-17T05:40:12Z",
    "datasets": [],
    "pipelines": [],
}
SUBFOLDERS = ("data", "pipelines")


def archive(tmp_path: Path, entries: dict[str, bytes], project: object = PROJECT) -> Path:
    path = tmp_path / "in.vcz"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
        if project is not None:
            zf.writestr("project.json", json.dumps(project))
    return path


def unpack(path: Path) -> Path:
    """Unpack ``path`` into a new folder, as the route does."""
    folder = path.parent / "out" / "project"
    folder.mkdir(parents=True)
    unpack_project(path, folder, SUBFOLDERS)
    return folder


def refused(path: Path) -> dict[str, Any]:
    """The params of the refusal; checks that nothing at all was left behind."""
    before = set(path.parent.rglob("*"))
    with pytest.raises(FormatError) as info:
        unpack(path)
    assert info.value.code == "PROJECT_FILE_INVALID"
    assert set(path.parent.rglob("*")) - before == {path.parent / "out"}
    return dict(info.value.params)


def test_unpacks_every_file_and_the_missing_sub_folders(tmp_path: Path) -> None:
    files = {"data/ds_1/X.npy": b"\x00\x01" * 700_000, "pipelines/ppl_1.vcp.json": b"{}",
             "notes/日本語 é.txt": b"", "empty/": b""}  # fmt: skip
    folder = unpack(archive(tmp_path, files))
    for name, data in files.items():
        if not name.endswith("/"):
            assert (folder / name).read_bytes() == data
    assert (folder / "empty").is_dir()
    assert all((folder / sub).is_dir() for sub in SUBFOLDERS)
    assert json.loads((folder / "project.json").read_bytes()) == PROJECT


@pytest.mark.parametrize(
    "name",
    [
        "../evil.txt", "data/../../evil.txt", "data/..", "..", "/evil.txt", "//host/share/x",
        "C:/evil.txt", "C:evil.txt", "data/x.txt:stream", "./x", "data//x", "data/./x",
        "data/CON", "nul", "data/NUL.txt", "com1", "LPT9.csv", "COM¹.txt", "conout$",
        "aux .txt", "NUL/x", "data/x.", "data/x ", ".../x", "a\tb", "a\x7fb", "what?", "a|b",
        "a*", 'a"b', "<a>", "y" * 256, "y/" * 600 + "y",
    ],
)  # fmt: skip
def test_refuses_unsafe_names(tmp_path: Path, name: str) -> None:
    assert refused(archive(tmp_path, {name: b"hostile"}))["reason"] == "entry"


@pytest.mark.parametrize(
    "name", [b"..\\evil.txt", b"data\\x.txt", b"x.txt\x00.png", b"\\\\h\\s\\x"]
)
def test_refuses_names_that_zipfile_rewrites(tmp_path: Path, name: bytes) -> None:
    """On Windows ``zipfile`` turns ``\\`` into ``/``, and it cuts a name at NUL everywhere."""
    stand_in = b"X" * len(name)
    path = archive(tmp_path, {stand_in.decode(): b"hostile"})
    path.write_bytes(path.read_bytes().replace(stand_in, name))
    assert refused(path)["reason"] == "entry"


def test_checks_the_unicode_name_an_entry_carries_too(tmp_path: Path) -> None:
    """Extra field 0x7075 replaces the name of the entry."""
    path = tmp_path / "in.vcz"
    info = zipfile.ZipInfo("harmless.txt")
    body = struct.pack("<BL", 1, zlib.crc32(b"harmless.txt")) + b"../evil.txt"
    info.extra = struct.pack("<HH", 0x7075, len(body)) + body
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("project.json", json.dumps(PROJECT))
        zf.writestr(info, b"hostile")
    assert refused(path) == {"reason": "entry", "entry": "../evil.txt"}


@pytest.mark.parametrize("kind", [stat.S_IFLNK, stat.S_IFIFO, stat.S_IFCHR, stat.S_IFSOCK])
@pytest.mark.parametrize("system", [0, 3])
def test_refuses_links_and_special_files(tmp_path: Path, kind: int, system: int) -> None:
    path = tmp_path / "in.vcz"
    info = zipfile.ZipInfo("data/link")
    info.create_system = system
    info.external_attr = (kind | 0o777) << 16
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("project.json", json.dumps(PROJECT))
        zf.writestr(info, b"../../evil")
    assert refused(path) == {"reason": "entry", "entry": "data/link"}


@pytest.mark.filterwarnings("ignore:Duplicate name")
@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("data/x", "data/x"),
        ("data/x", "DATA/X"),
        ("Project.json", "data/x"),  # beside the real project.json
        ("é", "e\u0301"),  # one name in two Unicode forms: the same file on macOS
        ("data/x", "data/x/y"),  # a file where a folder is needed
        ("data/x/y", "data/X"),
        ("data", "z"),  # a file in the place of a sub-folder
    ],
)
def test_refuses_names_that_clash(tmp_path: Path, first: str, second: str) -> None:
    path = tmp_path / "in.vcz"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("project.json", json.dumps(PROJECT))
        zf.writestr(first, b"1")
        zf.writestr(second, b"2")
    assert refused(path)["reason"] == "entry"


@pytest.mark.parametrize("flag", [0x1, 0x20, 0x40])
def test_refuses_encrypted_entries(tmp_path: Path, flag: int) -> None:
    path = archive(tmp_path, {"data/x": b"secret"})
    raw = bytearray(path.read_bytes())
    for signature, offset in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):
        raw[raw.index(signature) + offset] |= flag
    path.write_bytes(bytes(raw))
    assert refused(path)["reason"] == "zip"


def test_refuses_another_compression(tmp_path: Path) -> None:
    path = tmp_path / "in.vcz"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_BZIP2) as zf:
        zf.writestr("project.json", json.dumps(PROJECT))
    assert refused(path)["reason"] == "zip"


def test_refuses_too_many_entries(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(archive_module, "MAX_ARCHIVE_ENTRIES", 3)
    path = archive(tmp_path, {f"data/{i}": b"" for i in range(3)})
    assert refused(path) == {"reason": "too_large", "limit": 3}


def test_counts_the_folders_that_names_imply(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(archive_module, "MAX_ARCHIVE_ENTRIES", 50)
    path = archive(tmp_path, {"a/" * 60 + "x": b""})
    assert refused(path) == {"reason": "too_large", "limit": 50}


def test_refuses_a_large_declared_size(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(archive_module, "MAX_ARCHIVE_BYTES", 10_000)
    path = archive(tmp_path, {"data/a": b"0" * 6_000, "data/b": b"0" * 6_000})
    assert refused(path) == {"reason": "too_large", "limit": 10_000}


def test_counts_the_real_bytes_while_unpacking(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The declared sizes pass the check, the streams give more: the count must stop them."""
    monkeypatch.setattr(archive_module, "MAX_ARCHIVE_BYTES", 10_000)
    path = archive(tmp_path, {"data/a": b"0" * 6_000, "data/b": b"0" * 6_000})
    infolist, opened = zipfile.ZipFile.infolist, zipfile.ZipFile.open

    def understated(self: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
        found = infolist(self)
        for info in found:
            if info.filename.startswith("data/"):
                info.file_size = 1
        return found

    def open_real(self: zipfile.ZipFile, info: zipfile.ZipInfo) -> Any:
        if info.filename.startswith("data/"):
            info.file_size = 6_000
        return opened(self, info)

    monkeypatch.setattr(zipfile.ZipFile, "infolist", understated)
    monkeypatch.setattr(zipfile.ZipFile, "open", open_real)
    assert refused(path) == {"reason": "too_large", "limit": 10_000}


def test_refuses_an_archive_without_a_project(tmp_path: Path) -> None:
    path = archive(tmp_path, {"honey/project.json": b"{}"}, project=None)
    assert refused(path) == {"reason": "entry", "entry": "project.json"}


@pytest.mark.parametrize(
    ("project", "reason"),
    [([], "json"), ({**PROJECT, "name": ""}, "schema"), ({**PROJECT, "format_version": 99}, "version")],
)  # fmt: skip
def test_refuses_an_invalid_project_json(tmp_path: Path, project: object, reason: str) -> None:
    assert refused(archive(tmp_path, {}, project))["reason"] == reason


def test_refuses_a_large_project_json(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(archive_module, "MAX_JSON_BYTES", 100)
    assert refused(archive(tmp_path, {})) == {"reason": "too_large", "limit": 100}


def test_refuses_a_file_that_is_no_zip(tmp_path: Path) -> None:
    path = tmp_path / "in.vcz"
    path.write_bytes(b"not a zip")
    assert refused(path)["reason"] == "zip"


def test_a_damaged_file_leaves_nothing_behind(tmp_path: Path) -> None:
    """The checksum fails after earlier files are already on the disk."""
    path = archive(tmp_path, {"data/a": b"fine", "data/b": bytes(range(256)) * 20})
    raw = bytearray(path.read_bytes())
    raw[raw.index(b"data/b") + 20] ^= 0xFF
    path.write_bytes(bytes(raw))
    assert refused(path)["reason"] == "zip"


def test_a_full_disk_leaves_nothing_behind(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = archive(tmp_path, {"data/a": b"fine", "data/b": b"too much"})
    real = Path.open

    def full(self: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        if self.name == "b" and "x" in mode:
            raise OSError(28, "No space left on device")
        return real(self, mode, *args, **kwargs)

    monkeypatch.setattr(Path, "open", full)
    with pytest.raises(OSError, match="No space left"):
        unpack(path)
    assert not (tmp_path / "out" / "project").exists()


def test_never_replaces_a_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Whatever gives two entries one file (e.g. a Windows short name), the first one stays."""
    path = archive(tmp_path, {"data/a": b"new"})
    folder = tmp_path / "out"
    (folder / "data").mkdir(parents=True)
    (folder / "data" / "a").write_bytes(b"old")

    def keep(_folder: Path) -> None:
        """Leave the folder, to look at it."""

    monkeypatch.setattr(shutil, "rmtree", keep)
    with pytest.raises(FormatError) as info:
        unpack_project(path, folder, SUBFOLDERS)
    assert info.value.params["entry"] == "data/a"
    assert (folder / "data" / "a").read_bytes() == b"old"


def test_project_json_is_written_last(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "in.vcz"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("project.json", json.dumps(PROJECT))  # first in the archive
        zf.writestr("data/a", b"1")
    made: list[str] = []
    real = Path.open

    def seen(self: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        if "x" in mode:
            made.append(self.name)
        return real(self, mode, *args, **kwargs)

    monkeypatch.setattr(Path, "open", seen)
    unpack(path)
    assert made == ["a", "project.json"]


def test_damaged_archives_end_in_a_coded_error(tmp_path: Path) -> None:
    good = archive(tmp_path, {"data/a": b"abc" * 50, "pipelines/p.json": b"{}"}).read_bytes()
    rng = np.random.default_rng(20261224)
    bad = tmp_path / "bad.vcz"
    for i in range(300):
        raw = bytearray(good)
        for at in rng.integers(0, len(raw), int(rng.integers(1, 6))):
            raw[at] = int(rng.integers(256))
        bad.write_bytes(bytes(raw))
        folder = tmp_path / f"out{i}"
        folder.mkdir()
        try:
            unpack_project(bad, folder, SUBFOLDERS)
        except FormatError as exc:
            assert exc.code == "PROJECT_FILE_INVALID"  # noqa: PT017
            assert not folder.exists()


@pytest.mark.parametrize("zip64", [False, True])
def test_refuses_the_number_of_entries_before_it_reads_them(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *, zip64: bool
) -> None:
    # reading 400,000 entries took 200 MB and 2 s before the limit was looked at (audit 2, R10)
    path = archive(tmp_path, {})
    n = 100_001
    head = path.read_bytes()
    end = head.rindex(b"PK\5\6")
    size, offset = struct.unpack("<LL", head[end + 12 : end + 20])
    tail = struct.pack("<4s4H2LH", b"PK\5\6", 0, 0, 0xFFFF, 0xFFFF, size, offset, 0)
    if zip64:
        tail = (
            struct.pack("<4sQ2H2L4Q", b"PK\6\6", 44, 45, 45, 0, 0, n, n, size, offset)
            + struct.pack("<4sLQL", b"PK\6\7", 0, end, 1)
            + tail
        )
    else:
        n = 0xFFFF
        monkeypatch.setattr(archive_module, "MAX_ARCHIVE_ENTRIES", n - 1)
    path.write_bytes(head[:end] + tail)
    opened: list[object] = []
    monkeypatch.setattr(zipfile, "ZipFile", opened.append)
    assert refused(path) == {"reason": "too_large", "limit": n - 1}
    assert not opened


def test_refused_name_gives_only_a_name_that_is_at_fault() -> None:
    good = ["project.json", "data/a.npy"]
    assert refused_name(good, SUBFOLDERS) is None
    assert refused_name([*good, "data/a?.npy"], SUBFOLDERS) == "data/a?.npy"
    assert refused_name([*good, "data/A.npy"], SUBFOLDERS) == "data/A.npy"


def test_refused_name_does_not_blame_a_project_json_that_is_not_there() -> None:
    with pytest.raises(FormatError) as info:
        refused_name(["data/a.npy"], SUBFOLDERS)
    assert info.value.code == "PROJECT_FILE_INVALID"
    assert dict(info.value.params) == {"reason": "entry", "entry": "project.json"}


def test_refused_name_of_too_many_files_is_a_coded_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(archive_module, "MAX_ARCHIVE_ENTRIES", 2)
    with pytest.raises(FormatError) as info:  # was KeyError: 'entry'
        refused_name(["project.json", "data/a.npy"], SUBFOLDERS)
    assert dict(info.value.params) == {"reason": "too_large", "limit": 2}
