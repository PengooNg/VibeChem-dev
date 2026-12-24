# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/cache/__init__.py
"""Content-addressed result cache (ARCHITECTURE.md §2.2 step 4, §2.3, §3.3, §3.6).

:func:`result_key` gives one task output its key (DATA_MODEL.md §1 "Result keys"):
``res_`` + SHA-256 of the canonical JSON of everything that decides the result, so a
parameter change alters that task's keys and, through ``input_keys``, every key
downstream.

:class:`ResultCache` stores one :class:`~vibechem_core.block.State` per key in the
project's cache folder (``vibechem_engine.project.cache_dir``; layout: DATA_MODEL.md §6.6), with a size cap (least
recently used entries go first) and a SHA-256 checksum per file: a damaged entry is
deleted and reported as a miss, so the task is recomputed. ``key in cache`` compares file
sizes only; a hit reads each file once and hashes the bytes it parses. ``used`` holds the keys
:meth:`ResultCache.put` and :meth:`ResultCache.get` served since the cache was opened
(``clear(unused_only=True)`` keeps them); :meth:`ResultCache.peek` reads without counting
as a use.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import shutil
import threading
import time
import uuid
from collections import OrderedDict
from collections.abc import Mapping, Sequence
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, cast

import numpy as np

from vibechem_core.block import (
    State,
    _finite_float,  # pyright: ignore[reportPrivateUsage]
    _reject_constant,  # pyright: ignore[reportPrivateUsage]
    _state_doc_problem,  # pyright: ignore[reportPrivateUsage]
    save_state,
)
from vibechem_engine.compiler import Task

__all__ = ["ENTRY_VERSION", "KEY_VERSION", "VERSIONS", "ResultCache", "check_key", "result_key"]

_log = logging.getLogger(__name__)
ENTRY_VERSION = 1
"""Version of ``entry.json``; an entry with another version is discarded."""

KEY_VERSION = 2
"""Bumped when the key recipe changes, so old entries are never read as new ones
(2: ``versions`` added, R105 d)."""


def _versions() -> dict[str, str | None]:
    # Missing core/engine metadata raises: null in every key would hide an upgrade (R121).
    found: dict[str, str | None] = {p: version(p) for p in ("vibechem-core", "vibechem-engine")}
    try:
        found["vibechem-native"] = version("vibechem-native")
    except PackageNotFoundError:  # optional (NumPy fallback)
        found["vibechem-native"] = None
    return found


VERSIONS = _versions()
"""Installed package versions, part of every key: an upgrade never serves the old build's results."""
_KEY = re.compile(r"res_[0-9a-f]{64}")
_FILE = re.compile(r"state\.json|arrays/(0|[1-9][0-9]*)\.npy")  # the save_state layout


def result_key(
    task: Task,
    output: str,
    *,
    block_id: str,
    block_version: str,
    params: Mapping[str, object],
    input_keys: Sequence[str],
    seed: int | None,
    extra: Mapping[str, object] | None = None,
) -> str:
    """Key of output ``output`` of ``task``.

    ``input_keys[i]`` is the result key of ``task.inputs[i]``; ``params`` as parsed by
    the block (defaults filled). Hashed: kind, block id and version, params, inputs
    (port, key, conversion rule; sorted by port, edge order kept within a port), seed,
    fold, part and output, the package :data:`VERSIONS`, and ``extra`` (JSON; what else decides the result, e.g. a search
    node's branch keys) when given. Not hashed: ``task_id``/``node_id`` (a renamed node
    keeps its results). ``ValueError`` for non-JSON params or extra, or a bad input key.

    The key only knows what it is given: a source node's params must identify its data
    content (not just a path), and a block whose results change must bump its version.
    """
    if len(input_keys) != len(task.inputs):
        raise ValueError(f"input_keys has {len(input_keys)} keys for {len(task.inputs)} inputs")
    for key in input_keys:
        check_key(key)
    pairs = sorted(zip(task.inputs, input_keys, strict=True), key=lambda pair: pair[0].port_id)
    inputs = [[i.port_id, k, i.rule] for i, k in pairs]
    doc: dict[str, object] = {
        "key_version": KEY_VERSION,
        "kind": task.kind,
        "block_id": block_id,
        "block_version": block_version,
        "params": params,
        "inputs": inputs,
        "seed": seed,
        "fold": task.fold,
        "part": task.part,
        "output": output,
        "versions": VERSIONS,
    }
    if extra is not None:  # absent, not null
        doc["extra"] = extra
    try:
        _check_str_keys(doc)
        text = json.dumps(doc, sort_keys=True, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"params of {block_id} are not JSON: {exc}") from None
    return "res_" + hashlib.sha256(text.encode()).hexdigest()


def _check_str_keys(value: object) -> None:
    """``TypeError`` for a dict key that is not a str (``json.dumps`` would turn 1 into "1")."""
    if isinstance(value, Mapping):
        for k, v in cast(Mapping[object, object], value).items():
            if not isinstance(k, str):
                raise TypeError(f"dict key {k!r} is not a str")
            _check_str_keys(v)
    elif isinstance(value, list | tuple):
        for v in cast(list[object] | tuple[object, ...], value):
            _check_str_keys(v)


