# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage1_4_io.py
"""Stage 1.4 import faults: T6, T7, T8, F-02, I01, I02 and I08 (``vibechem_core.io``).

Every test here is about a file that used to import silently wrong, or to fail without
a clear message.
"""

from __future__ import annotations

import struct
from pathlib import Path
from types import MappingProxyType
from typing import Any

import numpy as np
import pytest

from vibechem_core.errors import VibeChemError
from vibechem_core.io import (
    IMPORT_FILE_INVALID,
    MergeResult,
    TableImport,
    merge_metadata,
    read_table,
    read_wdf,
)

DATA = Path(__file__).parent / "io" / "data"


def write(tmp_path: Path, text: str, encoding: str = "utf-8", name: str = "a.csv") -> Path:
    path = tmp_path / name
    path.write_bytes(text.encode(encoding))
    return path


def refused(path: Path, **options: Any) -> dict[str, object]:
    """The params of the ``IMPORT_FILE_INVALID`` error that reading ``path`` raises."""
    with pytest.raises(VibeChemError) as err:
        read_table(path, **options)
    assert err.value.code == IMPORT_FILE_INVALID
    return dict(err.value.params)


def spectral(table: TableImport) -> tuple[str, str, int]:
    run = table.suggested_roles["spectral_columns"]
    assert run is not None
    return run["from"], run["to"], run["count"]


# --- T6: shuffled wavelength columns -------------------------------------------------


@pytest.mark.parametrize(
    ("header", "column"),
    [
        ("1004,1000,1002", "1002"),  # the reported case: 1002 became a Y column
        ("1000,1004,1002,1008,1006", "1002"),
        ("1000,1000.0,1002", "1000.0"),  # the same wavelength twice
    ],
)
def test_shuffled_wavelength_headers_are_refused(tmp_path: Path, header: str, column: str) -> None:
    cells = ",".join("0.5" for _ in header.split(","))
    path = write(tmp_path, f"sample,{header}\ns1,{cells}\ns2,{cells}\n")
    assert refused(path) == {"reason": "axis", "column": column}


def test_shuffled_error_names_a_column_of_the_spectral_block(tmp_path: Path) -> None:
    text = "sample,9,1,2,note,1002.5,1000,1001,1002,1003\ns1,1,1,1,x,1,1,1,1,1\n"
    assert refused(write(tmp_path, text)) == {"reason": "axis", "column": "1001"}


def test_shuffled_header_without_other_columns_is_refused(tmp_path: Path) -> None:
    path = write(tmp_path, "1004,1006,1000\n0.1,0.2,0.3\n")
    assert refused(path) == {"reason": "axis", "column": "1000"}


def test_two_adjacent_numeric_runs_are_flagged(tmp_path: Path) -> None:
    # 5000 may be a column of its own next to the axis: read, but never silently.
    table = read_table(write(tmp_path, "sample,5000,1000,1002,1004\ns1,1,2,3,4\n"))
    assert spectral(table) == ("1000", "1004", 3)
    assert table.suggested_roles["y"] == ["5000"]
    assert table.warnings == (
        {"code": IMPORT_FILE_INVALID, "params": {"reason": "axis", "column": "1002"}},
    )


@pytest.mark.parametrize("header", ["1000,1002,1004", "1004,1002,1000"])
def test_ordered_wavelength_headers_have_no_warning(tmp_path: Path, header: str) -> None:
    table = read_table(write(tmp_path, f"sample,fat,{header}\ns1,1,2,3,4\n"))
    assert spectral(table)[2] == 3
    assert table.warnings == ()


# --- F-02 / I01: decimal comma ---------------------------------------------------------


def test_decimal_comma_semicolon_file(tmp_path: Path) -> None:
    text = "sample;fat;1000,5;1001,5;1002,5\n007;12,34;0,1;0,2;-1,5e-3\n008;5;0,4;;0,6\n"
    table = read_table(write(tmp_path, text))
    assert spectral(table) == ("1000.5", "1002.5", 3)
    np.testing.assert_array_equal(table.columns["fat"], [12.34, 5.0])
    np.testing.assert_array_equal(table.columns["1000.5"], [0.1, 0.4])
    np.testing.assert_array_equal(table.columns["1001.5"], [0.2, np.nan])
    np.testing.assert_array_equal(table.columns["1002.5"], [-1.5e-3, 0.6])
    assert table.columns["sample"].tolist() == ["007", "008"]


