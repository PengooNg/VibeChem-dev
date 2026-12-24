# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/io/write_table.py
"""Write a table (column name → array) as CSV or Excel (DATA_MODEL.md §2.9 data export).

CSV cells are written as text with the shortest round-trip form of a float, so reading
the file back gives the same values; a non-finite float becomes an empty cell (CSV) or
an empty cell (Excel, which has no NaN). CSV text that a spreadsheet would run as a formula
gets a leading ``'``; numbers do not. Excel cells keep their number type. The file is
written to a temporary name in the same folder and renamed, so a crash never leaves a
half-written export.
"""

from __future__ import annotations

import csv
import math
import os
import re
import tempfile
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Literal, cast

import numpy as np
from numpy.typing import NDArray

__all__ = ["Columns", "write_table"]

type Columns = Sequence[tuple[str, NDArray[Any]]]
"""Column name → 1-D array, in the order they are written (DATA_MODEL.md §4.1)."""


def _checked(columns: Columns) -> int:
    if not columns:
        raise ValueError("A table needs at least one column")
    names = [name for name, _ in columns]
    if len(set(names)) != len(names):
        raise ValueError("Duplicate column names")
    length = len(columns[0][1])
    if any(len(array) != length for _, array in columns):
        raise ValueError("Columns differ in length")
    return length


_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")
# Text a spreadsheet reads as a number, never as a formula: "-1.23", "+5", "-1e-05"
_NUMBER = re.compile(r"[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?")


def _safe(text: str) -> str:
    """``text`` with a leading ``'`` when a spreadsheet would run it as a formula."""
    if text.startswith(_FORMULA_START) and not _NUMBER.fullmatch(text):
        return f"'{text}"
    return text


def _cell(value: object) -> str:
    """A CSV cell as text: None or a non-finite float is empty, a float its shortest repr."""
    if value is None:
        return ""
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, float):
        return "" if not math.isfinite(value) else repr(value)
    return _safe(str(value))


def _excel(value: object) -> str | float | int | bool | None:
    """An Excel cell: a non-finite float is empty, a NumPy scalar its Python value."""
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, bool | str | int | float) or value is None:
        return None if isinstance(value, float) and not math.isfinite(value) else value
    return str(value)


def _write_csv(path: Path, columns: Columns, length: int) -> None:
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow([_safe(name) for name, _ in columns])
        writer.writerows([_cell(array[row]) for _, array in columns] for row in range(length))


_MAX_XLSX_COLUMNS = 16_384


def _write_xlsx(path: Path, columns: Columns, length: int) -> None:
    if len(columns) > _MAX_XLSX_COLUMNS:
        raise ValueError(f"Excel supports at most {_MAX_XLSX_COLUMNS:,} columns")
    import openpyxl  # noqa: PLC0415  (lazy: keeps `import vibechem_core` light)
    from openpyxl.cell import WriteOnlyCell  # noqa: PLC0415

    book = openpyxl.Workbook(write_only=True)
    sheet = book.create_sheet(title="data")

    def _safe_xlsx(val: str | float | bool | None) -> object:
        if isinstance(val, str) and val.startswith(_FORMULA_START) and not _NUMBER.fullmatch(val):
            cell = WriteOnlyCell(sheet, value=val)
            cell.data_type = "s"
            return cell
        return val

    sheet.append([_safe_xlsx(name) for name, _ in columns])
    for row in range(length):
        sheet.append([_safe_xlsx(_excel(array[row])) for _, array in columns])
    book.save(path)


def write_table(path: Path, columns: Columns, fmt: Literal["csv", "xlsx"]) -> None:
    """Write ``columns`` to ``path`` as ``fmt``; raises ``ValueError``/``OSError``."""
    length = _checked(columns)
    fd, name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(name)
    try:
        if fmt == "csv":
            _write_csv(tmp, columns, length)
        elif fmt == "xlsx":
            _write_xlsx(tmp, columns, length)
        else:
            raise ValueError(f"Unknown format {fmt!r}")
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
