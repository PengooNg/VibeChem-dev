# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/arrow.py
"""Arrow IPC encoding of plot previews and result data (DATA_MODEL.md §1 "Binary data",
§2.8).

pyarrow ships no type information, so the pyright checks for unknown types are off
in this file only; the public functions are fully typed.
"""
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false
# pyright: reportUnknownParameterType=false

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import numpy as np
import pyarrow as pa
from numpy.typing import NDArray

__all__ = ["ARROW_STREAM", "columns_to_arrow", "spectra_to_arrow"]

ARROW_STREAM = "application/vnd.apache.arrow.stream"


def spectra_to_arrow(x: NDArray[np.float64], y: NDArray[np.float64]) -> bytes:
    """Encode spectra as an Arrow IPC stream: columns ``x``, ``y_0`` … ``y_{n-1}`` (float32).

    ``y`` has one spectrum per row; ``y_i`` is row ``i`` (0-based).
    """
    columns = {"x": pa.array(x, type=pa.float32())}
    for i, row in enumerate(y):
        columns[f"y_{i}"] = pa.array(row, type=pa.float32())
    return _stream(pa.table(columns))


def columns_to_arrow(columns: Sequence[tuple[str, NDArray[Any]]]) -> bytes:
    """Encode named one-dimensional columns, in order and with their dtypes, as an Arrow
    IPC stream (a repeated name keeps both columns)."""
    arrays = [pa.array(values) for _, values in columns]
    return _stream(pa.Table.from_arrays(arrays, names=[name for name, _ in columns]))


def _stream(table: pa.Table) -> bytes:
    sink = pa.BufferOutputStream()
    with pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    content: bytes = sink.getvalue().to_pybytes()
    return content