@pytest.mark.parametrize("separator", ["\t", ";", "  "])
def test_decimal_comma_headerless_spectrum(tmp_path: Path, separator: str) -> None:
    rows = [("1000,5", "0,12"), ("1001,5", "0,34"), ("1002,5", "0,56")]
    path = write(tmp_path, "\n".join(separator.join(row) for row in rows), name="a.txt")
    table = read_table(path)
    assert spectral(table) == ("1000.5", "1002.5", 3)
    assert table.columns["1001.5"].tolist() == [0.34]


def test_quoted_decimal_comma_in_a_comma_file(tmp_path: Path) -> None:
    table = read_table(write(tmp_path, 'sample,1000,1002\ns1,"0,12","0,34"\n'))
    assert table.columns["1002"].tolist() == [0.34]


def test_thousands_commas_are_never_read_as_decimals(tmp_path: Path) -> None:
    # "1,234" in a comma file is 1234 or 1.234: refuse rather than guess.
    path = write(tmp_path, 'sample,1000,1002\ns1,"1,234","2,345"\n')
    assert refused(path) == {"reason": "no_spectra", "column": "1000", "count": 2}
    path = write(tmp_path, 'sample,"1,000","1,002"\ns1,1,2\n')
    assert refused(path) == {"reason": "axis", "column": "1,000"}


def test_text_and_ids_keep_their_commas(tmp_path: Path) -> None:
    table = read_table(write(tmp_path, "sample;note;1000;1002\n1,5;2,5;0,1;0,2\n2,5;x;0,3;0,4\n"))
    assert table.columns["sample"].tolist() == ["1,5", "2,5"]
    assert table.columns["note"].tolist() == ["2,5", "x"]


# --- F-02 / I01: blank-cell collapse ---------------------------------------------------


@pytest.mark.parametrize(
    ("text", "count"),
    [
        ("sample;1000;1002\ns1;0,1;0,2\ns2;0,3;0.4\n", 3),  # point and comma mixed
        ("sample,1000,1002\ns1,low,high\n", 2),
        ("sample,1000,1002\ns1,,\ns2,,\n", 4),  # no value at all
    ],
)
def test_mostly_unreadable_spectra_are_refused(tmp_path: Path, text: str, count: int) -> None:
    assert refused(write(tmp_path, text)) == {
        "reason": "no_spectra",
        "column": "1000",
        "count": count,
    }


def test_many_empty_cells_are_missing_values_not_a_collapse(tmp_path: Path) -> None:
    # Exported spectra on a union axis have mostly empty cells: still a valid file.
    table = read_table(write(tmp_path, "sample,1000,1002,1004\ns1,0.1,,\ns2,,0.2,\n"))
    assert [w["params"]["count"] for w in table.warnings] == [4]


# --- F-02 / I01: title row -------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "titles"),
    [
        ("Honey NIR export\nsample,1000,1002\ns1,0.1,0.2\n", ("Honey NIR export",)),
        ("Honey NIR export,,\nsample,1000,1002\ns1,0.1,0.2\n", ("Honey NIR export",)),
        ("Honey, batch 3\nsample\t1000\t1002\ns1\t0.1\t0.2\n", ("Honey, batch 3",)),
        ('Lab 4\n"Honey; b3"\nsample;1000;1002\ns1;0,1;0,2\n', ("Lab 4", "Honey; b3")),
    ],
)
def test_title_rows_are_skipped_and_reported(
    tmp_path: Path, text: str, titles: tuple[str, ...]
) -> None:
    table = read_table(write(tmp_path, text))
    assert table.title_rows == titles
    assert list(table.columns) == ["sample", "1000", "1002"]
    assert table.columns["1002"].tolist() == [0.2]


