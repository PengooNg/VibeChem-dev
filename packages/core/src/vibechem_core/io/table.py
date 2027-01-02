# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/io/table.py
"""CSV/TSV and Excel table reader with role suggestions (DATA_MODEL.md §2.5, step 1).

``read_table`` reads one file into named columns and suggests a role for each
column: sample ID, group, class label, Y, metadata, and the run of spectral
columns whose headers are the axis values. The user confirms or changes the
roles when the import is committed (step 2), so the guesses here only need to be
good defaults.

Text files are parsed with the standard library ``csv`` module (no pyarrow in
core, TECH_STACK.md §3.1); ``.xlsx`` files with python-calamine, or with openpyxl (much
slower) when the worksheet has cells that calamine does not give exactly as stored
(``_calamine_is_exact``). Both are imported lazily.

Rules
-----
- Encoding: UTF-8 (with or without BOM), UTF-16 with a BOM, or Shift-JIS (cp932) when
  the bytes contain sequences that Western text does not have. Anything else is an
  ``encoding`` error; a cp1252 file needs ``encoding="cp1252"``, because its bytes cannot
  be told from other 8-bit encodings.
- Lines whose first non-blank character is ``#`` are comments, and so are lines
  starting with ``;`` unless ``;`` is the delimiter; blank lines and empty rows
  are skipped. A line is one row: quoted cells cannot span lines.
- Delimiter: tab for ``.tsv``/``.tab``; otherwise the one of tab, ``,``, ``;`` that
  splits the first line not starting with ``;`` into most fields, else runs of
  whitespace. Commas of decimal-comma numbers do not count, and title lines are passed
  over.
- Title rows: leading rows with one text cell above a row with several cells are
  skipped and listed in ``title_rows``.
- Decimal comma: numbers such as ``12,34`` are read as 12.34 when the header row (or
  the data rows) have no number with a decimal point. In comma-delimited files and
  Excel, cells that could all be thousands (``1,234``) are not read as numbers.
- Thousands separators: a cell that also has the decimal mark is clear, so ``1,234.5`` is
  1234.5 (and shows that the decimal mark is a point), and ``1.234,5`` is 1234.5 with a
  decimal comma. One such cell also settles whole numbers: ``1,234`` (or ``1.234``) is then
  1234. A header cell gets the plain name ``1234.5``; IDs and text stay as written.
- The file has no header (e.g. Bruker ``.dpt``) when every cell of the first row
  and of the first column is a finite number, the first column is strictly
  monotonic and there are more rows than columns: the first column is the axis
  and every further column is one spectrum. The result then has one row per
  spectrum.
- Otherwise the first row is the header. If it looks like a sample instead
  (``_is_sample_row``), the file is refused: reason ``axis`` with ``row``. An empty
  header cell is named ``column_<n>`` (1-based); such a column is dropped if all its
  cells are empty.
- Samples in columns: when the first header cell is empty or names an axis
  (``Wavelength (nm)``, ``cm-1``, ``wn``, ``x``, ``feature``, ``variable``, ``index``,
  ``row``, ``time``), the first column under it is a strictly
  increasing or decreasing run of at least 3 numbers and every other column is numeric,
  the first column is the axis and every further column is one sample, named by its
  header; the table is turned round and the names become the column ``sample``. Not when
  the header holds a spectral run, a known column name or ``id_column``, or the first
  column only counts rows (0 or 1, step 1). ``orientation`` overrides the guess.
- ``header_row`` names the header row (1-based, among the rows that are neither blank nor
  comments); the rows above it become ``title_rows``, and it is never taken for data.
- Missing-value words: ``NA``, ``n.d.`` and ``-`` (any case) are empty cells of a
  numeric column. In a text column they stay as written.
- Excel: one worksheet is read, the first unless ``sheet`` names another; ``sheet`` and
  ``sheets`` of the result tell which one, and what else the file holds.
- Spectral columns: the longest run (at least 2) of adjacent columns whose
  headers are finite numbers in strictly increasing or decreasing order. Their
  cells become float64; an empty cell or one that is not a finite number becomes
  NaN and is counted in an ``IMPORT_NON_NUMERIC_VALUES`` warning. No number at all, or
  more unreadable cells than numbers, is an error: reason ``no_spectra`` with
  ``column`` and ``count``.
- Axis unit: ``index`` unless a header cell says otherwise. A cue is a cell that names
  wavelength, wavenumber or Raman (``Wavelength (µm)``) or holds only axis names and units
  (``nm``, ``cm-1``), including the first cell of a table with samples in columns; a unit
  inside another name (``Size (nm)``) is not a cue. Raman and ``shift`` give ``raman_cm-1``.
  ``Chemical shift``, ``m/z`` and ``2theta`` are cues too; time, temperature and energy with
  a unit (``Time (min)``) only as that first cell, since such a column is often metadata.
  Spectroscopy sources without a unit
  (``.dpt`` files, ``spectra_import``) are guessed from the values: ``cm-1`` when the axis
  decreases or goes above 2600, else ``nm``.
- Shuffled axis: adjacent numeric headers out of order are refused (reason ``axis``
  with ``column``, the first one out of order) when they cannot be two separate runs:
  the order breaks more than once, the columns left over lie inside the range of the
  spectral run, or the header has only numbers. Otherwise they are read as two runs,
  with an ``IMPORT_FILE_INVALID`` warning that has the same params.
- Other columns are float64 when every non-empty cell is a number (empty → NaN),
  else text. The suggested sample-ID column always stays text, so IDs such as
  ``007`` keep their leading zeros.
"""

from __future__ import annotations

import csv
import math
import posixpath
import re
import zipfile
from collections import Counter
from collections.abc import Generator, Iterable, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import date, datetime, time
from itertools import pairwise
from pathlib import Path
from types import MappingProxyType
from typing import TYPE_CHECKING, BinaryIO, Literal, TypedDict
from xml.etree import ElementTree as ET

import numpy as np
from numpy.typing import ArrayLike, NDArray

from vibechem_core.errors import ErrorParam, VibeChemError

if TYPE_CHECKING:
    from openpyxl import Workbook

IMPORT_FORMAT_UNKNOWN = "IMPORT_FORMAT_UNKNOWN"
"""The file type is not recognised (DATA_MODEL.md §7); params ``format``."""
IMPORT_FILE_INVALID = "IMPORT_FILE_INVALID"
"""The file cannot be read as a table (DATA_MODEL.md §7); params ``reason`` (+ details).

As a warning (reason ``axis``): numeric headers next to the spectral run are out of order."""
IMPORT_DUPLICATE_SAMPLE_IDS = "IMPORT_DUPLICATE_SAMPLE_IDS"
"""Warning: sample IDs occur more than once; params ``count`` = number of such IDs."""
IMPORT_NON_NUMERIC_VALUES = "IMPORT_NON_NUMERIC_VALUES"
"""Warning: spectral cells that are empty or not finite numbers (read as NaN); params ``count``, ``column``."""
IMPORT_AXIS_MISMATCH = "IMPORT_AXIS_MISMATCH"
"""Warning: spectra on different axes were put on the union axis (missing points NaN); params ``axes``."""

Decimal = Literal[".", ","]
Orientation = Literal["auto", "rows", "columns"]
MONOTONIC_FIRST_COLUMN = "strictly_monotonic_first_column"
"""``orientation_reason`` when samples in columns were detected."""

TableFormat = Literal["csv", "tsv", "xlsx", "jcamp", "spc", "spa", "perkinelmer", "wdf", "opus"]

MAX_XLSX_BYTES = 2 * 1024**3
"""Largest unpacked size of an Excel file read (as ``MAX_MODEL_BYTES`` of a model package)."""
_TEXT_EXTENSIONS = {".csv": None, ".txt": None, ".dpt": None, ".tsv": "\t", ".tab": "\t"}
_EXCEL_EXTENSIONS = {".xlsx", ".xlsm"}

