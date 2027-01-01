# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage2_7_fast_io.py
"""Stage 2.7 fast Excel and CSV import (``vibechem_core.io.table``).

The fast paths must change nothing but the time: every workbook here is read by
python-calamine and by openpyxl (the reader before Stage 2.7), and both results must be
the same to the last bit. Workbooks are written as raw XML, so that a cell holds exactly
what Excel or another program stores.
"""

from __future__ import annotations

import csv
import io
import time
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

import numpy as np
import pytest

from vibechem_core.errors import VibeChemError
from vibechem_core.io import TableImport, list_sheets, read_table, table

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE = "http://schemas.openxmlformats.org/package/2006"
TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml"
STYLES = (
    f'<styleSheet xmlns="{MAIN}"><numFmts count="1">'
    '<numFmt numFmtId="164" formatCode="0.00&quot; mol/day&quot;"/></numFmts>'
    "<fonts><font/></fonts><fills><fill><patternFill/></fill></fills><borders><border/></borders>"
    "<cellStyleXfs><xf/></cellStyleXfs><cellXfs>"
    + "".join(f'<xf numFmtId="{i}"/>' for i in (0, 14, 22, 21, 46, 164))
    + '</cellXfs><cellStyles><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    "</styleSheet>"
)
DATE, DATE_TIME, TIME, DURATION, UNIT = 1, 2, 3, 4, 5  # style numbers in STYLES


def workbook(
    path: Path, sheets: dict[str, str], strings: str = "", *, chart_first: bool = False
) -> Path:
    """An Excel file with the given ``<sheetData>`` content per worksheet."""
    parts = [(name, f"worksheets/sheet{i}.xml", "worksheet") for i, name in enumerate(sheets)]
    if chart_first:
        parts.insert(0, ("Chart", "chartsheets/sheet1.xml", "chartsheet"))
    types = "".join(
        f'<Override PartName="/xl/{part}" ContentType="{TYPE}.{kind}+xml"/>'
        for _, part, kind in parts
    )
    ids = "".join(
        f'<sheet name="{name}" sheetId="{i}" r:id="r{i}"/>'
        for i, (name, _, _) in enumerate(parts, 1)
    )
    links = "".join(
        f'<Relationship Id="r{i}" Type="{REL}/{kind}" Target="{part}"/>'
        for i, (_, part, kind) in enumerate(parts, 1)
    )
    members = {
        "[Content_Types].xml": f'<Types xmlns="{PACKAGE}/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f'<Override PartName="/xl/workbook.xml" ContentType="{TYPE}.sheet.main+xml"/>'
        f'<Override PartName="/xl/styles.xml" ContentType="{TYPE}.styles+xml"/>'
        f'<Override PartName="/xl/sharedStrings.xml" ContentType="{TYPE}.sharedStrings+xml"/>'
        f"{types}</Types>",
        "_rels/.rels": f'<Relationships xmlns="{PACKAGE}/relationships"><Relationship Id="r1" '
        f'Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/workbook.xml": f'<workbook xmlns="{MAIN}" xmlns:r="{REL}"><sheets>{ids}</sheets></workbook>',
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{PACKAGE}/relationships">{links}'
        f'<Relationship Id="s1" Type="{REL}/styles" Target="styles.xml"/>'
        f'<Relationship Id="s2" Type="{REL}/sharedStrings" Target="sharedStrings.xml"/>'
        "</Relationships>",
        "xl/styles.xml": STYLES,
        "xl/sharedStrings.xml": f'<sst xmlns="{MAIN}">{strings}</sst>',
    }
    if chart_first:
        members["xl/chartsheets/sheet1.xml"] = (
            f'<chartsheet xmlns="{MAIN}"><sheetViews><sheetView workbookViewId="0"/></sheetViews>'
            "</chartsheet>"
        )
        members["xl/chartsheets/_rels/sheet1.xml.rels"] = (
            f'<Relationships xmlns="{PACKAGE}/relationships"/>'
        )
    for i, data in enumerate(sheets.values()):
        members[f"xl/worksheets/sheet{i}.xml"] = (
            data
            if data.startswith("<") and "worksheet" in data
            else f'<worksheet xmlns="{MAIN}"><sheetData>{data}</sheetData></worksheet>'
        )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for name, text in members.items():
            archive.writestr(name, text)
    return path


