# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/model.py
"""Model package ``models/<name>.vcm``, format version 1 (DATA_MODEL.md §6.4).

A zip holding ``manifest.json`` and one fitted state per fitted node, ``states/<i>/``
in the state layout of ``vibechem_core.block.save_state`` (``state.json`` +
``arrays/<j>.npy``). The manifest stamps each state with its node, block and block
version (RISKS.md R35). No pickle (ADR-007): arrays load with ``allow_pickle=False``.

Reading trusts nothing in the zip: only the entry names of §6.4 are accepted (so no
entry can point outside the temporary folder the states are unpacked into), encrypted
or unusually compressed entries are refused, every entry is streamed with an explicit
decompressed-byte budget (never trusting a zip entry's declared ``file_size``), and
the entry count, ``manifest.json``, every ``state.json`` (R52), and every ``.npy``
header (versions 1.0, 2.0 and 3.0: its shape must fit the bytes it holds) are capped.
"""

from __future__ import annotations

import ast
import io
import math
import os
import re
import struct
import tempfile
import tokenize
import zipfile
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Any, Literal, cast

import numpy as np
from pydantic import Field, model_validator

from vibechem_core.block import State, load_state, save_state
from vibechem_core.data import AxisUnit
from vibechem_engine.formats._files import (
    MAX_JSON_BYTES,
    SEMVER_PATTERN,
    FormatError,
    StrictModel,
    Timestamp,
    dump,
    fail,
    parse_json,
    repeated,
    validate,
)
from vibechem_engine.formats.archive import ZIP_ERRORS, readable
from vibechem_engine.formats.migrations import migrate
from vibechem_engine.formats.pipeline import NodeId, PipelineFile

__all__ = [
    "MODEL_PACKAGE_INVALID",
    "Applicability",
    "AxisSpec",
    "ModelManifest",
    "ModelPackage",
    "StateEntry",
    "read_model",
    "write_model",
]

MODEL_PACKAGE_INVALID = "MODEL_PACKAGE_INVALID"

MAX_MODEL_BYTES = 2 * 1024**3
"""Largest total uncompressed size of a model package read (§6.4)."""

MAX_MODEL_ENTRIES = 10_000
_ARRAY_ERRORS = (
    ValueError, TypeError, SyntaxError, tokenize.TokenError,
    OverflowError, RecursionError, MemoryError,
)  # fmt: skip
"""What NumPy raises on a damaged ``.npy`` file (audit F20)."""
_INDEX = r"(?:0|[1-9][0-9]{0,8})"  # ASCII, no leading zero: one spelling per index
_ENTRY = re.compile(
    rf"manifest\.json|states/(?:{_INDEX}/(?:state\.json|arrays/(?:{_INDEX}\.npy)?)?)?"
)


class StateEntry(StrictModel):
    node_id: NodeId
    block_id: str
    block_version: Annotated[str, Field(pattern=SEMVER_PATTERN)]


class AxisSpec(StrictModel):
    unit: AxisUnit
    values: Annotated[tuple[float, ...], Field(min_length=1, max_length=10_000_000)]

    @model_validator(mode="after")
    def _monotonic(self) -> AxisSpec:
        steps = np.diff(np.asarray(self.values))
        if not ((steps > 0).all() or (steps < 0).all()):
            raise ValueError("axis values must be strictly monotonic")
        return self


class Applicability(StrictModel):
    """Applicability domain of the exported model (DATA_MODEL.md §6.4, T6.13a)."""

    model_node: NodeId
    input_node: NodeId
    n_train: Annotated[int, Field(ge=3)]
    n_components: Annotated[int, Field(ge=1)]
    confidence: Annotated[float, Field(gt=0.5, lt=1)]
    axis: AxisSpec
    # bug #228: the training data's signal unit; None in packages written before 0.2.0
    signal_unit: Annotated[str, Field(min_length=1)] | None = None
    y_columns: Annotated[tuple[str, ...], Field(min_length=1)]
    y_min: tuple[float, ...]
    y_max: tuple[float, ...]
    t2_limit: Annotated[float, Field(gt=0)]
    q_limit: Annotated[float, Field(gt=0)] | None
    q_limit_approximated: bool

    @model_validator(mode="after")
    def _consistent(self) -> Applicability:
        k = len(self.y_columns)
        if len(self.y_min) != k or len(self.y_max) != k:
            raise ValueError("y_min and y_max need one value per y column")
        if any(lo > hi for lo, hi in zip(self.y_min, self.y_max, strict=True)):
            raise ValueError("y_min is above y_max")
        return self