# Normalised header names (lower case, without spaces, "_" and "-") per role.
_SAMPLE_ID_NAMES = {"sample", "sampleid", "samplename", "id", "name", "specimen"}
_GROUP_NAMES = {
    "group",
    "groupid",
    "batch",
    "subject",
    "replicate",
    "replicates",
    "replicateid",
    "rep",
}
_CLASS_NAMES = {"class", "classlabel", "label", "category"}

_KNOWN_NAMES = _SAMPLE_ID_NAMES | _GROUP_NAMES | _CLASS_NAMES

# What stands for "no value" in a numeric column (lower case).
_NO_VALUE = {"", "na", "n.d.", "-"}

_DIGITS = re.compile(r"\d+")
# A number with a decimal mark, the other mark between thousands: "12,5" and "1.234,5";
# "12.5" and "1,234.5".
_DECIMAL_COMMA = re.compile(r"[+-]?(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+),\d+(?:[eE][+-]?\d+)?")
_DECIMAL_POINT = re.compile(r"[+-]?(?:\d*|[1-9]\d{0,2}(?:,\d{3})+)\.\d+(?:[eE][+-]?\d+)?")
_THOUSANDS = re.compile(r"[+-]?[1-9]\d{0,2},\d{3}")
# A whole number with this mark between its thousands.
_GROUPED = {
    ",": re.compile(r"[+-]?[1-9]\d{0,2}(?:,\d{3})+"),
    ".": re.compile(r"[+-]?[1-9]\d{0,2}(?:\.\d{3})+"),
}

# Bytes that Western (cp1252) text does not have: 0x81, which is unused there, or two
# double-byte characters in a row whose lead bytes would be punctuation marks.
_SHIFT_JIS = re.compile(rb"\x81[\x40-\x7e\x80-\xfc]|(?:[\x82-\x9f][\x40-\x7e\x80-\xfc]){2}")

# A header cell (lower case) made only of names and units of a spectral axis.
_AXIS_LABEL = re.compile(
    r"(?:(?:wave[ _-]?(?:length|number)s?|raman|shift|axis|x|freq(?:uency)?|energy"
    r"|wn|nm|[u\u00b5\u03bc]m|ev|cm ?(?:\^?[-\u2212]1|\u207b\u00b9)|1/cm"
    r"|features?|variables?|index|row|time)(?![a-z0-9])"
    r"|[\s_.,:/()\[\]-])+"
)

# Axis-unit cues. Units are case-sensitive: "nM" and "Nm" are not nanometres.
_UNIT_CUES = (
    ("cm-1", re.compile(r"(?i:cm ?(?:\^?[-\u2212]1|\u207b\u00b9)|1/cm)")),
    ("um", re.compile(r"(?<![A-Za-z])[u\u00b5\u03bc]m(?![A-Za-z])")),
    ("nm", re.compile(r"(?<![A-Za-z])(?:nm|NM)(?![A-Za-z])")),
)
# Whole cells (lower case) that name the axis of other techniques; those of the second group
# only count as the first cell of a table with samples in columns.
_OPEN, _CLOSE = r"[\s_,/(\[]*", r"[\s)\]]*"
_NAMED_AXES = (
    ("ppm", re.compile(rf"(?:1h |13c )?chemical[ _-]?shift{_OPEN}(?:ppm)?{_CLOSE}")),
    ("mz", re.compile(rf"m/z{_CLOSE}")),
    ("2theta", re.compile(rf"2[ _-]?(?:theta|\u03b8){_OPEN}(?:\u00b0|deg(?:rees?)?)?{_CLOSE}")),
)
_FIRST_CELL_AXES = (
    ("min", re.compile(rf"(?:retention[ _-]?)?time{_OPEN}min(?:utes?)?{_CLOSE}")),
    ("s", re.compile(rf"(?:retention[ _-]?)?time{_OPEN}s(?:ec(?:onds?)?)?{_CLOSE}")),
    ("degC", re.compile(rf"temp(?:erature)?{_OPEN}(?:\u00b0|deg)? ?c{_CLOSE}")),
    ("eV", re.compile(rf"(?:(?:(?:binding|kinetic|photon) )?energy{_OPEN})?ev{_CLOSE}")),
)
_SPECTRAL_WORD = re.compile(r"(?i)wave[ _-]?(?:length|number)|raman")

_MAX_TITLE_LINES = 10
_MIN_AXIS_ROWS = 3  # fewer numbers are in order by chance too often

Cell = str | float
"""A raw cell: text, or a number of an Excel file (finite; ``_text`` gives it as text)."""

_XLSX_MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_XLSX_REL_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"

# Worksheet XML that calamine reads otherwise than openpyxl: error cells (calamine: blank),
# ISO dates, attributes in single quotes (not searched for these), "12.0" (12 for calamine)
# and escapes such as "_x000D_".
_INEXACT_XML = (b't="e"', b't="d"', b"='")
_FLOAT_INTEGER = re.compile(rb"\.0+</")
_XML_ESCAPE = re.compile(rb"_x[0-9A-Fa-f]{4}_")
_MAX_EXACT = 1e15  # integers of more digits are not exact as float

# Axis-unit guess for spectra: decreasing axes and values above this are wavenumbers (cm-1).
_MAX_NM = 2600.0


# Suggested spectral run (``suggested_roles.spectral_columns``, DATA_MODEL.md §2.5).
# "from" is a Python keyword, hence the functional TypedDict form.
SpectralColumns = TypedDict(
    "SpectralColumns", {"from": str, "to": str, "count": int, "axis_unit": str}
)


class SuggestedRoles(TypedDict):
    """``suggested_roles`` of DATA_MODEL.md §2.5."""

    sample_id: str | None
    group_id: str | None
    y: list[str]
    class_label: str | None
    metadata: list[str]
    spectral_columns: SpectralColumns | None


class ImportWarning(TypedDict):
    """One ``warnings`` item of DATA_MODEL.md §2.5."""

    code: str
    params: dict[str, ErrorParam]


@dataclass(frozen=True, eq=False)
class TableImport:
    """A file read as a table, with suggested roles (DATA_MODEL.md §2.5 step 1).

    Attributes
    ----------
    detected_format : {"csv", "tsv", "xlsx", "jcamp", "spc", "spa", "perkinelmer", "wdf", "opus"}
        Format actually read (``tsv`` when the delimiter was a tab).
    columns : mapping of str to ndarray
        Column name → 1-D array (float64 or text), all of length ``n_rows``,
        in file order. This is the core ``Table`` form (DATA_MODEL.md §4.1).
    suggested_roles : mapping
        ``sample_id``, ``group_id``, ``class_label`` (column name or None),
        ``y``, ``metadata`` (lists of names) and ``spectral_columns``
        (``{"from", "to", "count", "axis_unit"}`` or None), as in §2.5.
    warnings : tuple of mapping
        ``{"code": ..., "params": {...}}`` items.
    needs_interpolation : bool
        True when spectra on different axes were put on their union axis
        (``IMPORT_AXIS_MISMATCH``, DATA_MODEL.md §2.5).
    title_rows : tuple of str
        Title rows above the header that were skipped.
    encoding : str or None
        Encoding a text table was read with; None for other files.
    sheet : str or None
        Excel worksheet that was read; None for other files.
    sheets : tuple of str
        Every worksheet of the Excel file; more than one means that data was left out.
    delimiter : str or None
        Delimiter of a text table; None for runs of whitespace and for other files.
    decimal : {".", ","} or None
        Decimal mark the numbers were read with; None for spectral files.
    orientation : {"rows", "columns"}
        Where the file has its samples. ``columns`` are always one row per sample.
    orientation_reason : str or None
        Why ``columns`` was detected; None for ``rows`` and for a given orientation.
    """

    detected_format: TableFormat
    columns: Mapping[str, NDArray[np.float64] | NDArray[np.str_]]
    suggested_roles: SuggestedRoles
    warnings: tuple[ImportWarning, ...]
    needs_interpolation: bool = False
    title_rows: tuple[str, ...] = ()
    encoding: str | None = None
    sheet: str | None = None
    sheets: tuple[str, ...] = ()
    delimiter: str | None = None
    decimal: Decimal | None = None
    orientation: Literal["rows", "columns"] = "rows"
    orientation_reason: str | None = None

    @property
    def n_rows(self) -> int:
        """Number of data rows (spectra)."""
        return len(next(iter(self.columns.values())))

    @property
    def n_columns(self) -> int:
        """Number of columns."""
        return len(self.columns)