def test_title_row_keeps_row_numbers_of_errors(tmp_path: Path) -> None:
    path = write(tmp_path, "Honey export\nsample,1,2\na,1,2\nb,1,2,3\n")
    assert refused(path) == {"reason": "row_length", "row": 4, "expected": 3, "found": 4}


@pytest.mark.parametrize("text", [",fat\nA,1\nB,2\n", "sample,\nA,1\nB,2\n"])
def test_header_with_one_name_is_not_a_title(tmp_path: Path, text: str) -> None:
    table = read_table(write(tmp_path, text))
    assert table.title_rows == ()
    assert table.n_rows == 2


def test_whitespace_table_with_commas_in_text_has_no_title(tmp_path: Path) -> None:
    table = read_table(write(tmp_path, "sample note\ns1 a,b\ns2 c,d\n", name="a.txt"))
    assert list(table.columns) == ["sample", "note"]


# --- F-02 / I01: no header -------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "S1,0.1,0.2,0.3\nS2,0.2,0.3,0.4\nS3,0.3,0.4,0.5\n",  # IDs of one pattern
        "A,0.1,0.2,0.3\nB,0.2,0.3,0.4\n",  # "wavelengths" that are absorbances
        "1,2,3,4\n2,3,4,6\n3,4,5,7\n",  # running row numbers
        "0.1,0.2,0.3\n0.2,0.3,0.4\n",
        "1000,0.1\n1004,0.2\n1002,0.3\n",  # one spectrum on a shuffled axis
    ],
)
def test_first_sample_row_never_becomes_the_header(tmp_path: Path, text: str) -> None:
    assert refused(write(tmp_path, text)) == {"reason": "axis", "row": 1}


def test_two_wavelength_table_keeps_its_numeric_header(tmp_path: Path) -> None:
    table = read_table(write(tmp_path, "400,402\n0.5,0.6\n0.8,0.7\n0.6,0.9\n"))
    assert spectral(table) == ("400", "402", 2)
    assert table.n_rows == 3


def test_unordered_first_sample_row_never_becomes_the_header(tmp_path: Path) -> None:
    path = write(tmp_path, "sample A,0.3,0.1,0.4,0.2\nsample B,0.5,0.1,0.3,0.2\n")
    assert refused(path)["reason"] == "axis"


def test_headerless_spectrum_after_a_title(tmp_path: Path) -> None:
    table = read_table(write(tmp_path, "Honey 3\n1000,0.1\n1002,0.2\n1004,0.3\n"))
    assert spectral(table) == ("1000", "1004", 3)
    assert table.title_rows == ("Honey 3",)


# --- F-02 / I01: encodings -------------------------------------------------------------


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
@pytest.mark.parametrize(
    ("codec", "bom", "detected"),
    [
        ("utf-16-le", b"\xff\xfe", "utf-16"),
        ("utf-16-be", b"\xfe\xff", "utf-16"),
        ("utf-8", b"\xef\xbb\xbf", "utf-8"),
        ("utf-8", b"", "utf-8"),
        ("cp932", b"", "cp932"),
    ],
)
def test_text_encodings(
    tmp_path: Path, codec: str, bom: bytes, detected: str, newline: str
) -> None:
    text = "試料,産地,1000,1002\nはちみつ1,長野,0.1,0.2\nはちみつ2,ソ連,0.3,0.4\n"
    path = tmp_path / "a.csv"
    path.write_bytes(bom + text.replace("\n", newline).encode(codec))
    table = read_table(path)
    assert table.encoding == detected
    assert list(table.columns) == ["試料", "産地", "1000", "1002"]
    assert table.columns["産地"].tolist() == ["長野", "ソ連"]
    assert table.columns["1002"].tolist() == [0.2, 0.4]


@pytest.mark.parametrize("name", ["élève", "Hélène", "don\u2019t", "25 °C", "müller", "“Ärger”"])
def test_western_text_is_never_read_as_japanese(tmp_path: Path, name: str) -> None:
    path = write(tmp_path, f"sample,1000,1002\n{name},0.1,0.2\n", "cp1252")
    assert refused(path) == {"reason": "encoding"}
    table = read_table(path, encoding="cp1252")
    assert table.columns["sample"].tolist() == [name]
    assert table.encoding == "cp1252"


