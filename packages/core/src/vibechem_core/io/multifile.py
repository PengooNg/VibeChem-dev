# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/io/multifile.py
"""Read one or several files into one table (DATA_MODEL.md §2.5 step 1, ``paths``).

The multi-file behaviour follows orange-spectroscopy's Multifile widget
(``widgets/owmultifile.py``, behaviour only, no code): rows of all files, a
file-name column, and the union of the spectral axes.

Rules
-----
- Format from ``format_hint``, else from the extension: ``.jdx``, ``.dx``,
  ``.jcamp`` → JCAMP-DX; ``.spc`` → SPC; ``.spa`` → OMNIC SPA;
  ``.sp`` → PerkinElmer; ``.wdf`` → Renishaw WiRE;
  ``.0``, ``.1``, … → Bruker OPUS (default block); anything else → ``read_table``
  (CSV/TSV/Excel; it rejects unknown extensions with ``IMPORT_FORMAT_UNKNOWN``).
- One path → that reader's result, unchanged.
- ``sheet``, ``delimiter``, ``encoding``, ``decimal``, ``orientation`` and ``header_row`` go
  to ``read_table``; the spectral formats have no use for them. ``sheet`` concerns the
  Excel files only, when there are any.
- Several paths, ``combine="stack"`` → the rows of every file in path order and a text column
  ``source_file`` (the file name) first. Other columns are matched by name in
  first-seen order; a file without the column gets NaN (number column) or ``""``
  (text column; a column that is text in any file becomes text, numbers written
  as ``repr``). Spectral columns are matched by axis value (``"1100"`` and
  ``"1100.0"`` are the same point; the first file's name is kept) on the union
  axis, ordered like the first file's axis; points a file lacks are NaN, with an
  ``IMPORT_AXIS_MISMATCH`` warning (``axes``: number of distinct file axes) and
  ``needs_interpolation``. An axis and its reverse are the same axis; a file
  without spectral columns does not count (its rows are NaN there). A file that
  already has a ``source_file`` column cannot be merged (``duplicate_column``).
- Roles are suggested again for the merged table (axis unit: the first file's).
  Each file's warnings are kept, except duplicate sample IDs, which are counted
  again over all files. ``detected_format`` is the first file's.
- Several paths, ``combine="join"`` → the columns of every file side by side, rows paired
  by **sample ID only** (``join_column``, else each file's suggested sample-ID column),
  never by position. Rows are those of the first file, then the samples only a later file
  has: nothing is dropped, what a file lacks is NaN or ``""``. The first file may repeat an
  ID (replicates: each gets the later files' values), a later file may not. ``01`` and
  ``1`` are different IDs unless ``normalize_numeric_ids``. A later file that shares no
  ID with the files before it is an ``IMPORT_FILE_INVALID`` error: reason
  ``no_id_match`` with ``leading_zero_matches``, the samples ``normalize_numeric_ids``
  would match. Columns: the ID (named as in the first file), the other columns, then each
  file's spectral columns; one name in two files is a ``duplicate_column``. The longest
  spectral run is the suggested one; no spectral column is suggested as Y.
- ``encoding``, ``delimiter``, ``decimal``, ``sheet`` and ``sheets`` of the result are what
  all files have in common, else None (``()``).
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from types import MappingProxyType
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray

from vibechem_core.errors import VibeChemError
from vibechem_core.io.jcamp import read_jcamp
from vibechem_core.io.metadata_merge import (
    _ids,  # pyright: ignore[reportPrivateUsage]
    _repeated,  # pyright: ignore[reportPrivateUsage]
    _without_zeros,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.io.opus import is_opus_extension, read_opus
from vibechem_core.io.perkinelmer import read_perkinelmer
from vibechem_core.io.spa import read_spa
from vibechem_core.io.spc import read_spc
from vibechem_core.io.table import (
    IMPORT_AXIS_MISMATCH,
    IMPORT_DUPLICATE_SAMPLE_IDS,
    IMPORT_FILE_INVALID,
    Decimal,
    ImportWarning,
    Orientation,
    SuggestedRoles,
    TableImport,
    _choose_format,  # pyright: ignore[reportPrivateUsage]
    _duplicate_id_warnings,  # pyright: ignore[reportPrivateUsage]
    _suggest_roles,  # pyright: ignore[reportPrivateUsage]
    _union_axis,  # pyright: ignore[reportPrivateUsage]
    _warning,  # pyright: ignore[reportPrivateUsage]
    read_table,
)
from vibechem_core.io.wdf import read_wdf

SOURCE_FILE = "source_file"
"""Name of the file-name column added when several files are read."""

# Spectral-file readers: format_hint → (reader, test on the lower-case file extension).
_READERS: dict[str, tuple[Callable[[Path], TableImport], Callable[[str], bool]]] = {
    "jcamp": (read_jcamp, {".jdx", ".dx", ".jcamp"}.__contains__),
    "spc": (read_spc, {".spc"}.__contains__),
    "spa": (read_spa, {".spa"}.__contains__),
    "perkinelmer": (read_perkinelmer, {".sp"}.__contains__),
    "wdf": (read_wdf, {".wdf"}.__contains__),
    "opus": (read_opus, is_opus_extension),
}


def read_file(
    path: str | Path,
    format_hint: str = "auto",
    *,
    sheet: str | None = None,
    delimiter: str | None = None,
    encoding: str | None = None,
    decimal: Decimal | None = None,
    orientation: Orientation = "auto",
    header_row: int | None = None,
    id_column: str | None = None,
) -> TableImport:
    """Read one file with the reader for its format (see module rules)."""
    path = Path(path)
    reader = _spectral_reader(path, format_hint)
    if reader is not None:
        return reader(path)
    return read_table(
        path,
        format_hint,
        sheet=sheet,
        delimiter=delimiter,
        encoding=encoding,
        decimal=decimal,
        orientation=orientation,
        header_row=header_row,
        id_column=id_column,
    )


def _spectral_reader(path: Path, format_hint: str) -> Callable[[Path], TableImport] | None:
    ext = path.suffix.lower()
    for hint, (reader, matches) in _READERS.items():
        if format_hint == hint or (format_hint == "auto" and matches(ext)):
            return reader
    return None


def _is_excel(path: str | Path, format_hint: str) -> bool:
    path = Path(path)
    if _spectral_reader(path, format_hint) is not None:
        return False
    return _choose_format(path, format_hint, None)[0] == "xlsx"


def read_files(
    paths: Sequence[str | Path],
    format_hint: str = "auto",
    *,
    sheet: str | None = None,
    delimiter: str | None = None,
    encoding: str | None = None,
    decimal: Decimal | None = None,
    orientation: Orientation = "auto",
    header_row: int | None = None,
    combine: Literal["stack", "join"] = "stack",
    join_column: str | None = None,
    normalize_numeric_ids: bool = False,
) -> TableImport:
    """Read every path and stack or join them (one path → its table unchanged).

    Parameters
    ----------
    sheet, delimiter, encoding, decimal, orientation, header_row
        As ``read_table``, for every table file.
    combine : {"stack", "join"}
        ``stack``: the rows of every file; ``join``: the columns, paired by sample ID.
    join_column : str, optional
        The sample-ID column of every file (``join``); default: the suggested one.
    normalize_numeric_ids : bool
        ``join``: compare IDs of digits only without their leading zeros (``01`` = ``1``).

    Raises
    ------
    ValueError
        ``paths`` is empty, an option does not fit the files (as ``read_table``), or the
        files cannot be joined: no sample-ID column, or an ID that is empty or repeated
        in a later file.
    VibeChemError
        As the readers; ``IMPORT_FILE_INVALID`` reason ``duplicate_column``
        (+ ``column``) when a merged column name occurs twice, or ``no_id_match``
        (+ ``leading_zero_matches``) when a joined file shares no sample ID.
    """
    if not paths:
        raise ValueError("paths must not be empty")
    excel = [sheet is not None and _is_excel(path, format_hint) for path in paths]
    if sheet is not None and not any(excel):
        raise ValueError("sheet needs an Excel file")
    imports = [
        read_file(
            path,
            format_hint,
            sheet=sheet if is_excel else None,
            delimiter=delimiter,
            encoding=encoding,
            decimal=decimal,
            orientation=orientation,
            header_row=header_row,
            id_column=join_column if combine == "join" else None,
        )
        for path, is_excel in zip(paths, excel, strict=True)
    ]
    if len(imports) == 1:
        return imports[0]
    names = [Path(path).name for path in paths]
    if combine == "join":
        return _join(imports, names, join_column, normalize=normalize_numeric_ids)
    return _concatenate(imports, names)


def _shared(imports: Sequence[TableImport]) -> dict[str, Any]:
    """The reading rules all files have in common, as ``TableImport`` fields."""

    def common(field: str, other: object) -> Any:
        found = [getattr(table, field) for table in imports]
        return found[0] if all(value == found[0] for value in found) else other

    return {
        "encoding": common("encoding", None),
        "delimiter": common("delimiter", None),
        "decimal": common("decimal", None),
        "sheet": common("sheet", None),
        "sheets": common("sheets", ()),
        "orientation": common("orientation", "rows"),
        "orientation_reason": common("orientation_reason", None),
    }


def _join_ids(table: TableImport, name: str, join_column: str | None) -> tuple[str, list[str]]:
    """The sample-ID column of the file ``name`` and its IDs."""
    column = table.suggested_roles["sample_id"] if join_column is None else join_column
    if column is None:
        raise ValueError(f"{name} has no sample-ID column: name one with join_column")
    if column not in table.columns:
        raise ValueError(f"No column {column!r} in {name}")
    return column, _ids(table, column)


def _join(
    imports: Sequence[TableImport],
    file_names: Sequence[str],
    join_column: str | None,
    *,
    normalize: bool,
) -> TableImport:
    # Step 1: the row of every file that belongs to each row of the result (None: none).
    id_names: list[str] = []
    ids: list[str] = []
    keys: list[str] = []
    rows: list[list[int | None]] = []
    for table, file_name in zip(imports, file_names, strict=True):
        column, own = _join_ids(table, file_name, join_column)
        id_names.append(column)
        own_keys = [_without_zeros(i) for i in own] if normalize else own
        if clash := _repeated([_without_zeros(i) for i in set(own)] if normalize else []):
            raise ValueError(
                f"Sample IDs in {file_name} that differ only in leading zeros: {', '.join(clash)}"
            )
        if not rows:
            ids, keys = list(own), list(own_keys)
            rows.append(list(range(len(own))))
            continue
        if any(not value.strip() for value in own):
            raise ValueError(f"Empty sample ID in {file_name}")
        if duplicated := _repeated(own):
            raise ValueError(f"Duplicate sample IDs in {file_name}: {', '.join(duplicated)}")
        row_of = {key: row for row, key in enumerate(own_keys)}
        matched = [row_of.get(key) for key in keys]
        if all(row is None for row in matched):
            short = {_without_zeros(i) for i in own}
            zeros = sum(_without_zeros(i) in short for i in ids)
            raise VibeChemError(
                IMPORT_FILE_INVALID, {"reason": "no_id_match", "leading_zero_matches": zeros}
            )
        known = set(keys)
        new = [row for row, key in enumerate(own_keys) if key not in known]
        rows = [[*found, *([None] * len(new))] for found in rows]
        rows.append([*matched, *new])
        ids += [own[row] for row in new]
        keys += [own_keys[row] for row in new]
    # Step 2: the ID, the other columns, then the spectral columns of every file.
    columns: dict[str, NDArray[np.float64] | NDArray[np.str_]] = {
        id_names[0]: np.array(ids, dtype=np.str_)
    }
    spectral = [_spectral_names(table) for table in imports]
    for table, names, id_name, found in zip(imports, spectral, id_names, rows, strict=True):
        inside = {id_name, *names}
        for name in table.columns:
            if name not in inside:
                _add_column(columns, name, _rows_of(table.columns[name], found))
    longest, owner = range(0), imports[0]
    for table, names, found in zip(imports, spectral, rows, strict=True):
        start = len(columns)
        for name in names:
            _add_column(columns, name, _rows_of(table.columns[name], found))
        if len(columns) - start > len(longest):
            longest, owner = range(start, len(columns)), table
    # Step 3: roles and warnings for the joined table.
    roles = _suggest_roles(list(columns), longest, columns)
    beside = {name for names in spectral for name in names}
    roles["y"] = [name for name in roles["y"] if name not in beside]
    _set_sample_id(roles, id_names[0], columns)
    return _merged(imports, columns, roles, [owner], needs_interpolation=False)


def _rows_of(
    column: NDArray[np.float64] | NDArray[np.str_], rows: Sequence[int | None]
) -> NDArray[np.float64] | NDArray[np.str_]:
    """``column`` at ``rows``; NaN or ``""`` where a row is None."""
    absent = np.array([row is None for row in rows])
    picked = column[[0 if row is None else row for row in rows]]
    picked[absent] = "" if column.dtype.kind == "U" else math.nan
    return picked


def _set_sample_id(roles: SuggestedRoles, name: str, columns: Mapping[str, np.ndarray]) -> None:
    """Suggest ``name`` as the sample ID; a column that had this role gets a plain one."""
    old = roles["sample_id"]
    if old == name:
        return
    roles["sample_id"] = name
    roles["metadata"] = [n for n in roles["metadata"] if n != name]
    if roles["group_id"] == name:
        roles["group_id"] = None
    if roles["class_label"] == name:
        roles["class_label"] = None
    if old is not None:
        roles["y" if columns[old].dtype.kind == "f" else "metadata"].append(old)


def _merged(
    imports: Sequence[TableImport],
    columns: dict[str, NDArray[np.float64] | NDArray[np.str_]],
    roles: SuggestedRoles,
    unit_from: Sequence[TableImport],
    *,
    needs_interpolation: bool,
    warnings: Sequence[ImportWarning] = (),
) -> TableImport:
    """The merged table: the axis unit of the first of ``unit_from`` with spectra, each
    file's warnings (duplicate sample IDs counted again), then ``warnings``."""
    unit = next(
        (
            t.suggested_roles["spectral_columns"]["axis_unit"]
            for t in unit_from
            if t.suggested_roles["spectral_columns"] is not None
        ),
        None,
    )
    if unit is not None and roles["spectral_columns"] is not None:
        roles["spectral_columns"]["axis_unit"] = unit
    found: list[ImportWarning] = [
        w for t in imports for w in t.warnings if w["code"] != IMPORT_DUPLICATE_SAMPLE_IDS
    ]
    sample_id = roles["sample_id"]
    if isinstance(sample_id, str) and columns[sample_id].dtype.kind == "U":
        found.extend(_duplicate_id_warnings(columns[sample_id].tolist()))
    for array in columns.values():
        array.flags.writeable = False
    return TableImport(
        detected_format=imports[0].detected_format,
        columns=MappingProxyType(columns),
        suggested_roles=roles,
        warnings=(*found, *warnings),
        needs_interpolation=needs_interpolation or any(t.needs_interpolation for t in imports),
        **_shared(imports),
    )