def read_table(
    path: str | Path,
    format_hint: str = "auto",
    *,
    delimiter: str | None = None,
    encoding: str | None = None,
    sheet: str | None = None,
    decimal: Decimal | None = None,
    orientation: Orientation = "auto",
    header_row: int | None = None,
    id_column: str | None = None,
) -> TableImport:
    """Read a CSV/TSV or Excel file and suggest column roles.

    Parameters
    ----------
    path : str or Path
        File to read.
    format_hint : {"auto", "csv", "tsv", "xlsx"}
        ``auto`` chooses by file extension (``.csv``, ``.txt``, ``.dpt``,
        ``.tsv``, ``.tab``, ``.xlsx``, ``.xlsm``).
    delimiter : str, optional
        Delimiter for text files; default: tab for ``tsv``, else sniffed.
    encoding : str, optional
        Python codec name for text files, e.g. ``cp1252``; default: detected.
    sheet : str, optional
        Worksheet of an Excel file (names: ``list_sheets``); default: the first.
    decimal : {".", ","}, optional
        Decimal mark of the numbers written as text; default: detected.
    orientation : {"auto", "rows", "columns"}
        Where the samples are; ``auto`` detects samples in columns (module rules).
    header_row : int, optional
        The header row, 1-based (module rules); default: the first row under the titles.
    id_column : str, optional
        A column that stays text whatever it holds, so ``007`` keeps its zeros.

    Raises
    ------
    VibeChemError
        ``IMPORT_FORMAT_UNKNOWN`` for an unsupported format or extension;
        ``IMPORT_FILE_INVALID`` when the content is not a readable table.
    ValueError
        ``delimiter`` is not one character, ``encoding`` is not a known codec,
        ``header_row`` is below 1, or the file has no worksheet ``sheet``.
    OSError
        The file cannot be opened.
    """
    path = Path(path)
    if delimiter is not None and len(delimiter) != 1:
        raise ValueError(f"delimiter must be one character, got {delimiter!r}")
    if header_row is not None and header_row < 1:
        raise ValueError(f"header_row must be 1 or more, got {header_row}")
    # Step 1: choose the reader from the hint or the extension.
    fmt, delimiter = _choose_format(path, format_hint, delimiter)
    if sheet is not None and fmt != "xlsx":
        raise ValueError("sheet needs an Excel file")
    # Step 2: read the raw cells as text, one list per row.
    # Step 3: header, column types and role suggestions.
    if fmt == "xlsx":
        rows, sheet, sheets = _read_xlsx_rows(path, sheet)
        thousands = True
    else:
        text, encoding = _decode(path.read_bytes(), encoding)
        rows, delimiter = _text_rows(text, delimiter, header_row or 1)
        fmt = "tsv" if delimiter == "\t" else "csv"
        thousands, sheets = delimiter == ",", ()
    table = _build_table(
        fmt,
        rows,
        thousands=thousands,
        decimal=decimal,
        orientation=orientation,
        header_row=header_row,
        id_column=id_column,
        spectroscopic=path.suffix.lower() == ".dpt",  # Bruker's export of one spectrum
    )
    if fmt == "xlsx":
        return replace(table, sheet=sheet, sheets=sheets)
    return replace(table, encoding=encoding, delimiter=delimiter)


def _invalid(reason: str, **params: ErrorParam) -> VibeChemError:
    return VibeChemError(IMPORT_FILE_INVALID, {"reason": reason, **params})


def _choose_format(
    path: Path, format_hint: str, delimiter: str | None
) -> tuple[TableFormat, str | None]:
    if format_hint == "auto":
        ext = path.suffix.lower()
        if ext in _EXCEL_EXTENSIONS:
            return "xlsx", None
        if ext not in _TEXT_EXTENSIONS:
            raise VibeChemError(IMPORT_FORMAT_UNKNOWN, {"format": ext or path.name})
        return "csv", delimiter if delimiter is not None else _TEXT_EXTENSIONS[ext]
    if format_hint == "xlsx":
        return "xlsx", None
    if format_hint == "tsv":
        return "tsv", delimiter if delimiter is not None else "\t"
    if format_hint == "csv":
        return "csv", delimiter
    raise VibeChemError(IMPORT_FORMAT_UNKNOWN, {"format": format_hint})


def _decode(content: bytes, encoding: str | None) -> tuple[str, str]:
    """The text of a file, with ``\\n`` line ends, and the encoding used."""
    if encoding is None:
        encoding = "utf-16" if content.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8"
    try:
        text = content.decode(encoding)
    except UnicodeDecodeError as exc:
        if encoding == "utf-8" and _SHIFT_JIS.search(content):
            return _decode(content, "cp932")
        raise _invalid("encoding") from exc
    except LookupError as exc:
        raise ValueError(f"unknown encoding {encoding!r}") from exc
    if "\0" in text:  # e.g. UTF-16 without a BOM
        raise _invalid("encoding")
    return text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n"), encoding


def _is_comment(line: str, prefixes: tuple[str, ...]) -> bool:
    stripped = line.lstrip()
    return any(stripped.startswith(p) for p in prefixes)


def _text_rows(
    text: str, delimiter: str | None, header_row: int
) -> tuple[list[list[str]], str | None]:
    """Data lines of a text file split into cells; returns the delimiter used, which is
    looked for from line ``header_row`` on.

    Leading ``#`` lines (and ``;`` lines unless ``;`` is the delimiter) are skipped as
    comments; after the first non-comment line, a line starting with ``#`` or ``;`` is kept
    as a data row when it splits into the table's column count and text follows the mark at once
    (the sample ID ``#001``, R44); ``# text`` and single-field comments (e.g. Bruker ``.dpt``)
    are still dropped.
    """
    # Split on line ends only: str.splitlines() would also break at form feeds etc.
    non_blank = [s for s in text.split("\n") if s.strip()]
    if not non_blank:
        return [], delimiter
    if delimiter is None:
        sniff_lines = [s for s in non_blank if not _is_comment(s, ("#", ";"))]
        if not sniff_lines:
            sniff_lines = [s for s in non_blank if not _is_comment(s, ("#",))]
        data = sniff_lines[header_row - 1 :] or sniff_lines
        if data:
            delimiter = _file_delimiter(data[: _MAX_TITLE_LINES + 2])
    prefixes: tuple[str, ...] = ("#",) if delimiter == ";" else ("#", ";")
    # Drop leading comments before the first non-comment line
    first_data = next((i for i, s in enumerate(non_blank) if not _is_comment(s, prefixes)), None)
    if first_data is None:
        return [], delimiter
    tail = non_blank[first_data:]

    def cells(line: str) -> list[str]:
        return line.split() if delimiter is None else next(csv.reader([line], delimiter=delimiter))

    head = [cells(s) for s in tail[: _MAX_TITLE_LINES + 2] if not _is_comment(s, prefixes)]
    # The usual row length, of the later rows in a tie: titles stand above the table
    width = Counter(len(row) for row in reversed(head)).most_common(1)[0][0]

    def is_row(line: str) -> bool:
        after = line.lstrip()[1:2]  # "#001" is a sample ID, "# text" and a lone "#" are not
        named = after.strip() != "" and after != delimiter
        return not _is_comment(line, prefixes) or (named and 1 < width == len(cells(line)))

    kept = [line for line in tail if is_row(line)]
    if delimiter is None:
        return [line.split() for line in kept], None
    # Chunk csv.reader so C-level parsing releases the GIL between slices on large tables.
    out: list[list[str]] = []
    for start in range(0, len(kept), 100):
        out.extend(csv.reader(kept[start : start + 100], delimiter=delimiter))
    return out, delimiter