def check_key(key: str) -> str:
    """``key`` if it is a result key, else ``ValueError`` (keys become folder names)."""
    if not isinstance(key, str) or not _KEY.fullmatch(key):  # pyright: ignore[reportUnnecessaryIsInstance]
        raise ValueError(f"{key!r} is not a result key (res_ + 64 lowercase hex)")
    return key


class _Entry:
    __slots__ = ("files", "size")

    def __init__(self, size: int, files: dict[str, str]) -> None:
        self.size, self.files = size, files


class ResultCache:
    """The result cache in folder ``root`` (``project.cache_dir``), capped at ``cap_bytes``.

    Opening scans ``root/entries/`` (rebuilding the in-memory index) and deletes leftovers
    in ``root/tmp/``. One engine process owns the folder; the methods are thread-safe
    (the run thread and the API threads share one instance).
    """

    def __init__(self, root: str | os.PathLike[str], cap_bytes: int) -> None:
        if type(cap_bytes) is not int or cap_bytes < 0:
            raise ValueError(f"cap_bytes must be an int >= 0, got {cap_bytes!r}")
        self.root, self.cap_bytes = Path(root), cap_bytes
        self._entries_dir, self._tmp = self.root / "entries", self.root / "tmp"
        self._entries_dir.mkdir(parents=True, exist_ok=True)
        shutil.rmtree(self._tmp, ignore_errors=True)  # stale half-written entries only
        self._tmp.mkdir(exist_ok=True)
        self._index: OrderedDict[str, _Entry] = OrderedDict()  # oldest use first
        self._lock = threading.RLock()
        self.used: set[str] = set()  # keys put or got since the cache was opened
        self.size_bytes = 0
        found: list[tuple[int, str, _Entry]] = []
        for folder in self._entries_dir.iterdir():
            entry = _read_entry(folder)
            if entry is None:
                _log.warning("cache: discarding invalid entry %s", folder.name)
                _remove(folder)
                continue
            found.append(((folder / "entry.json").stat().st_mtime_ns, "res_" + folder.name, entry))
        self._stamp = max((f[0] for f in found), default=0)
        for _, key, entry in sorted(found, key=lambda f: f[0]):
            self._index[key] = entry
            self.size_bytes += entry.size

    def __contains__(self, key: str) -> bool:
        """Whether ``key`` is stored with all its bytes (file sizes, nothing is read). A
        truncated entry is deleted, so its node is stale and runs again (R144 c); changed
        bytes of the same size are only found by ``get``."""
        with self._lock:
            entry = self._index.get(check_key(key))
            if entry is None:
                return False
            folder = self._folder(key)
            try:
                size = sum((folder / name).stat().st_size for name in entry.files)
            except FileNotFoundError as exc:
                self._discard(key, exc)
                return False
            if size != entry.size:
                self._discard(key, f"{size} bytes instead of {entry.size}")
                return False
            return True

    def __len__(self) -> int:
        return len(self._index)

    def get(self, key: str) -> State | None:
        """The state stored under ``key``, or ``None`` (missing, or damaged and deleted)."""
        with self._lock:
            state = self.peek(key)
            if state is not None:
                self._touch(key)
                self.used.add(key)
            return state

    def peek(self, key: str) -> State | None:
        """Like :meth:`get`, but not a use: neither recency nor ``used`` changes. An
        ``OSError`` other than a missing file raises and keeps the entry."""
        with self._lock:
            entry = self._index.get(check_key(key))
            if entry is None:
                return None
            try:
                return _load(self._folder(key), entry.files)
            except (FileNotFoundError, ValueError) as exc:  # another OSError (a lock) raises
                self._discard(key, exc)
                return None

    def info(self, key: str) -> tuple[int, float] | None:
        """``(size_bytes, creation time in epoch seconds)`` of ``key``, else ``None``."""
        with self._lock:
            if key not in self:
                return None
            # state.json is written once; entry.json's time is the last use
            return self._index[key].size, (self._folder(key) / "state.json").stat().st_mtime

    def put(self, key: str, state: State) -> int:
        """Store ``state`` under ``key``, then evict to the cap; returns the bytes freed.

        A key already stored is only marked as used (same key, same content). The new
        entry itself is never evicted, so one entry larger than the cap stays until the
        next ``put``.
        """
        with self._lock:
            if key in self:
                self._touch(key)
                self.used.add(key)
                return 0
            staging = self._tmp / uuid.uuid4().hex
            save_state(state, staging)
            files = {
                p.relative_to(staging).as_posix(): _sha256(p)
                for p in sorted(staging.rglob("*"))
                if p.is_file()
            }
            size = sum((staging / name).stat().st_size for name in files)
            doc = {"entry_version": ENTRY_VERSION, "key": key, "size_bytes": size, "files": files}
            (staging / "entry.json").write_text(json.dumps(doc, indent=1), encoding="utf-8")
            if self._folder(key).exists():  # left behind by a failed delete
                _remove(self._folder(key))
            staging.replace(self._folder(key))
            self._index[key] = _Entry(size, files)
            self.used.add(key)
            self.size_bytes += size
            self._touch(key)
            freed = 0
            while self.size_bytes > self.cap_bytes and len(self._index) > 1:
                oldest = next(iter(self._index))
                freed += self._index[oldest].size
                self._drop(oldest)
            return freed

    def clear(self, *, unused_only: bool = False) -> int:
        """Delete every entry; returns the bytes freed.

        ``unused_only`` keeps the keys in ``used``, and deletes nothing while ``used`` is
        empty (nothing has been put or got yet: never a surprise full wipe). An entry that
        cannot be deleted stays indexed; the first such ``OSError`` is raised after the rest.
        """
        with self._lock:
            if unused_only and not self.used:
                return 0
            keep = self.used if unused_only else set[str]()
            freed, failed = 0, None
            for key in [k for k in self._index if k not in keep]:
                try:
                    _remove(self._folder(key))
                except OSError as exc:
                    _log.warning("cache: cannot delete entry %s", key, exc_info=True)
                    failed = failed or exc
                    continue
                size = self._index.pop(key).size
                self.size_bytes -= size
                freed += size
            if failed is not None:
                raise failed
            return freed

    def _folder(self, key: str) -> Path:
        return self._entries_dir / key.removeprefix("res_")

    def _touch(self, key: str) -> None:
        # strictly increasing stamps (1 µs steps survive NTFS's 100 ns mtime resolution)
        self._stamp = max(time.time_ns(), self._stamp + 1_000)
        os.utime(self._folder(key) / "entry.json", ns=(self._stamp, self._stamp))
        self._index.move_to_end(key)

    def _drop(self, key: str) -> None:
        self.size_bytes -= self._index.pop(key).size
        _remove(self._folder(key))

    def _discard(self, key: str, why: object) -> None:
        """Drop a damaged entry; a folder that cannot be deleted is replaced by ``put``."""
        _log.warning("cache: discarding damaged entry %s (%s)", key, why)
        try:
            self._drop(key)
        except OSError:
            _log.warning("cache: cannot delete entry %s", key, exc_info=True)


