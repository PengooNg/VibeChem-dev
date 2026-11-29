# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/shared.py
"""Datasets and folds sent to workers by reference (ARCHITECTURE.md §3.4, D-027).

:class:`Sharer` turns a ``SpectralDataset``, ``Fold``, ``Axis`` or ``Spatial`` into a
:class:`Packed` handle: each array field of at least :data:`MIN_BYTES` (and each long
tuple of strings, as a string array) is saved once per run through
``Executor.share`` (keyed per array object), so a task carries file paths instead of
data. :func:`unpack` rebuilds the value in the worker with its normal constructor, which
validates and copies, so no memory map stays open after the task (Windows can then delete
the files). No pickle is written to disk.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, fields
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.data import Axis, Fold, Spatial, SpectralDataset
from vibechem_engine.executor import Executor, MappedArray

__all__ = ["MIN_BYTES", "Packed", "Sharer", "unpack"]

MIN_BYTES = 1024
"""Array fields from this size on go to the spill folder (a task then sends a few kB)."""
_MIN_STRINGS = 64
_TYPES: tuple[type, ...] = (SpectralDataset, Fold, Axis, Spatial)


@dataclass(frozen=True, slots=True)
class Packed:
    """A value of one of the shared types: its constructor and its (packed) fields."""

    kind: type
    fields: Mapping[str, object]


@dataclass(frozen=True, slots=True)
class _Columns:
    """A mapping field (dataset metadata) with packed values."""

    columns: Mapping[str, object]


@dataclass(frozen=True, slots=True)
class _Strings:
    """A tuple of strings saved as a string array."""

    array: object


class Sharer:
    """Packs task values for one run; :meth:`release` deletes what it saved."""

    def __init__(self, executor: Executor) -> None:
        self._executor = executor
        self._saved: dict[int, tuple[object, object]] = {}  # id -> (original kept alive, packed)

    def pack(self, value: object) -> object:
        """``value`` with its shared types packed (other values unchanged)."""
        if isinstance(value, np.ndarray):
            return self._once(value, lambda: self._executor.share(value, min_bytes=MIN_BYTES))  # pyright: ignore[reportUnknownArgumentType]
        if isinstance(value, _TYPES):
            return self._once(
                value,
                lambda: Packed(type(value), {f.name: self._field(getattr(value, f.name)) for f in fields(value)}),  # pyright: ignore[reportArgumentType]
            )  # fmt: skip
        return value

    def _field(self, value: object) -> object:
        if isinstance(value, tuple) and len(cast(tuple[object, ...], value)) >= _MIN_STRINGS:
            items = cast(tuple[object, ...], value)
            # NumPy string arrays drop trailing NUL characters: such tuples stay inline
            if all(isinstance(v, str) and not v.endswith("\x00") for v in items):
                return self._once(items, lambda: _Strings(self.pack(np.array(items, dtype=str))))
        if isinstance(value, Mapping):  # dataset metadata columns
            columns = cast(Mapping[str, object], value)
            return _Columns({k: self.pack(v) for k, v in columns.items()})
        return self.pack(cast(object, value))

    def _once(self, value: object, make: Any) -> object:
        key = id(value)
        if key not in self._saved:
            self._saved[key] = (value, make())
        return self._saved[key][1]

    def release(self) -> None:
        """Delete every file this sharer saved (call when the run's tasks are done)."""
        for _, packed in self._saved.values():
            if isinstance(packed, MappedArray):
                self._executor.release(packed)
        self._saved.clear()


def unpack(value: object, memo: dict[int, object] | None = None) -> object:
    """The value :meth:`Sharer.pack` packed, rebuilt (``memo``: one rebuild per handle)."""
    memo = {} if memo is None else memo
    out = _open(value, memo)
    if isinstance(out, np.memmap):
        return np.array(cast(NDArray[np.generic], out))  # a bare array: no open map
    return out


def _open(value: object, memo: dict[int, object]) -> object:
    if isinstance(value, MappedArray):
        return np.load(value.path, mmap_mode="r", allow_pickle=False)
    if isinstance(value, _Strings):
        return tuple(str(s) for s in np.asarray(_open(value.array, memo)).tolist())
    if isinstance(value, Packed):
        key = id(value)
        if key not in memo:
            memo[key] = value.kind(**{k: _open(v, memo) for k, v in value.fields.items()})
        return memo[key]
    if isinstance(value, _Columns):
        return {k: unpack(v, memo) for k, v in value.columns.items()}
    return value