def test_broken_or_unmarked_utf16_is_an_encoding_error(tmp_path: Path) -> None:
    path = tmp_path / "a.csv"
    path.write_bytes(b"\xff\xfe" + "id,1,2\na,3,4\n".encode("utf-16-le")[:-1])
    assert refused(path) == {"reason": "encoding"}
    path.write_bytes("id,1,2\na,3,4\n".encode("utf-16-le"))
    assert refused(path) == {"reason": "encoding"}


# --- I02: Excel sheets -----------------------------------------------------------------


@pytest.fixture
def workbook(tmp_path: Path) -> Path:
    import openpyxl  # noqa: PLC0415

    book = openpyxl.Workbook()
    book.remove(book.worksheets[0])
    for title, value in (("cal", 0.1), ("val", 0.5)):
        sheet = book.create_sheet(title)
        sheet.append(["sample", 1000, 1002])
        sheet.append(["s1", value, 0.2])
    book.create_sheet("empty")
    path = tmp_path / "a.xlsx"
    book.save(path)
    return path


def test_excel_reports_every_sheet(workbook: Path) -> None:
    table = read_table(workbook)
    assert (table.sheet, table.sheets) == ("cal", ("cal", "val", "empty"))
    assert table.columns["1000"].tolist() == [0.1]


def test_excel_sheet_can_be_chosen(workbook: Path) -> None:
    from vibechem_core.io import list_sheets  # noqa: PLC0415

    assert list_sheets(workbook) == ("cal", "val", "empty")
    table = read_table(workbook, sheet="val")
    assert (table.sheet, table.columns["1000"].tolist()) == ("val", [0.5])
    assert refused(workbook, sheet="empty") == {"reason": "empty"}
    with pytest.raises(ValueError, match=r"No sheet 'nope'.*cal, val, empty"):
        read_table(workbook, sheet="nope")


def test_sheet_needs_an_excel_file(tmp_path: Path) -> None:
    from vibechem_core.io import list_sheets  # noqa: PLC0415

    path = write(tmp_path, "sample,1000,1002\ns1,1,2\n")
    with pytest.raises(ValueError, match="Excel"):
        read_table(path, sheet="cal")
    with pytest.raises(VibeChemError) as err:
        list_sheets(path)
    assert dict(err.value.params) == {"reason": "corrupt"}
    assert (read_table(path).sheet, read_table(path).sheets) == (None, ())


# --- T7: truncated WDF -----------------------------------------------------------------


@pytest.mark.parametrize("fraction", [0.15, 0.25, 0.5, 0.75, 0.99])
def test_truncated_wdf_is_refused(tmp_path: Path, fraction: float) -> None:
    content = (DATA / "sp.wdf").read_bytes()
    path = tmp_path / "half.wdf"
    path.write_bytes(content[: int(len(content) * fraction)])
    with pytest.raises(VibeChemError) as err:
        read_wdf(path)
    assert err.value.code == IMPORT_FILE_INVALID
    assert dict(err.value.params) == {"reason": "corrupt"}


def test_wdf_cut_inside_a_block_header_is_refused(tmp_path: Path) -> None:
    content = (DATA / "sp.wdf").read_bytes()
    end_of_xlst = 8700
    assert struct.unpack_from("<4s", content, end_of_xlst) == (b"WXDA",)
    path = tmp_path / "cut.wdf"
    path.write_bytes(content[: end_of_xlst + 7])
    with pytest.raises(VibeChemError) as err:
        read_wdf(path)
    assert dict(err.value.params) == {"reason": "corrupt"}


# --- T8 / I08: metadata merge ----------------------------------------------------------


def merge(
    ids: list[str], table_ids: list[str], column: str = "Origin", **options: Any
) -> MergeResult:
    columns = {"ID": np.array(table_ids), column: np.array([f"o{i}" for i in table_ids])}
    roles: Any = {}
    table = TableImport("csv", MappingProxyType(columns), roles, ())
    return merge_metadata(
        ids, None, table, sample_id_column="ID", metadata_columns=[column], **options
    )