class ModelManifest(StrictModel):
    format_version: Literal[1]
    name: Annotated[str, Field(min_length=1)]
    vibechem_version: Annotated[str, Field(min_length=1)]
    trained_at: Timestamp
    pipeline: PipelineFile
    states: tuple[StateEntry, ...]
    seed: Annotated[int, Field(ge=0)] | None = None
    applicability: Applicability | None = None

    @model_validator(mode="after")
    def _states_match_nodes(self) -> ModelManifest:
        if twice := repeated([s.node_id for s in self.states]):
            raise ValueError(f"repeated state node_id {twice}")
        nodes = {n.node_id: (n.block_id, n.block_version) for n in self.pipeline.nodes}
        for s in self.states:
            if nodes.get(s.node_id) != (s.block_id, s.block_version):
                raise ValueError(f"state {s.node_id} does not match a pipeline node")
        return self


@dataclass(frozen=True)
class ModelPackage:
    """A manifest and its states; ``states[i]`` belongs to ``manifest.states[i]``."""

    manifest: ModelManifest
    states: Sequence[State]

    def __post_init__(self) -> None:
        if len(self.states) != len(self.manifest.states):
            raise ValueError(
                f"{len(self.states)} states for {len(self.manifest.states)} manifest entries"
            )


def write_model(package: ModelPackage, path: str | os.PathLike[str]) -> None:
    """Write ``package`` as a ``.vcm`` zip to ``path`` (replaced atomically)."""
    target = Path(path)
    tmp = target.with_name(target.name + ".tmp")
    try:
        with (
            tempfile.TemporaryDirectory() as folder,
            zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zf,
        ):
            zf.writestr("manifest.json", dump(package.manifest))
            for i, state in enumerate(package.states):
                root = Path(folder) / str(i)
                save_state(state, root)
                zf.write(root / "state.json", f"states/{i}/state.json")
                for j in range(len(state.arrays)):
                    zf.write(root / "arrays" / f"{j}.npy", f"states/{i}/arrays/{j}.npy")
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    tmp.replace(target)


def read_model(path: str | os.PathLike[str]) -> ModelPackage:
    """Read a ``.vcm`` package; ``FormatError`` ``MODEL_PACKAGE_INVALID`` if it is invalid."""
    try:
        with zipfile.ZipFile(path) as zf:
            return _read(zf)
    except ZIP_ERRORS as exc:
        raise fail(MODEL_PACKAGE_INVALID, "zip", detail=str(exc)[:200]) from None


_READ_CHUNK = 64 * 1024


def _read_bounded(
    zf: zipfile.ZipFile, info: zipfile.ZipInfo, *, max_bytes: int, budget: int
) -> bytes:
    """Stream one zip entry up to ``min(max_bytes, budget)`` actual decompressed bytes."""
    limit = min(max_bytes, budget)
    chunks: list[bytes] = []
    total = 0
    with zf.open(info, "r") as stream:
        while True:
            chunk = stream.read(min(_READ_CHUNK, limit - total + 1))
            if not chunk:
                break
            total += len(chunk)
            if total > limit:
                cap = max_bytes if max_bytes <= budget else MAX_MODEL_BYTES
                raise fail(MODEL_PACKAGE_INVALID, "too_large", limit=cap)
            chunks.append(chunk)
    return b"".join(chunks)


