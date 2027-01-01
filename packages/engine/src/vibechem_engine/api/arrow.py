# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/arrow.py
"""Arrow IPC encoding of plot previews and result data (DATA_MODEL.md §1 "Binary data",
§2.8).

pyarrow (23 MB) is imported by the first function that encodes something, not at engine start.
It ships no type information, so the pyright checks for unknown types are off
in this file only; the public functions are fully typed.
"""
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false
# pyright: reportUnknownParameterType=false

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any

import numpy as np
from numpy.typing import NDArray

if TYPE_CHECKING:
    import pyarrow as pa

__all__ = ["ARROW_STREAM", "columns_to_arrow", "density_to_arrow", "spectra_to_arrow"]

ARROW_STREAM = "application/vnd.apache.arrow.stream"


def spectra_to_arrow(
    x: NDArray[np.float64],
    y: NDArray[np.float64],
    rows: Sequence[int] | None = None,
    metadata: Mapping[str, str] | None = None,
) -> bytes:
    """Encode spectra as an Arrow IPC stream: columns ``x``, ``y_{i}`` (float32).

    ``y`` has one spectrum per row; its column is named by ``rows`` (default 0 … n-1).
    ``metadata`` becomes the schema metadata.
    """
    import pyarrow as pa  # noqa: PLC0415 — lazy

    names = range(len(y)) if rows is None else rows
    columns = {"x": pa.array(x, type=pa.float32())}
    for i, row in zip(names, y, strict=True):
        columns[f"y_{i}"] = pa.array(row, type=pa.float32())
    return _stream(pa.table(columns, metadata=metadata))


def density_to_arrow(
    curves: Mapping[str, NDArray[np.float64]],
    counts: NDArray[np.uint16],
    metadata: Mapping[str, str],
) -> bytes:
    """Encode a density preview: the ``curves`` (float32, one row per pixel column), then
    ``density``, one fixed-size list of ``counts.shape[1]`` uint16 per row."""
    import pyarrow as pa  # noqa: PLC0415 — lazy

    columns = {name: pa.array(c, type=pa.float32()) for name, c in curves.items()}
    columns["density"] = pa.FixedSizeListArray.from_arrays(
        pa.array(counts.ravel(), type=pa.uint16()), counts.shape[1]
    )
    return _stream(pa.table(columns, metadata=metadata))


def columns_to_arrow(
    columns: Sequence[tuple[str, NDArray[Any]]], metadata: Mapping[str, str] | None = None
) -> bytes:
    """Encode named one-dimensional columns, in order and with their dtypes, as an Arrow
    IPC stream (a repeated name keeps both columns); ``metadata`` becomes the schema
    metadata."""
    import pyarrow as pa  # noqa: PLC0415 — lazy

    arrays = [pa.array(values) for _, values in columns]
    names = [name for name, _ in columns]
    return _stream(pa.Table.from_arrays(arrays, names=names, metadata=metadata))


def _stream(table: pa.Table) -> bytes:
    import pyarrow as pa  # noqa: PLC0415 — lazy

    sink = pa.BufferOutputStream()
    with pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    content: bytes = sink.getvalue().to_pybytes()
    return content