def _concatenate(imports: Sequence[TableImport], file_names: Sequence[str]) -> TableImport:
    # Step 1: split each table into its spectral columns and the other columns.
    spectral = [_spectral_names(table) for table in imports]
    axes = [np.array([float(n) for n in names]) for names in spectral]
    axis, n_axes = _union_axis(axes)
    first_name: dict[float, str] = {}
    for names in spectral:
        for name in names:
            first_name.setdefault(float(name), name)
    other_names: list[str] = []
    for table, names in zip(imports, spectral, strict=True):
        other_names += [n for n in table.columns if n not in names and n not in other_names]
    # Step 2: merged columns.
    columns: dict[str, NDArray[np.float64] | NDArray[np.str_]] = {
        SOURCE_FILE: np.array(
            [
                name
                for table, name in zip(imports, file_names, strict=True)
                for _ in range(table.n_rows)
            ],
            dtype=np.str_,
        )
    }
    for name in other_names:
        _add_column(columns, name, _merged_other(imports, name))
    position = {value: i for i, value in enumerate(axis.tolist())}
    blocks: list[NDArray[np.float64]] = []
    for table, names, file_axis in zip(imports, spectral, axes, strict=True):
        block = np.full((table.n_rows, len(axis)), np.nan)
        for name, value in zip(names, file_axis.tolist(), strict=True):
            block[:, position[value]] = table.columns[name]
        blocks.append(block)
    matrix = np.concatenate(blocks)
    for i, value in enumerate(axis.tolist()):
        _add_column(columns, first_name[value], matrix[:, i].copy())
    # Step 3: roles and warnings for the merged table.
    header = list(columns)
    roles = _suggest_roles(header, range(len(header) - len(axis), len(header)), columns)
    mismatch = [_warning(IMPORT_AXIS_MISMATCH, axes=n_axes)] if n_axes > 1 else []
    return _merged(
        imports, columns, roles, imports, needs_interpolation=n_axes > 1, warnings=mismatch
    )