@pytest.mark.parametrize("name", ["sample_id", "group_id", "octane"])
def test_metadata_name_of_a_dataset_column_is_a_coded_error(name: str) -> None:
    with pytest.raises(VibeChemError) as err:
        merge(["S1"], ["S1"], name, reserved_columns=["octane"])
    assert err.value.code == IMPORT_FILE_INVALID
    assert dict(err.value.params) == {"reason": "duplicate_column", "column": name}


def test_no_matching_id_is_an_error() -> None:
    with pytest.raises(ValueError, match=r"No sample ID .*'S1'.*'X1'") as err:
        merge(["S1", "S2"], ["X1", "X2"])
    assert "leading zeros" not in str(err.value)


def test_leading_zeros_give_a_hint_when_nothing_matches() -> None:
    with pytest.raises(ValueError, match=r"2 .*leading zeros.*normalize_numeric_ids"):
        merge(["01", "02"], ["1", "2"])


def test_leading_zeros_are_counted_when_some_ids_match() -> None:
    result = merge(["01", "2", "S03"], ["1", "2", "S3"])
    assert (result.matched, result.leading_zero_matches) == (1, 1)  # "S03" is not a number
    assert result.unmatched_dataset == ("01", "S03")


def test_normalize_numeric_ids_is_opt_in() -> None:
    result = merge(["01", "002", "S1", "9"], ["1", "2", "S1", "00"], normalize_numeric_ids=True)
    assert result.metadata["Origin"].tolist() == ["o1", "o2", "oS1", ""]
    assert (result.matched, result.leading_zero_matches) == (3, 0)
    assert result.unmatched_dataset == ("9",)
    assert result.unmatched_table == ("00",)  # reported as written


@pytest.mark.parametrize(("ids", "table_ids"), [(["1"], ["1", "01"]), (["1", "01"], ["1"])])
def test_normalize_never_joins_two_different_ids(ids: list[str], table_ids: list[str]) -> None:
    with pytest.raises(ValueError, match="leading zeros"):
        merge(ids, table_ids, normalize_numeric_ids=True)


@pytest.mark.parametrize("first_header", ["", "Spectrum"])
def test_raman_counts_and_micrometre_axes_are_not_mistaken_for_sample_rows(
    tmp_path: Path, first_header: str
) -> None:
    # Blocker 2 regression: Raman shifts (400..1800 cm-1) over counts ~1000 and
    # micrometre axes (0.4..2.5 um) over absorbance have decimal headers matching
    # the scale of the data rows, but form long strictly monotonic spectral axes.
    shifts = [f"{400.5 + i * 25.0:.1f}" for i in range(20)]
    raman_rows = [f"{first_header}," + ",".join(shifts)]
    for r in range(6):
        vals = ",".join(f"{950.0 + r * 12.0 + i * 3.0:.1f}" for i in range(20))
        raman_rows.append(f"R{r},{vals}")
    raman = tmp_path / f"raman_{first_header or 'blank'}.csv"
    raman.write_text("\n".join(raman_rows) + "\n", encoding="utf-8")
    out_r = read_table(raman)
    spec_r = out_r.suggested_roles["spectral_columns"]
    assert spec_r is not None
    assert spec_r["count"] == 20

    um_axis = [f"{0.40 + i * 0.10:.2f}" for i in range(15)]
    um_rows = [f"{first_header}," + ",".join(um_axis)]
    for r in range(5):
        vals = ",".join(f"{0.45 + r * 0.05 + i * 0.08:.2f}" for i in range(15))
        um_rows.append(f"U{r},{vals}")
    um_file = tmp_path / f"um_{first_header or 'blank'}.csv"
    um_file.write_text("\n".join(um_rows) + "\n", encoding="utf-8")
    out_u = read_table(um_file)
    spec_u = out_u.suggested_roles["spectral_columns"]
    assert spec_u is not None
    assert spec_u["count"] == 15