def _file_delimiter(lines: Sequence[str]) -> str | None:
    """Delimiter of the first line, or of the first line under a title; None = whitespace."""
    first = _sniff_delimiter(lines[0])
    words = {len(line.split()) for line in lines}
    if first is None and len(words) == 1 and words != {1}:
        return None  # a whitespace table, whatever its cells hold
    for i in range(len(lines) - 1):
        delimiter = _sniff_delimiter(lines[i])
        if delimiter is None:
            continue
        # A header has as many cells as the row under it, and each title above it only one.
        split = [next(csv.reader([line], delimiter=delimiter)) for line in lines[: i + 2]]
        if len(split[i]) == len(split[i + 1]) and all(_n_filled(row) == 1 for row in split[:i]):
            return delimiter
    return first


def _sniff_delimiter(line: str) -> str | None:
    """Tab, ``,`` or ``;``: whichever splits the line into most fields; None = whitespace."""
    fields = {d: next(csv.reader([line], delimiter=d)) for d in ("\t", ",", ";")}
    if "," in line:
        # "0,1;0,2", "0,1  0,2" or "1,234.5;2": the commas belong to numbers, no delimiters.
        # Between blanks only the first form: "Sample 2,200.5" is an ID and a value.
        for delimiter, cells in (("\t", fields["\t"]), (";", fields[";"]), (None, line.split())):
            if len(cells) > 1 and all(
                _DECIMAL_COMMA.fullmatch(cell.strip())
                or (delimiter and _n_filled(cells) > 1 and _DECIMAL_POINT.fullmatch(cell.strip()))
                for cell in cells
                if "," in cell
            ):
                return delimiter
    best = max(fields, key=lambda d: len(fields[d]))  # ties: first in order
    return best if len(fields[best]) > 1 else None


def list_sheets(path: str | Path) -> tuple[str, ...]:
    """Worksheet names of an Excel file, in file order (for ``read_table(sheet=...)``).

    Raises
    ------
    VibeChemError
        ``IMPORT_FILE_INVALID`` reason ``corrupt``: not a readable Excel file.
    OSError
        The file cannot be opened.
    """
    path = Path(path)
    with path.open("rb") as file:
        try:
            with zipfile.ZipFile(file) as archive:
                return tuple(_worksheet_parts(archive))
        except Exception:  # noqa: S110, BLE001  (openpyxl decides whether the file is corrupt)
            pass
    with _open_xlsx(path) as workbook:
        return tuple(sheet.title for sheet in workbook.worksheets)


@contextmanager
def _open_xlsx(path: Path) -> Generator[Workbook]:
    """The open workbook; any failure while it is read is ``corrupt``."""
    import openpyxl  # noqa: PLC0415  (lazy: keeps `import vibechem_core` light)

    try:
        # A file object, not the path: openpyxl refuses paths without an Excel extension.
        with path.open("rb") as file:
            with zipfile.ZipFile(file) as archive:
                _check_unpacked_size(archive)
            file.seek(0)
            workbook = openpyxl.load_workbook(
                file, read_only=True, data_only=True, keep_links=False
            )
            try:
                yield workbook
            finally:
                workbook.close()
    except OSError:
        raise
    except Exception as exc:  # untrusted file: any parser failure is "invalid"
        raise _invalid("corrupt") from exc


def _read_xlsx_rows(
    path: Path, name: str | None
) -> tuple[list[list[Cell]], str | None, tuple[str, ...]]:
    """Cells of one worksheet (cached values; formulas are not evaluated).

    Also returns the name of that worksheet and the names of all of them.
    """
    found = None
    with path.open("rb") as file:
        try:
            found = _calamine_rows(file, name)
        except Exception as exc:  # untrusted file: openpyxl decides whether it is corrupt
            # A cell far away from the others: openpyxl would fill the memory with blanks.
            if "Cell limit exceeded" in str(exc):
                raise _invalid("corrupt") from exc
    rows, name, names = found or _openpyxl_rows(path, name)
    if name not in names:
        raise ValueError(f"No sheet {name!r}; the file has: {', '.join(names)}")
    return rows, name, names


def _check_unpacked_size(archive: zipfile.ZipFile) -> None:
    """``ValueError`` for a zip bomb (no entry can give more than its declared size)."""
    size = sum(entry.file_size for entry in archive.infolist())
    if size > MAX_XLSX_BYTES:
        raise ValueError(f"the file unpacks to {size} bytes, more than {MAX_XLSX_BYTES}")


def _worksheet_parts(archive: zipfile.ZipFile) -> dict[str, str]:
    """Name → archive member of every worksheet (not chart sheets), in file order."""
    _check_unpacked_size(archive)
    links = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    members = {
        link.attrib["Id"]: posixpath.normpath(posixpath.join("/xl", link.attrib["Target"]))[1:]
        for link in links
        if link.attrib["Type"].endswith("/worksheet")
    }
    book = ET.fromstring(archive.read("xl/workbook.xml"))
    sheets = [(s.attrib["name"], s.attrib[_XLSX_REL_ID]) for s in book.iter(f"{_XLSX_MAIN}sheet")]
    parts = {name: members[link] for name, link in sheets if link in members}
    for member in parts.values():
        archive.getinfo(member)  # KeyError: a worksheet is missing
    return parts


def _calamine_rows(
    file: BinaryIO, name: str | None
) -> tuple[list[list[Cell]], str, tuple[str, ...]] | None:
    """As ``_read_xlsx_rows``; None or any exception: this file needs openpyxl."""
    from python_calamine import CalamineWorkbook  # noqa: PLC0415  (lazy, as openpyxl)

    with zipfile.ZipFile(file) as archive:
        parts = _worksheet_parts(archive)
        names = tuple(parts)
        if name is None:
            name = names[0]
        if name not in parts:
            return [], name, names
        if not _calamine_is_exact(archive.read(parts[name])):
            return None
        for member in archive.namelist():
            if member.lower().endswith("sharedstrings.xml"):
                strings = archive.read(member)
                if b"<!" in strings or _XML_ESCAPE.search(strings):
                    return None
    file.seek(0)
    with CalamineWorkbook.from_filelike(file) as workbook:  # releases the GIL
        rows = workbook.get_sheet_by_name(name).to_python(skip_empty_area=False)
    cells = [
        [
            v + 0.0  # "-0" is the integer 0
            if type(v) is float and -_MAX_EXACT < v < _MAX_EXACT
            else _calamine_text(v)
            for v in row
        ]
        for row in rows
    ]
    return cells, name, names


def _calamine_is_exact(xml: bytes) -> bool:
    """No cell of the worksheet is of a kind that calamine and openpyxl read differently."""
    start, stop = xml.find(b"sheetData"), xml.rfind(b"sheetData")
    if start < 0 or b"<!" in xml or not xml[-100:].rstrip().endswith(b"worksheet>"):
        return False  # entities, comments or CDATA; or the end is missing
    if any(xml.find(mark, start, stop) >= 0 for mark in _INEXACT_XML):
        return False
    if _FLOAT_INTEGER.search(xml, start, stop) or _XML_ESCAPE.search(xml, start, stop):
        return False
    # "1.2E7" is a float for openpyxl, though it is an integer: look for exponents >= 0.
    # (NumPy, because "E" is also in many cell positions: a regex takes far longer.)
    data = np.frombuffer(xml, dtype=np.uint8)
    e = start + np.flatnonzero((data[start:stop] | 0x20) == ord("e"))
    before, after = data[e - 1], data[e + 1]
    number = ((before >= ord("0")) & (before <= ord("9"))) | (before == ord("."))
    positive = ((after >= ord("0")) & (after <= ord("9"))) | (after == ord("+"))
    return not (number & positive).any()