def column_letters(i: int) -> str:
    letters = ""
    while i >= 0:
        letters, i = chr(65 + i % 26) + letters, i // 26 - 1
    return letters


def cell(value: object, style: int = 0) -> str:
    """One cell without its position; a str that starts with ``<`` is raw XML."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return f' t="b"><v>{int(value)}</v></c>'
    if isinstance(value, str):
        return (
            value
            if value.startswith(" ")
            else f' t="inlineStr"><is><t>{escape(value)}</t></is></c>'
        )
    return f' s="{style}"><v>{value:.16g}</v></c>'


def grid(*rows: list[object]) -> str:
    """``<sheetData>`` content; None is a blank cell."""
    letters = [column_letters(i) for i in range(max(len(row) for row in rows))]
    return "".join(
        f'<row r="{r}">'
        + "".join(f'<c r="{letters[i]}{r}"{cell(v)}' for i, v in enumerate(row) if v is not None)
        + "</row>"
        for r, row in enumerate(rows, 1)
    )


def number(text: str, style: int = 0) -> str:
    """A numeric cell stored as exactly ``text``."""
    return f' s="{style}"><v>{text}</v></c>'


def outcome(path: Path, **options: Any) -> dict[str, object]:
    """Everything ``read_table`` says about a file, floats as bytes; or its error."""
    try:
        result = read_table(path, **options)
    except VibeChemError as err:
        return {"code": err.code, "params": dict(err.params)}
    return everything(result)


def everything(result: TableImport) -> dict[str, object]:
    return {
        "columns": [
            (
                name,
                str(a.dtype),
                a.tolist() if a.dtype.kind == "U" else a.tobytes(),
                a.flags.writeable,
            )
            for name, a in result.columns.items()
        ],
        "roles": result.suggested_roles,
        "warnings": result.warnings,
        "titles": result.title_rows,
        "sheet": (result.sheet, result.sheets, result.detected_format, result.encoding),
    }


@pytest.fixture
def both(monkeypatch: pytest.MonkeyPatch) -> Callable[..., dict[str, object]]:
    """Read a workbook the fast way and with openpyxl; check that both agree.

    ``fast``: python-calamine alone must have read the file (True) or left it to
    openpyxl (False).
    """

    def read(path: Path, *, fast: bool, **options: Any) -> dict[str, object]:
        opened: list[Path] = []
        original = table._open_xlsx  # pyright: ignore[reportPrivateUsage]

        def spy(file: Path) -> Any:
            opened.append(file)
            return original(file)

        def refuse(*_: object) -> None:
            raise ValueError("fast path switched off")

        with monkeypatch.context() as patch:
            patch.setattr(table, "_open_xlsx", spy)
            result = outcome(path, **options)
            assert (not opened) is fast
            patch.setattr(table, "_calamine_rows", refuse)
            assert outcome(path, **options) == result
        return result

    return read


# --- Excel: same result as openpyxl -------------------------------------------------------


def test_xlsx_numbers_text_blanks_and_booleans(tmp_path: Path, both: Any) -> None:
    rng = np.random.default_rng(7)
    axis = [1000 + 0.5 * i for i in range(40)]
    rows: list[list[object]] = [["sample", "group", "fat", "note", "ok", *axis]]
    for i in range(25):
        values: list[object] = [*(rng.normal(size=40) * 10.0 ** rng.integers(-12, 0, 40)).tolist()]
        values[int(rng.integers(40))] = None
        rows.append(
            [f"s{i}", i % 3, None if i == 4 else i / 7, "x" if i % 2 else 5, i > 3, *values]
        )
    path = workbook(tmp_path / "a.xlsx", {"data": grid(*rows)})
    both(path, fast=True)
    result = read_table(path)
    assert list(result.columns)[5:8] == ["1000", "1000.5", "1001"]  # 1000, never "1000.0"
    assert result.columns["note"].tolist()[:2] == ["5", "x"]
    assert result.columns["ok"].tolist()[3:5] == ["False", "True"]
    assert result.columns["fat"][3] == float(f"{3 / 7:.16g}")
    assert [(w["code"], w["params"]["count"]) for w in result.warnings] == [
        ("IMPORT_NON_NUMERIC_VALUES", 25)
    ]


def test_xlsx_dates_and_times(tmp_path: Path, both: Any) -> None:
    head: list[object] = ["sample", "day", "when", "at", "yield", 1000, 1002]
    row: list[object] = [
        "s1",
        number("45987", DATE),
        number("45987.395833333336", DATE_TIME),
        number("0.4375", TIME),
        number("2.5", UNIT),
        1,
        2,
    ]
    path = workbook(tmp_path / "a.xlsx", {"data": grid(head, row)})
    both(path, fast=True)
    columns = read_table(path).columns
    assert columns["day"].tolist() == ["2025-11-26T00:00:00"]
    assert columns["when"].tolist() == ["2025-11-26T09:30:00"]
    assert columns["at"].tolist() == ["10:30:00"]
    assert columns["yield"].tolist() == [2.5]  # "d" and "/" in a unit do not make a date


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(' t="e"><v>#VALUE!</v></c>', id="error"),
        pytest.param(' t="e"><f>1/0</f><v>#DIV/0!</v></c>', id="formula-error"),
        pytest.param(" t='e'><v>#N/A</v></c>", id="single-quotes"),
        pytest.param(number("12.0"), id="float-12.0"),
        pytest.param(number("1.2E7"), id="java-float"),
        pytest.param(number("1.5E+20"), id="large"),
        pytest.param(number("12345678901234567890"), id="20-digits"),
        pytest.param(number("NaN"), id="nan"),
        pytest.param(number("1.25", DURATION), id="duration"),
        pytest.param(number("-3", DATE), id="negative-date"),
        pytest.param(number("45987.3958333912", DATE_TIME), id="milliseconds"),
        pytest.param(' t="d"><v>2025-11-26</v></c>', id="iso-date"),
        pytest.param(' t="inlineStr"><is><t>a_x000D_b</t></is></c>', id="escape"),
        pytest.param(' t="str"><v>a&#13;b</v></c>', id="carriage-return"),
    ],
)
def test_xlsx_cells_calamine_reads_differently_go_to_openpyxl(
    tmp_path: Path, both: Any, content: str
) -> None:
    rows: list[list[object]] = [["sample", "note", 1000, 1002], ["s1", content, 1, 2]]
    both(workbook(tmp_path / "a.xlsx", {"data": grid(*rows)}), fast=False)


def test_xlsx_formula_errors_keep_their_text_and_count(tmp_path: Path) -> None:
    error = ' t="e"><v>#N/A</v></c>'
    rows: list[list[object]] = [
        ["sample", "fat", 1000, 1002],
        ["s1", error, error, 2],
        ["s2", 1, 3, 4],
    ]
    result = read_table(workbook(tmp_path / "a.xlsx", {"data": grid(*rows)}))
    assert result.columns["fat"].tolist() == ["#N/A", "1"]
    np.testing.assert_array_equal(result.columns["1000"], [np.nan, 3])
    # Two unreadable cells against one number: refused, as blanks would not be.
    rows = [["sample", 1000, 1002], ["s1", error, error], ["s2", None, 3]]
    assert outcome(workbook(tmp_path / "b.xlsx", {"data": grid(*rows)}))["params"] == {
        "reason": "no_spectra",
        "column": "1000",
        "count": 3,
    }


def test_xlsx_shared_strings(tmp_path: Path, both: Any) -> None:
    strings = (
        '<si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh></si>'
        '<si><r><t xml:space="preserve">a </t></r><r><t>b &amp; c</t></r></si>'
        '<si><t xml:space="preserve"> l1\r\nl2 </t></si><si><t/></si>'
    )
    notes = [f' t="s"><v>{i}</v></c>' for i in range(4)]
    rows: list[list[object]] = [["sample", "note", 1000, 1002]]
    rows.extend([f"s{i}", note, 1, 2] for i, note in enumerate(notes))
    path = workbook(tmp_path / "a.xlsx", {"data": grid(*rows)}, strings)
    both(path, fast=True)
    assert read_table(path).columns["note"].tolist() == ["東京", "a b & c", "l1\nl2", ""]
    both(
        workbook(tmp_path / "b.xlsx", {"data": grid(*rows)}, strings.replace("l1", "_x0041_")),
        fast=False,
    )


def test_xlsx_layout(tmp_path: Path, both: Any) -> None:
    # A title, an empty row, and a table that starts in column B.
    rows: list[list[object]] = [
        [None, "Honey NIR"],
        [None],
        [None, "sample", 1000, None, 1002],
        [None, "s1", 0.1, None, "0,2"],
        [None, "s2", 0.3, None, 0.4],
    ]
    path = workbook(tmp_path / "a.xlsx", {"data": grid(*rows)})
    both(path, fast=True)
    result = read_table(path)
    assert result.title_rows == ("Honey NIR",)
    assert list(result.columns) == ["sample", "1000", "1002"]
    assert result.suggested_roles["spectral_columns"] == {
        "from": "1000", "to": "1002", "count": 2, "axis_unit": "index"
    }  # fmt: skip


@pytest.mark.parametrize(
    "rows",
    [
        [[1000.5, 0.1, 0.2], [1001, 0.3, None], [1002, 0.5, 0.6], [1003, 1, 2]],  # headerless
        [["S1", 0.1, 0.2], ["S2", 0.2, 0.3]],  # a sample as header: refused
        [["id", 1, 2], ["7", 3, 4], [8, -0.0, 6]],
        [["id", "0,5", "1,5"], ["a", "1,25", "2,5"], ["b", 3, "4,5"]],  # decimal comma
        [["id", 1000, 1002], ["a", "1,234", "2,345"]],
        [["id", 1000, 1000], ["a", 1, 2]],
        [["id", 1000, 1002]],
    ],
)
def test_xlsx_table_rules(tmp_path: Path, both: Any, rows: list[list[object]]) -> None:
    both(workbook(tmp_path / "a.xlsx", {"data": grid(*rows)}), fast=True)


def test_xlsx_sheets(tmp_path: Path, both: Any) -> None:
    sheets = {
        name: grid(["id", 1000, 1002], ["a", value, 2]) for name, value in (("cal", 1), ("val", 5))
    }
    path = workbook(tmp_path / "a.xlsx", {**sheets, "R&amp;D": ""}, chart_first=True)
    assert list_sheets(path) == ("cal", "val", "R&D")
    assert both(path, fast=True)["sheet"] == ("cal", ("cal", "val", "R&D"), "xlsx", None)
    both(path, fast=True, sheet="val")
    assert read_table(path, sheet="val").columns["1000"].tolist() == [5.0]
    assert both(path, fast=True, sheet="R&D")["params"] == {"reason": "empty"}
    with pytest.raises(ValueError, match=r"No sheet 'nope'.*cal, val, R&D"):
        read_table(path, sheet="nope")


def test_xlsx_namespace_prefix(tmp_path: Path, both: Any) -> None:
    # ClosedXML and the Open XML SDK write every tag with a prefix.
    def prefixed(a1: str) -> str:
        return (
            f'<x:worksheet xmlns:x="{MAIN}"><x:sheetData><x:row r="1"><x:c r="A1"><x:v>{a1}</x:v>'
            '</x:c><x:c r="B1"><x:v>1002</x:v></x:c></x:row><x:row r="2"><x:c r="A2"><x:v>0.5</x:v>'
            '</x:c><x:c r="B2"><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>'
        )

    both(workbook(tmp_path / "a.xlsx", {"data": prefixed("1000")}), fast=True)
    both(workbook(tmp_path / "b.xlsx", {"data": prefixed("1000.0")}), fast=False)
    assert "1000.0" in read_table(tmp_path / "b.xlsx").columns


def test_xlsx_unreadable_files_are_coded_errors(tmp_path: Path) -> None:
    head = f'<worksheet xmlns="{MAIN}"><sheetData>'
    row = '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row>'
    path = workbook(
        tmp_path / "cut.xlsx", {"data": f"{head}{row}{row.replace('1', '2')}</sheetData>"}
    )
    assert outcome(path)["params"] == {"reason": "corrupt"}
    good = grid(["id", 1000, 1002], ["a", 1, 2])
    path = workbook(tmp_path / "half.xlsx", {"good": good, "bad": "<worksheet><sheetData>"})
    assert outcome(path, sheet="bad")["params"] == {"reason": "corrupt"}
    # A cell in the last row and column: 17e9 blank cells, more than any memory holds.
    far = f'{row}<row r="1048576"><c r="XFD1048576"><v>2</v></c></row>'
    assert outcome(workbook(tmp_path / "far.xlsx", {"data": far}))["params"] == {
        "reason": "corrupt"
    }
    ole = tmp_path / "locked.xlsx"  # a password-protected workbook is an OLE file, not a zip
    ole.write_bytes(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + bytes(2048))
    assert outcome(ole)["params"] == {"reason": "corrupt"}
    with pytest.raises(VibeChemError):
        list_sheets(ole)
    with pytest.raises(FileNotFoundError):
        read_table(tmp_path / "missing.xlsx")


# --- CSV: bulk number parsing keeps the cell rules ----------------------------------------


def test_csv_cells_follow_the_cell_rules(tmp_path: Path) -> None:
    cells = ["1", " 2.5 ", "-0", "1e-320", "", "  ", "nan", "inf", "1e999", "1_000", "x", "\uff11\uff12", "0x1", "+.5"]  # fmt: skip
    expected = [1, 2.5, -0.0, 1e-320, *[np.nan] * 7, 12, np.nan, 0.5]
    header = ",".join(str(1000 + i) for i in range(len(cells)))
    clean = ",".join(["7"] * len(cells))
    path = tmp_path / "a.csv"
    path.write_text(f"sample,{header}\na,{','.join(cells)}\nb,{clean}\n", encoding="utf-8")
    result = read_table(path)
    found = np.array([result.columns[str(1000 + i)][0] for i in range(len(cells))])
    np.testing.assert_array_equal(found, expected)
    assert np.signbit(found[2])
    assert [w["params"] for w in result.warnings] == [{"count": 8, "column": "1004"}]


def test_csv_numbers_are_correctly_rounded(tmp_path: Path) -> None:
    rng = np.random.default_rng(3)
    x = rng.normal(size=(30, 50)) * 10.0 ** rng.integers(-300, 300, (30, 50))
    lines = [",".join(["id", *map(str, range(50))])]
    lines += [",".join([f"s{i}", *map(repr, row)]) for i, row in enumerate(x.tolist())]
    path = tmp_path / "a.csv"
    path.write_text("\n".join(lines))
    result = read_table(path)
    assert np.stack([result.columns[str(j)] for j in range(50)], axis=1).tobytes() == x.tobytes()


# --- time ------------------------------------------------------------------------------


SHAPE = (1000, 1500)


def spectra() -> tuple[list[object], list[list[object]]]:
    x = np.random.default_rng(0).random(SHAPE)
    header: list[object] = ["sample", "fat", *(1000 + 0.5 * np.arange(SHAPE[1])).tolist()]
    return header, [[f"s{i}", i / 10, *row] for i, row in enumerate(x.tolist())]


def best_time(path: Path) -> tuple[float, TableImport]:
    """Shortest of three reads: the others also time whatever else the computer does."""
    times: list[float] = []
    result = read_table(path)  # also imports the reader
    for _ in range(3):
        start = time.perf_counter()
        result = read_table(path)
        times.append(time.perf_counter() - start)
    print(f"{path.suffix}: {min(times):.2f} s")
    return min(times), result


@pytest.mark.slow
def test_large_xlsx_is_read_within_2_seconds(tmp_path: Path) -> None:
    header, rows = spectra()
    seconds, result = best_time(workbook(tmp_path / "a.xlsx", {"data": grid(header, *rows)}))
    assert (result.n_rows, result.n_columns) == (SHAPE[0], SHAPE[1] + 2)
    assert result.columns["1000.5"][7] == float(f"{rows[7][3]:.16g}")
    assert seconds <= 2.0


@pytest.mark.slow
def test_large_csv_is_read_within_1_second(tmp_path: Path) -> None:
    header, rows = spectra()
    buffer = io.StringIO()
    csv.writer(buffer).writerows([header, *rows])
    path = tmp_path / "a.csv"
    path.write_text(buffer.getvalue(), newline="")
    seconds, result = best_time(path)
    assert (result.n_rows, result.n_columns) == (SHAPE[0], SHAPE[1] + 2)
    assert result.columns["1000.5"][7] == rows[7][3]
    assert seconds <= 1.0