def _read_entry(folder: Path) -> _Entry | None:
    """The entry in ``folder``, or ``None`` if its name or ``entry.json`` is invalid."""
    if not _KEY.fullmatch("res_" + folder.name) or not folder.is_dir():
        return None
    try:
        doc: object = json.loads((folder / "entry.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(doc, dict):
        return None
    meta = cast(dict[str, object], doc)
    size, files = meta.get("size_bytes"), meta.get("files")
    if (
        set(meta) != {"entry_version", "key", "size_bytes", "files"}
        or meta["entry_version"] != ENTRY_VERSION
        or meta["key"] != "res_" + folder.name
        or type(size) is not int
        or size < 0
        or not isinstance(files, dict)
        or "state.json" not in files
        or not all(
            isinstance(k, str) and _FILE.fullmatch(k) and isinstance(v, str)
            for k, v in cast(dict[object, object], files).items()
        )
    ):
        return None
    return _Entry(size, cast(dict[str, str], files))


def _load(folder: Path, files: Mapping[str, str]) -> State:
    """The state in ``folder`` (``save_state`` layout), each file read once: the bytes that
    are hashed are the bytes that are parsed. ``ValueError`` if they are damaged."""
    doc: object = None
    arrays: dict[str, np.ndarray[Any, Any]] = {}
    for name, digest in files.items():
        data = (folder / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"checksum mismatch in {name}")
        if name == "state.json":
            try:
                doc = json.loads(data, parse_constant=_reject_constant, parse_float=_finite_float)
            except RecursionError:
                raise ValueError("state.json is nested too deeply") from None
        else:
            arrays[name] = _npy(data)
    if problem := _state_doc_problem(doc):
        raise ValueError(f"state.json {problem}")
    state = cast(dict[str, Any], doc)
    try:
        named = {n: arrays[f"arrays/{i}.npy"] for i, n in enumerate(state["arrays"])}
        return State(state["values"], named)
    except KeyError as exc:
        raise ValueError(f"no file {exc} in the entry") from None
    except RecursionError:
        raise ValueError("state.json is nested too deeply") from None


def _npy(data: bytes) -> np.ndarray[Any, Any]:
    """The array of a ``.npy`` file as a view of its bytes (``State`` copies it anyway)."""
    file = io.BytesIO(data)
    version = np.lib.format.read_magic(file)
    if version == (1, 0):
        shape, fortran, dtype = np.lib.format.read_array_header_1_0(file)
    elif version == (2, 0):
        shape, fortran, dtype = np.lib.format.read_array_header_2_0(file)
    else:  # 3.0 (non-Latin-1 field names) has no public header reader
        return np.lib.format.read_array(io.BytesIO(data), allow_pickle=False)
    if dtype.hasobject:
        raise ValueError("object arrays are not allowed")
    try:
        return np.ndarray(shape, dtype, data, file.tell(), order="F" if fortran else "C")
    except TypeError as exc:  # fewer bytes than the header says
        raise ValueError(str(exc)) from None


def _sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _remove(path: Path) -> None:
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)