def _calamine_text(value: object) -> str:
    """A calamine cell as the text ``_cell_text`` gives; ValueError when that is not certain."""
    if isinstance(value, str) and "\r" not in value:
        return value
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, datetime | time):
        # Milliseconds may be rounded differently, and 00:00 also stands for dates before 1900.
        if value.microsecond == 0 and value != time(0):
            return value.isoformat()
    elif isinstance(value, date):
        return f"{value.isoformat()}T00:00:00"
    raise ValueError(f"cell {value!r} needs openpyxl")


def _openpyxl_rows(path: Path, name: str | None) -> tuple[list[list[Cell]], str, tuple[str, ...]]:
    """As ``_read_xlsx_rows``, for every file; all cells are text."""
    rows: list[list[Cell]] = []
    with _open_xlsx(path) as workbook:
        names = tuple(sheet.title for sheet in workbook.worksheets)
        if name is None:
            name = names[0]
        if name in names:
            sheet = workbook.worksheets[names.index(name)]
            sheet.reset_dimensions()  # do not trust the stored sheet size (may be stale)
            rows = [[_cell_text(v) for v in row] for row in sheet.iter_rows(values_only=True)]
    # Without a trusted size, rows end at their last stored cell: pad them.
    width = max((len(row) for row in rows), default=0)
    return [row + [""] * (width - len(row)) for row in rows], name, names


def _cell_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return repr(value)  # round-trips exactly
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    return str(value)


def _text(cell: Cell) -> str:
    """A cell as stripped text; numbers as Excel stores them (12, not 12.0)."""
    if isinstance(cell, str):
        return cell.strip()
    return str(int(cell)) if cell.is_integer() else repr(cell)


def _to_number(cell: Cell) -> float | None:
    """A cell as float: empty or a missing-value word → NaN, not a finite number → None."""
    if not isinstance(cell, str):
        return cell
    cell = cell.strip()
    if cell.lower() in _NO_VALUE:
        return math.nan
    if "_" in cell:  # float() accepts "1_000"; a table cell with "_" is text
        return None
    try:
        value = float(cell)
    except ValueError:
        return None
    return None if math.isinf(value) else value


def _numbers(cells: Sequence[Cell]) -> tuple[NDArray[np.float64], int]:
    """``_to_number`` of every cell, None as NaN; and how many are None."""
    try:
        # float() of every cell, in C. It also reads "1_000" and "inf": see _to_number.
        values = np.array(cells, dtype=np.float64)
        if not (_contains(cells, "_") or np.isinf(values).any()):
            return values, 0
    except ValueError:  # an empty cell or text
        pass
    parsed = [_to_number(cell) for cell in cells]
    values = np.array([math.nan if v is None else v for v in parsed], dtype=np.float64)
    return values, parsed.count(None)


def _contains(cells: Sequence[Cell], character: str) -> bool:
    return character in "".join([cell for cell in cells if isinstance(cell, str)])


def _finite_number(cell: Cell) -> float | None:
    value = _to_number(cell)
    return None if value is None or math.isnan(value) else value


def _n_filled(row: Iterable[Cell]) -> int:
    return sum(_is_filled(cell) for cell in row)


def _is_filled(cell: Cell) -> bool:
    return bool(cell.strip()) if isinstance(cell, str) else True


def _split_titles(rows: Sequence[Sequence[Cell]]) -> tuple[list[str], Sequence[Sequence[Cell]]]:
    """Leading rows with one text cell above a row with several cells, and the other rows."""
    n = next((i for i, row in enumerate(rows) if _n_filled(row) > 1), len(rows))
    if n == 0 or len(rows) - n < 2:  # no header and data under them: not titles
        return [], rows
    titles = [next(_text(cell) for cell in row if _is_filled(cell)) for row in rows[:n]]
    # ",fat" and "sample," are headers with one name; a number is data.
    if _n_filled(rows[n]) == 2 and any(not _is_filled(row[0]) for row in rows[:n]):
        return [], rows
    if any(_finite_number(s) is not None or _normalised(s) in _KNOWN_NAMES for s in titles):
        return [], rows
    return titles, rows[n:]


def _decimal_points(
    parts: Sequence[Sequence[Sequence[Cell]]], *, thousands: bool, decimal: Decimal | None
) -> list[tuple[Sequence[Sequence[Cell]], Decimal]]:
    """Each part of the table (its first row, the rows under it) with its numbers as ``float``
    reads them, without thousands separators and with a decimal point (the part itself if they
    all are), and the decimal mark it had. A given ``decimal`` mark is not questioned.

    ``1,234`` is 1.234 or 1234. A number with both marks, ``1,234.5`` or ``1.234,5``, settles it,
    also from the other part, unless a number like ``0,987`` in the same part speaks against
    it: a missing value is better than a wrong one. ``thousands``: alone, it may be 1234 here.
    """
    with_commas = [[row for row in rows if _contains(row, ",")] for rows in parts]
    if decimal != "," and not any(with_commas):
        return [(rows, ".") for rows in parts]
    commas = [_matching(rows, _DECIMAL_COMMA, ",") for rows in with_commas]
    points = [_matching(rows, _DECIMAL_POINT, ",") for rows in with_commas]
    grouping = {",": any(points), ".": any("." in cell for found in commas for cell in found)}
    out: list[tuple[Sequence[Sequence[Cell]], Decimal]] = []
    for rows, comma_rows, comma, point in zip(parts, with_commas, commas, points, strict=True):
        clear_comma = any("." not in c and not _THOUSANDS.fullmatch(c.strip()) for c in comma)
        clear_point, plain_point = (
            _plain_points(rows) if comma or decimal == "," else (False, False)
        )
        mark: Decimal
        if decimal is not None:
            mark = decimal
        elif clear_point or (plain_point and not any("." in c for c in comma)):
            mark = "."
        elif clear_comma or any("." in c for c in comma):
            mark = ","
        elif point or not comma or thousands or grouping[","]:
            mark = "."
        else:
            mark = ","
        found = comma if mark == "," else point
        separator = "." if mark == "," else ","
        if grouping[separator] and not (clear_point if mark == "," else clear_comma):
            grouped = rows if mark == "," else comma_rows
            found = found | _matching(grouped, _GROUPED[separator], separator)
        out.append((_with_points(rows, found, separator) if found else rows, mark))
    return out


def _plain_points(rows: Sequence[Sequence[Cell]]) -> tuple[bool, bool]:
    """Whether a number has a point that must be its decimal mark (``0.987``), and whether one
    has a point at all (``1.234`` may be 1234)."""
    plain = False
    for row in rows:
        for cell in row:
            text = _text(cell)
            if "." in text and "," not in text and _DECIMAL_POINT.fullmatch(text):
                plain = True
                if not (isinstance(cell, str) and _GROUPED["."].fullmatch(text)):
                    return True, True
    return False, plain


def _with_points(
    rows: Sequence[Sequence[Cell]], found: set[str], separator: str
) -> list[list[Cell]]:
    """``rows`` with the cells in ``found`` as ``float`` reads them."""
    return [
        [
            cell.replace(separator, "").replace(",", ".")
            if isinstance(cell, str) and cell in found
            else cell
            for cell in row
        ]
        for row in rows
    ]