def _spectral_names(table: TableImport) -> list[str]:
    spectral = table.suggested_roles["spectral_columns"]
    if spectral is None:
        return []
    names = list(table.columns)
    return names[names.index(spectral["from"]) : names.index(spectral["to"]) + 1]


def _merged_other(
    imports: Sequence[TableImport], name: str
) -> NDArray[np.float64] | NDArray[np.str_]:
    parts = [table.columns.get(name) for table in imports]
    if any(part is not None and part.dtype.kind == "U" for part in parts):
        texts: list[str] = []
        for table, part in zip(imports, parts, strict=True):
            if part is None:
                texts += [""] * table.n_rows
            elif part.dtype.kind == "U":
                texts += part.tolist()
            else:
                texts += ["" if math.isnan(v) else repr(v) for v in part.tolist()]
        return np.array(texts, dtype=np.str_)
    return np.concatenate(
        [np.full(t.n_rows, np.nan) if p is None else p for t, p in zip(imports, parts, strict=True)]
    )


def _add_column(
    columns: dict[str, NDArray[np.float64] | NDArray[np.str_]],
    name: str,
    values: NDArray[np.float64] | NDArray[np.str_],
) -> None:
    if name in columns:
        raise VibeChemError(IMPORT_FILE_INVALID, {"reason": "duplicate_column", "column": name})
    columns[name] = values
