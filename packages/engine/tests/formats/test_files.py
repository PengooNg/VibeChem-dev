# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/formats/test_files.py
"""The one way files are written: a new temporary file that replaces the target (§6.1, R145 a)."""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path

import pytest

from vibechem_engine import figures
from vibechem_engine.formats import _files

WRITERS: list[Callable[[Path, bytes], None]] = [_files.write_atomic, figures.write_atomic]


@pytest.mark.parametrize("write", WRITERS, ids=["formats", "figures"])
def test_write_replaces_the_file_and_reaches_the_disk(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, write: Callable[[Path, bytes], None]
) -> None:
    target, other = tmp_path / "a.json", tmp_path / "a.json.tmp"
    target.write_bytes(b"old")
    other.write_bytes(b"mine")  # a second writer's, or the user's: no fixed temporary name
    synced: list[int] = []
    fsync = os.fsync

    def noted(fd: int) -> None:
        synced.append(fd)
        fsync(fd)

    monkeypatch.setattr(os, "fsync", noted)
    write(target, b"new")
    assert (target.read_bytes(), other.read_bytes(), len(synced)) == (b"new", b"mine", 1)
    assert sorted(tmp_path.iterdir()) == [target, other]


@pytest.mark.parametrize("write", WRITERS, ids=["formats", "figures"])
def test_a_failed_write_keeps_the_old_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, write: Callable[[Path, bytes], None]
) -> None:
    target = tmp_path / "a.json"
    target.write_bytes(b"old")

    def full(_fd: int) -> None:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(os, "fsync", full)
    with pytest.raises(OSError, match="No space left"):
        write(target, b"new")
    assert [f.read_bytes() for f in tmp_path.iterdir()] == [b"old"]


@pytest.mark.skipif(os.name == "nt", reason="Windows has no such file mode")
@pytest.mark.parametrize("write", WRITERS, ids=["formats", "figures"])
def test_the_file_gets_the_mode_of_any_new_file(
    tmp_path: Path, write: Callable[[Path, bytes], None]
) -> None:
    (tmp_path / "plain").write_bytes(b"")
    write(tmp_path / "a.json", b"new")  # not 0600, which others could not read
    assert (tmp_path / "a.json").stat().st_mode == (tmp_path / "plain").stat().st_mode


def test_only_an_export_makes_a_missing_folder(tmp_path: Path) -> None:
    figures.write_atomic(tmp_path / "x" / "a.svg", b"1")
    with pytest.raises(FileNotFoundError):
        _files.write_atomic(tmp_path / "gone" / "project.json", b"1")
    assert not (tmp_path / "gone").exists()