def _matching(rows: Sequence[Sequence[Cell]], pattern: re.Pattern[str], mark: str) -> set[str]:
    """The text cells with a ``mark`` that are all ``pattern``."""
    return {
        cell
        for row in rows
        for cell in row
        if isinstance(cell, str) and mark in cell and pattern.fullmatch(cell.strip())
    }


def _build_table(
    fmt: TableFormat,
    rows: Sequence[Sequence[Cell]],
    *,
    thousands: bool,
    decimal: Decimal | None,
    orientation: Orientation,
    header_row: int | None,
    id_column: str | None,
    spectroscopic: bool,
) -> TableImport:
    rows = [row for row in rows if any(map(_is_filled, row))]
    if header_row is None:
        titles, rows = _split_titles(rows)
    else:
        above, rows = rows[: header_row - 1], rows[header_row - 1 :]
        titles = [" ".join(_text(cell) for cell in row if _is_filled(cell)) for row in above]
    if not rows:
        raise _invalid("empty")
    width = len(rows[0])
    for number, row in enumerate(rows, start=1 + len(titles)):
        if len(row) != width:
            raise _invalid("row_length", row=number, expected=width, found=len(row))
    # Numbers are parsed from ``points``; ``rows`` keeps IDs and other text as written.
    converted = _decimal_points((rows[:1], rows[1:]), thousands=thousands, decimal=decimal)
    if decimal is None:
        decimal = "," if any(mark == "," for _, mark in converted) else "."
    points = [row for part, _ in converted for row in part]

    # Step 3a: headerless numeric file → first column is the axis, columns are spectra.
    headerless = (
        header_row is None
        and orientation != "rows"
        and _is_headerless(points, any_shape=orientation == "columns")
    )
    in_columns = (
        headerless
        or orientation == "columns"
        or (orientation == "auto" and _samples_in_columns(points, id_column))
    )
    axis_cell = ""  # the corner of a table with samples in columns names its axis
    if in_columns and not headerless:
        axis_cell = _text(rows[0][0])
        rows, points = _turned_round(rows, points)
        width = len(rows[0])
    if headerless:
        if width < 2:
            raise _invalid("no_spectra")
        header = [_text(row[0]) for row in points]
    else:
        if len(rows) < 2:
            raise _invalid("empty")
        if header_row is None and not in_columns and _is_sample_row(points):
            raise _invalid("axis", row=1 + len(titles))
        # An empty header cell over an empty column (e.g. a trailing delimiter) is dropped.
        keep = [
            i
            for i, cell in enumerate(rows[0])
            if _is_filled(cell) or any(_is_filled(row[i]) for row in rows)
        ]
        header = [_text(points[0][i]) or f"column_{i + 1}" for i in keep]
        if len(keep) < width:
            rows = [[row[i] for i in keep] for row in rows]
            points = [[row[i] for i in keep] for row in points]
        thousands_names = [name for name in header if _THOUSANDS.fullmatch(name)]
        if len(thousands_names) > 1:  # "1,000": a wavelength of 1000 or of 1.0
            raise _invalid("axis", column=thousands_names[0])
    counts = Counter(header)
    duplicates = [name for name in header if counts[name] > 1]
    if duplicates:
        raise _invalid("duplicate_column", column=duplicates[0])

    # Step 3b: spectral run, column types, roles and warnings.
    spectral = _spectral_run(header)
    warnings = _axis_order_warnings(header, spectral)
    # Spectra are parsed row by row into one matrix: a list per column would take far longer.
    if headerless:  # every column is spectral, and a row of the file holds one of them
        parsed = [_numbers(row[1:]) for row in points]
        matrix = np.stack([values for values, _ in parsed], axis=1)
    else:
        parsed = [_numbers(row[spectral.start : spectral.stop]) for row in points[1:]]
        matrix = np.stack([values for values, _ in parsed])
    n_text = sum(n for _, n in parsed)
    missing = np.isnan(matrix)
    n_bad = int(missing.sum())
    bad_column = header[spectral[int(missing.any(axis=0).argmax())]] if n_bad else None
    if n_bad and (n_bad == matrix.size or n_text > matrix.size - n_bad):
        raise _invalid("no_spectra", column=bad_column, count=n_bad)
    columns: dict[str, NDArray[np.float64] | NDArray[np.str_]] = {}
    for i, name in enumerate(header):
        if i in spectral:
            columns[name] = matrix[:, i - spectral.start].copy()
        elif name == id_column:
            columns[name] = np.array([_text(row[i]) for row in rows[1:]], dtype=np.str_)
        else:
            columns[name] = _typed_column([r[i] for r in rows[1:]], [r[i] for r in points[1:]])
    roles = _suggest_roles(
        header, spectral, columns, axis_cell=axis_cell, spectroscopic=spectroscopic
    )
    sample_id = roles["sample_id"]
    if isinstance(sample_id, str):
        i = header.index(sample_id)
        ids = [_text(row[i]) for row in rows[1:]]
        columns[sample_id] = np.array(ids, dtype=np.str_)
        warnings.extend(_duplicate_id_warnings(ids))
    if n_bad:
        warnings.append(_warning(IMPORT_NON_NUMERIC_VALUES, count=n_bad, column=bad_column))
    for array in columns.values():
        array.flags.writeable = False
    return TableImport(
        detected_format=fmt,
        columns=MappingProxyType(columns),
        suggested_roles=roles,
        warnings=tuple(warnings),
        title_rows=tuple(titles),
        decimal=decimal,
        orientation="columns" if in_columns else "rows",
        orientation_reason=(
            MONOTONIC_FIRST_COLUMN if in_columns and orientation == "auto" else None
        ),
    )


def _samples_in_columns(rows: Sequence[Sequence[Cell]], id_column: str | None) -> bool:
    """The first column is an axis and every further column one sample (module rules)."""
    header, body = [_text(cell) for cell in rows[0]], rows[1:]
    if len(body) < _MIN_AXIS_ROWS or _spectral_run(header):
        return False
    if header[0] and not _AXIS_LABEL.fullmatch(header[0].lower()):
        return False  # sample numbers or a lab value, in order by chance
    if any(_normalised(name) in _KNOWN_NAMES for name in header):
        return False
    if id_column in [name or f"column_{i + 1}" for i, name in enumerate(header)]:
        return False
    first, n_text = _numbers([row[0] for row in body])
    if n_text or not _strictly_monotonic(first):
        return False
    if first[0] in (0.0, 1.0) and (np.diff(first) == 1.0).all():
        return False  # row numbers
    found = False
    for i in range(1, len(header)):
        cells = [row[i] for row in body]
        if not header[i] and not any(map(_is_filled, cells)):
            continue  # a trailing delimiter
        values, n_text = _numbers(cells)
        if n_text or np.isnan(values).all():
            return False
        found = True
    return found


def _turned_round(
    rows: Sequence[Sequence[Cell]], points: Sequence[Sequence[Cell]]
) -> tuple[list[list[Cell]], list[list[Cell]]]:
    """Both tables with rows and columns exchanged, without empty columns. The corner cell
    names the axis, not the samples, so their column is called ``sample``."""
    keep = [i for i in range(len(rows[0])) if i == 0 or any(_is_filled(row[i]) for row in rows)]
    turned = ([[row[i] for row in rows] for i in keep], [[row[i] for row in points] for i in keep])
    for table in turned:
        if _normalised(_text(table[0][0])) not in _SAMPLE_ID_NAMES:
            table[0][0] = "sample"
    return turned