def _read(zf: zipfile.ZipFile) -> ModelPackage:
    infos = zf.infolist()
    if len(infos) > MAX_MODEL_ENTRIES:
        raise fail(MODEL_PACKAGE_INVALID, "too_large", limit=MAX_MODEL_ENTRIES)
    names = [info.filename for info in infos]
    twice = set(repeated(names))
    by_name: dict[str, zipfile.ZipInfo] = {}
    for info in infos:
        if not _ENTRY.fullmatch(info.filename) or info.filename in twice:
            raise fail(MODEL_PACKAGE_INVALID, "entry", entry=info.filename[:200])
        if not readable(info):
            detail = f"{info.filename[:200]}: damaged, encrypted or unsupported compression"
            raise fail(MODEL_PACKAGE_INVALID, "zip", detail=detail)
        by_name[info.filename] = info
    if sum(info.file_size for info in infos) > MAX_MODEL_BYTES:
        raise fail(MODEL_PACKAGE_INVALID, "too_large", limit=MAX_MODEL_BYTES)
    if "manifest.json" not in by_name:
        raise fail(MODEL_PACKAGE_INVALID, "entry", entry="manifest.json")
    if by_name["manifest.json"].file_size > MAX_JSON_BYTES:
        raise fail(MODEL_PACKAGE_INVALID, "too_large", limit=MAX_JSON_BYTES)

    remaining = MAX_MODEL_BYTES
    manifest_raw = _read_bounded(
        zf, by_name["manifest.json"], max_bytes=MAX_JSON_BYTES, budget=remaining
    )
    remaining -= len(manifest_raw)
    doc = parse_json(manifest_raw, MODEL_PACKAGE_INVALID)
    doc = migrate("model", doc, MODEL_PACKAGE_INVALID)
    if isinstance(doc.get("pipeline"), dict):  # the embedded pipeline has its own version
        try:
            doc["pipeline"] = migrate("pipeline", doc["pipeline"], MODEL_PACKAGE_INVALID)
        except FormatError as exc:
            raise FormatError(exc.code, {**exc.params, "location": "pipeline"}) from None
    manifest = validate(ModelManifest, doc, MODEL_PACKAGE_INVALID)

    files: defaultdict[int, list[str]] = defaultdict(list)
    for name in names:
        parts = name.split("/")
        if parts[0] == "states" and len(parts) >= 3:
            files[int(parts[1])].append(name)
    if extra := [i for i in files if i >= len(manifest.states)]:
        raise fail(MODEL_PACKAGE_INVALID, "entry", entry=files[extra[0]][0][:200])
    states: list[State] = []
    with tempfile.TemporaryDirectory() as folder:
        for i in range(len(manifest.states)):
            root = Path(folder) / str(i)
            (root / "arrays").mkdir(parents=True)
            for name in files[i]:
                if not name.endswith("/"):
                    info = by_name[name]
                    entry_cap = MAX_JSON_BYTES if name.endswith("/state.json") else remaining
                    if name.endswith("/state.json") and info.file_size > MAX_JSON_BYTES:
                        raise fail(MODEL_PACKAGE_INVALID, "too_large", limit=MAX_JSON_BYTES)
                    data = _read_bounded(zf, info, max_bytes=entry_cap, budget=remaining)
                    remaining -= len(data)
                    if name.endswith(".npy") and not _npy_fits(data):
                        detail = f"{name[:200]}: array shape larger than its data"
                        raise fail(MODEL_PACKAGE_INVALID, "state", index=i, detail=detail)
                    (root / name.removeprefix(f"states/{i}/")).write_bytes(data)
            try:
                state = load_state(root)
            except (*_ARRAY_ERRORS, FileNotFoundError) as exc:
                raise fail(MODEL_PACKAGE_INVALID, "state", index=i, detail=str(exc)[:200]) from None
            if len(list((root / "arrays").iterdir())) != len(state.arrays):
                raise fail(MODEL_PACKAGE_INVALID, "state", index=i, detail="extra array files")
            states.append(state)
    return ModelPackage(manifest, states)


_MAX_NPY_HEADER = 10_000
"""``np.load`` refuses longer headers."""


def _read_npy_header_3_0(buffer: io.BytesIO) -> tuple[tuple[int, ...], bool, np.dtype[Any]]:
    """Parse a NumPy ``.npy`` v3.0 header (4-byte LE uint32 length + UTF-8 literal dict)."""
    raw_len = buffer.read(4)
    if len(raw_len) != 4:
        raise ValueError("truncated .npy v3.0 header length")
    header_len = struct.unpack("<I", raw_len)[0]
    if header_len > _MAX_NPY_HEADER:
        raise ValueError(".npy v3.0 header is too long")
    raw_header = buffer.read(header_len)
    if len(raw_header) != header_len:
        raise ValueError("truncated .npy v3.0 header")
    raw_parsed: object = ast.literal_eval(raw_header.decode("utf-8"))
    if not isinstance(raw_parsed, dict):
        raise TypeError("malformed .npy v3.0 header")
    parsed = cast(dict[str, Any], raw_parsed)
    shape_obj: object = parsed.get("shape")
    fortran_obj: object = parsed.get("fortran_order")
    descr_obj: Any = parsed.get("descr")
    if not isinstance(shape_obj, tuple) or not isinstance(fortran_obj, bool) or descr_obj is None:
        raise ValueError("invalid .npy v3.0 header fields")
    dims: list[int] = []
    for dim in cast(tuple[object, ...], shape_obj):
        if not isinstance(dim, int) or isinstance(dim, bool) or dim < 0:
            raise ValueError("invalid .npy v3.0 shape dimension")
        dims.append(dim)
    dtype: np.dtype[Any] = np.lib.format.descr_to_dtype(descr_obj)
    return tuple(dims), fortran_obj, dtype


def _npy_fits(data: bytes) -> bool:
    """Whether a ``.npy`` header's shape fits the bytes after it (``np.load`` allocates first)."""
    buffer = io.BytesIO(data)
    try:
        version = np.lib.format.read_magic(buffer)
        if version == (1, 0):
            header: Any = np.lib.format.read_array_header_1_0(buffer)
        elif version == (2, 0):
            header = np.lib.format.read_array_header_2_0(buffer)
        elif version == (3, 0):
            header = _read_npy_header_3_0(buffer)
        else:
            return False
    except _ARRAY_ERRORS:
        return False
    shape, _, dtype = header
    if dtype.hasobject:
        return True  # load_state refuses it (allow_pickle=False)
    return math.prod(shape) * dtype.itemsize <= len(data) - buffer.tell()