def _is_sample_row(rows: Sequence[Sequence[Cell]]) -> bool:
    """The first row is a sample, not a header: the file does not name its columns.

    True when no cell is a known column name, at least two cells are numbers, and

    - a text cell has the pattern of every cell under it (``S1`` over ``S2``, ``S3``); or
    - all cells are numbers, and the first column counts up by one (row numbers) or the
      table has two columns, the first about as large in every row (one spectrum, its
      axis not in order); or
    - the numbers have decimals and each is about as large as the values under it:
      absorbances are, wavelengths are not.
    """
    first, body = [_text(cell) for cell in rows[0]], rows[1:]
    numbers = {i: v for i, cell in enumerate(first) if (v := _finite_number(cell)) is not None}
    if len(numbers) < 2 or any(_normalised(cell) in _KNOWN_NAMES for cell in first):
        return False
    for i, cell in enumerate(first):
        if i not in numbers and _DIGITS.search(cell):
            under = {_DIGITS.sub("0", _text(row[i])) for row in body}
            if under == {_DIGITS.sub("0", cell)}:
                return True

    def like_values_under(i: int) -> bool:
        sizes = [abs(v) for row in body if (v := _finite_number(row[i])) is not None]
        return bool(sizes) and min(sizes) / 2 <= abs(numbers[i]) <= max(sizes) * 2

    if len(numbers) == len(first) and len(rows) > 2:
        if len(first) == 2 and like_values_under(0):
            return True
        column = [_finite_number(row[0]) for row in rows]
        if all(a is not None and b is not None and b - a == 1 for a, b in pairwise(column)):
            return True
    # A long strictly monotonic numeric header run (e.g. Raman cm-1 over counts or um over A)
    # is a real spectral axis, never an unlabelled sample row.
    if _has_long_monotonic_run(first, min_length=10):
        return False
    has_decimals = not all(value.is_integer() for value in numbers.values())
    return has_decimals and all(like_values_under(i) for i in numbers)


def _has_long_monotonic_run(header: Sequence[str], *, min_length: int) -> bool:
    """True when ``header`` holds at least ``min_length`` adjacent strictly ordered numbers."""
    run = 0
    direction = 0.0
    previous: float | None = None
    for cell in header:
        value = _finite_number(cell)
        if value is None:
            run, direction, previous = 0, 0.0, None
            continue
        if previous is None:
            run, direction, previous = 1, 0.0, value
            continue
        step = float(np.sign(value - previous))
        if step == 0.0:
            run, direction, previous = 1, 0.0, value
        elif direction in (0.0, step):
            run += 1
            direction = step
            previous = value
            if run >= min_length:
                return True
        else:
            run, direction, previous = 2, step, value
    return False


def _axis_order_warnings(header: Sequence[str], spectral: range) -> list[ImportWarning]:
    """Refuse shuffled numeric headers; warn where they may be two separate runs."""
    values = [_finite_number(name) for name in header]
    breaks: list[int] = []  # columns that do not follow the order of the numbers before them
    n_block = 0  # breaks in this block of adjacent numbers
    direction = 0.0
    for i in range(1, len(values)):
        value, previous = values[i], values[i - 1]
        if value is None or previous is None:
            n_block, direction = 0, 0.0
            continue
        step = float(np.sign(value - previous))
        if step in (0.0, -direction):
            breaks.append(i)
            n_block += 1
            if n_block > 1 or None not in values:
                raise _invalid("axis", column=header[breaks[-n_block]])
        direction = step
    if spectral:
        start, stop = spectral.start, spectral.stop  # grown to the whole block of numbers
        while start > 0 and values[start - 1] is not None:
            start -= 1
        while stop < len(values) and values[stop] is not None:
            stop += 1
        run = [v for i in spectral if (v := values[i]) is not None]
        beside = [
            v for i in range(start, stop) if i not in spectral and (v := values[i]) is not None
        ]
        if beside and all(min(run) <= v <= max(run) for v in beside):
            raise _invalid("axis", column=next(header[i] for i in breaks if start < i < stop))
    return [_warning(IMPORT_FILE_INVALID, reason="axis", column=header[i]) for i in breaks]


def _is_headerless(rows: Sequence[Sequence[Cell]], *, any_shape: bool = False) -> bool:
    """All-numeric first row and first column, a monotonic first column, more rows than columns
    (or ``any_shape``, when the samples are known to be in columns)."""
    if any(_finite_number(cell) is None for cell in rows[0]):
        return False
    if len(rows) == 1:
        return len(rows[0]) == 1  # a lone number: headerless, then "no_spectra"
    if len(rows) <= len(rows[0]) and not any_shape:
        return False  # wide: a numeric header row over spectra
    axis = [_finite_number(row[0]) for row in rows]
    values = [v for v in axis if v is not None]
    if len(values) != len(axis):
        return False
    steps = {math.copysign(1.0, b - a) if b != a else 0.0 for a, b in pairwise(values)}
    return steps in ({1.0}, {-1.0})


def _warning(code: str, **params: ErrorParam) -> ImportWarning:
    return {"code": code, "params": params}


def _duplicate_id_warnings(ids: Iterable[str]) -> list[ImportWarning]:
    repeated = sum(n > 1 for i, n in Counter(ids).items() if i)  # "" = missing
    return [_warning(IMPORT_DUPLICATE_SAMPLE_IDS, count=repeated)] if repeated else []


def _typed_column(
    cells: Sequence[Cell], numbers: Sequence[Cell]
) -> NDArray[np.float64] | NDArray[np.str_]:
    """``numbers`` (the cells with decimal points) as float64, else ``cells`` as text."""
    values, n_text = _numbers(numbers)
    if n_text or all(_text(cell).lower() in _NO_VALUE for cell in cells):
        return np.array([_text(c) for c in cells], dtype=np.str_)
    return values


def _spectral_run(header: Sequence[str]) -> range:
    """Indices of the longest run (≥ 2) of monotonic numeric headers; empty if none."""
    best = range(0)
    start = 0
    while start < len(header):
        if _finite_number(header[start]) is None:
            start += 1
            continue
        stop, direction, turned = start + 1, 0.0, False
        while stop < len(header):
            value = _finite_number(header[stop])
            previous = _finite_number(header[stop - 1])
            if value is None or previous is None or value == previous:
                break
            step = math.copysign(1.0, value - previous)
            if direction and step != direction:
                turned = True
                break
            direction = step
            stop += 1
        if stop - start >= 2 and stop - start > len(best):
            best = range(start, stop)
        # A run that ended by turning round shares its last column with the next run.
        start = stop - 1 if turned else stop
    return best


def _normalised(name: str) -> str:
    return name.lower().replace(" ", "").replace("_", "").replace("-", "")


def _cue_unit(cell: str, *, is_axis_cell: bool) -> str | None:
    """The axis unit a header cell states (module rules), or None."""
    label = cell.strip().lower()
    for named, pattern in _NAMED_AXES + (_FIRST_CELL_AXES if is_axis_cell else ()):
        if pattern.fullmatch(label):
            return named
    word = _SPECTRAL_WORD.search(label)
    if not (word or _AXIS_LABEL.fullmatch(label)):
        return None
    unit = next((unit for unit, pattern in _UNIT_CUES if pattern.search(cell)), None)
    names = set(re.findall(r"[a-z]+", label))
    if unit == "cm-1":
        return "raman_cm-1" if "raman" in label or "shift" in names else unit
    if unit is not None:
        return unit
    if "raman" in label:
        return "raman_cm-1"
    if word:
        return "nm" if word.group().endswith("length") else "cm-1"
    if "wn" in names:
        return "cm-1"
    # "shift" alone is a Raman shift over an axis, but a work shift as a column name.
    return "raman_cm-1" if is_axis_cell and "shift" in names else None


_NAMED_FEATURE_COL = re.compile(
    r"^(feature|var|variable|x|f|v|col|column|band|channel|sensor|attr|dim)[\s_-]*(\d+)$",
    re.IGNORECASE,
)


def _named_feature_run(header: Sequence[str], columns: Mapping[str, np.ndarray]) -> range:
    """Longest contiguous run (≥ 2) of numbered numeric feature columns (e.g. ``Feature 1..24``)."""
    best = range(0)
    start = 0
    while start < len(header):
        m0 = _NAMED_FEATURE_COL.fullmatch(header[start].strip())
        if m0 is None or columns[header[start]].dtype.kind != "f":
            start += 1
            continue
        prefix = m0.group(1).lower()
        prev_num = int(m0.group(2))
        stop = start + 1
        while stop < len(header):
            m = _NAMED_FEATURE_COL.fullmatch(header[stop].strip())
            if m is None or m.group(1).lower() != prefix or columns[header[stop]].dtype.kind != "f":
                break
            num = int(m.group(2))
            if num <= prev_num:
                break
            prev_num = num
            stop += 1
        if stop - start >= 2 and stop - start > len(best):
            best = range(start, stop)
        start = stop
    return best


def _suggest_roles(
    header: Sequence[str],
    spectral: range,
    columns: Mapping[str, np.ndarray],
    *,
    axis_cell: str = "",
    spectroscopic: bool = False,
) -> SuggestedRoles:
    if not spectral:
        spectral = _named_feature_run(header, columns)
    other = [name for i, name in enumerate(header) if i not in spectral]
    texts = [name for name in other if columns[name].dtype.kind == "U"]

    # Step 3c: names first; else the first text column with unique, non-empty values.
    sample_id = next((n for n in other if _normalised(n) in _SAMPLE_ID_NAMES), None) or next(
        (n for n in texts if all(columns[n]) and len(set(columns[n])) == len(columns[n])), None
    )
    group_id = next((n for n in other if n != sample_id and _normalised(n) in _GROUP_NAMES), None)
    class_label = next(
        (n for n in texts if n != sample_id and _normalised(n) in _CLASS_NAMES), None
    )
    taken = {sample_id, group_id, class_label}
    y = [n for n in other if n not in taken and columns[n].dtype.kind == "f"]
    metadata = [n for n in other if n not in taken and columns[n].dtype.kind == "U"]

    spectral_columns: SpectralColumns | None = None
    if spectral:
        names = [header[i] for i in spectral]
        cues = [_cue_unit(axis_cell, is_axis_cell=True)]
        cues += [_cue_unit(name, is_axis_cell=False) for name in other]
        unit = next((cue for cue in cues if cue is not None), None)
        if unit is None and spectroscopic:
            values = [float(n) for n in names]
            decreasing = values[1] < values[0]
            unit = "cm-1" if decreasing or max(values) > _MAX_NM else "nm"
        spectral_columns = {
            "from": names[0],
            "to": names[-1],
            "count": len(names),
            "axis_unit": unit or "index",
        }
    return {
        "sample_id": sample_id,
        "group_id": group_id,
        "y": y,
        "class_label": class_label,
        "metadata": metadata,
        "spectral_columns": spectral_columns,
    }


def spectra_import(
    fmt: TableFormat,
    spectra: Sequence[tuple[ArrayLike, ArrayLike]],
    axis_unit: str | None,
    text_columns: Mapping[str, Sequence[str]] | None = None,
) -> TableImport:
    """Spectra read from a spectral file (JCAMP-DX, SPC) as a ``TableImport``.

    One row per spectrum ``(x, y)``: the text columns first, then one float64
    column per axis value, named ``repr(float(value))``. Spectra on different
    axes are put on the union axis (in the direction of the first spectrum),
    missing points NaN, with an ``IMPORT_AXIS_MISMATCH`` warning and
    ``needs_interpolation``. Non-finite intensities become NaN
    (``IMPORT_NON_NUMERIC_VALUES``). ``axis_unit`` None → guessed from the values.

    Raises
    ------
    VibeChemError
        ``IMPORT_FILE_INVALID``: ``empty`` (no spectrum, or one with fewer than
        2 points), ``corrupt`` (x and y lengths differ), ``axis`` (x not finite
        and strictly monotonic).
    """
    # Step 1: check every spectrum; non-finite intensities become NaN.
    if not spectra:
        raise _invalid("empty")
    axes: list[NDArray[np.float64]] = []
    values: list[NDArray[np.float64]] = []
    bad_x: list[float] = []
    for x_in, y_in in spectra:
        x = np.asarray(x_in, dtype=np.float64)
        y = np.asarray(y_in, dtype=np.float64)
        if x.ndim != 1 or x.shape != y.shape:
            raise _invalid("corrupt")
        if len(x) < 2:
            raise _invalid("empty")
        if not _strictly_monotonic(x):
            raise _invalid("axis")
        finite = np.isfinite(y)
        bad_x.extend(x[np.logical_not(finite)].tolist())
        axes.append(x)
        values.append(np.where(finite, y, np.nan))
    # Step 2: common axis, one row per spectrum.
    axis, n_axes = _union_axis(axes)
    names = [repr(v) for v in axis.tolist()]
    rows = [_on_axis(axis, x, y) for x, y in zip(axes, values, strict=True)]
    matrix = np.stack(rows)
    warnings: list[ImportWarning] = []
    if bad_x:
        position = {v: i for i, v in enumerate(axis.tolist())}
        column = names[min(position[v] for v in bad_x)]
        warnings.append(_warning(IMPORT_NON_NUMERIC_VALUES, count=len(bad_x), column=column))
    # Step 3: columns, roles and warnings.
    columns: dict[str, NDArray[np.float64] | NDArray[np.str_]] = {
        name: np.array(cells, dtype=np.str_) for name, cells in (text_columns or {}).items()
    }
    n_text = len(columns)
    for i, name in enumerate(names):
        columns[name] = matrix[:, i].copy()
    header = list(columns)
    roles = _suggest_roles(header, range(n_text, len(header)), columns, spectroscopic=True)
    if axis_unit is not None and roles["spectral_columns"] is not None:
        roles["spectral_columns"]["axis_unit"] = axis_unit
    sample_id = roles["sample_id"]
    if isinstance(sample_id, str):
        warnings.extend(_duplicate_id_warnings(columns[sample_id].tolist()))
    if n_axes > 1:
        warnings.append(_warning(IMPORT_AXIS_MISMATCH, axes=n_axes))
    for array in columns.values():
        array.flags.writeable = False
    return TableImport(
        detected_format=fmt,
        columns=MappingProxyType(columns),
        suggested_roles=roles,
        warnings=tuple(warnings),
        needs_interpolation=n_axes > 1,
    )


def _strictly_monotonic(x: NDArray[np.float64]) -> bool:
    steps = np.diff(x)
    return bool(np.isfinite(x).all() and ((steps > 0).all() or (steps < 0).all()))


def _union_axis(axes: Sequence[NDArray[np.float64]]) -> tuple[NDArray[np.float64], int]:
    """Union of strictly monotonic axes, ordered like the first; and the number of distinct axes.

    Empty axes (a file without spectral columns) are left out; an axis and its
    reverse are the same axis.
    """
    distinct: list[NDArray[np.float64]] = []
    for axis in axes:
        if len(axis) and not any(
            np.array_equal(axis, seen) or np.array_equal(axis[::-1], seen) for seen in distinct
        ):
            distinct.append(axis)
    if not distinct:
        return np.empty(0), 1
    if len(distinct) == 1:
        return distinct[0], 1
    union = np.unique(np.concatenate(distinct))
    first = next((a for a in axes if len(a) >= 2), union)
    return (union[::-1] if first[0] > first[-1] else union), len(distinct)


def _on_axis(
    axis: NDArray[np.float64], x: NDArray[np.float64], y: NDArray[np.float64]
) -> NDArray[np.float64]:
    """``y`` placed on ``axis``, which contains every value of ``x``; other points NaN."""
    if np.array_equal(axis, x):
        return y.copy()
    descending = len(axis) >= 2 and axis[0] > axis[-1]
    index = np.searchsorted(axis[::-1] if descending else axis, x)
    row = np.full(len(axis), np.nan)
    row[len(axis) - 1 - index if descending else index] = y
    return row
