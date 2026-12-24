# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/io/test_stage5_table_rules.py
"""Stage 5.1 reading rules: decimal mark, orientation, header row, missing-value words, joining
files by sample ID (DATA_MODEL.md §2.5), and the output ports of ``data.dataset`` (§4.3)."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any, Literal

import numpy as np
import openpyxl
import pytest

from vibechem_core.blocks.data.dataset import dataset_output_ports
from vibechem_core.errors import ParamError, VibeChemError
from vibechem_core.io import (
    IMPORT_FILE_INVALID,
    IMPORT_NON_NUMERIC_VALUES,
    SOURCE_FILE,
    TableImport,
    read_files,
    read_table,
)

DATA = Path(__file__).parent / "data"


def write(tmp_path: Path, text: str, name: str = "t.csv") -> Path:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return path


def xlsx(tmp_path: Path, sheets: Mapping[str, list[list[Any]]], name: str = "t.xlsx") -> Path:
    book = openpyxl.Workbook()
    book.remove(book.worksheets[0])
    for title, rows in sheets.items():
        sheet = book.create_sheet(title)
        for row in rows:
            sheet.append(row)
    book.save(tmp_path / name)
    return tmp_path / name


def values(table: TableImport, column: str) -> list[Any]:
    return table.columns[column].tolist()


# decimal mark


def test_the_decimal_mark_and_delimiter_found_are_reported(tmp_path: Path) -> None:
    comma = read_table(write(tmp_path, "Sample;1100;1102\nA;0,1;0,2\nB;0,3;0,4\n"))
    assert (comma.delimiter, comma.decimal) == (";", ",")
    point = read_table(write(tmp_path, "Sample,1100,1102\nA,0.1,0.2\nB,0.3,0.4\n"))
    assert (point.delimiter, point.decimal) == (",", ".")
    assert read_table(write(tmp_path, "S 1100 1102\nA 0.1 0.2\n", "w.txt")).delimiter is None


def test_an_explicit_decimal_mark_overrides_the_guess(tmp_path: Path) -> None:
    # alone, "1,234" may be 1234 in Excel or a comma file, so the guess leaves it as text
    path = xlsx(tmp_path, {"S": [["Sample", "Fat"], ["A", "1,234"], ["B", "2,345"]]})
    assert read_table(path).columns["Fat"].dtype.kind == "U"
    table = read_table(path, decimal=",")
    assert values(table, "Fat") == [1.234, 2.345]
    assert table.decimal == ","

    semicolons = write(tmp_path, "Sample;Fat\nA;1,5\nB;2,5\n")
    assert values(read_table(semicolons), "Fat") == [1.5, 2.5]
    kept = read_table(semicolons, decimal=".")
    assert (values(kept, "Fat"), kept.decimal) == (["1,5", "2,5"], ".")


# missing-value words


def test_missing_value_words_are_nan_in_numeric_columns_only(tmp_path: Path) -> None:
    table = read_table(
        write(
            tmp_path,
            "Sample,Fat,Origin,Empty,1100,1102\n"
            "A,1.5,FR,-,0.1,0.2\nB, na ,NA,NA,N.D.,0.4\nC,-,DE,n.d.,0.5,na\n",
        )
    )
    np.testing.assert_array_equal(table.columns["Fat"], [1.5, np.nan, np.nan])
    np.testing.assert_array_equal(table.columns["1100"], [0.1, np.nan, 0.5])
    np.testing.assert_array_equal(table.columns["1102"], [0.2, 0.4, np.nan])
    assert values(table, "Origin") == ["FR", "NA", "DE"]  # text stays as written
    assert values(table, "Empty") == ["-", "NA", "n.d."]  # no number at all: not a numeric column
    [warning] = table.warnings
    assert warning == {"code": IMPORT_NON_NUMERIC_VALUES, "params": {"count": 2, "column": "1100"}}


def test_thousands_commas_before_a_decimal_point_are_read(tmp_path: Path) -> None:
    # audit F08: the values were missing, with only the general warning
    cells = ["1,234.5", "-1,234,567.8", "+12,345.25", "7.5"]
    expected = [1234.5, -1234567.8, 12345.25, 7.5]
    quoted = write(tmp_path, "id,1000,1002\n" + "".join(f'a{c[-1]},"{c}",2\n' for c in cells))
    tabs = write(tmp_path, "id\t1000\t1002\n" + "".join(f"a\t{c}\t2\n" for c in cells), "t.tsv")
    book = xlsx(tmp_path, {"S": [["id", 1000, 1002], *[["a", c, 2] for c in cells]]})
    for path in (quoted, tabs, book):
        for decimal in (None, "."):
            table = read_table(path, decimal=decimal)
            assert values(table, "1000") == expected
            assert table.decimal == "."
            assert IMPORT_NON_NUMERIC_VALUES not in [w["code"] for w in table.warnings]


def test_thousands_points_before_a_decimal_comma_are_read(tmp_path: Path) -> None:
    text = "id;1000,5;1002,5\na;1.234,5;0,2\nb;-1.234.567,8;0,4\n"
    for decimal in (None, ","):
        table = read_table(write(tmp_path, text), decimal=decimal)
        assert values(table, "1000.5") == [1234.5, -1234567.8]
        assert values(table, "1002.5") == [0.2, 0.4]
        assert (table.delimiter, table.decimal) == (";", ",")


@pytest.mark.parametrize("header", ["id;999.5;1,000.5;1,001.5", "id;999,5;1.000,5;1.001,5"])
def test_an_axis_with_thousands_separators_is_read(tmp_path: Path, header: str) -> None:
    table = read_table(write(tmp_path, f"{header}\na;1;2;3\nb;4;5;6\n"))
    assert list(table.columns) == ["id", "999.5", "1000.5", "1001.5"]
    spectral = table.suggested_roles["spectral_columns"]
    assert spectral is not None
    assert spectral["count"] == 3


def test_one_clear_number_settles_the_whole_numbers_beside_it(tmp_path: Path) -> None:
    # "1,234" was missing beside "1,234.5"; "1.234" beside "1.234,5" was read as 1.234
    text = 'id,Fat,Ash\na,"1,234","1,234.5"\nb,"-2,345,678","2,345"\nc,12.5,7\n'
    table = read_table(write(tmp_path, text))
    assert values(table, "Fat") == [1234.0, -2345678.0, 12.5]
    assert values(table, "Ash") == [1234.5, 2345.0, 7.0]
    text = "id;Fat;Ash\na;1.234;1.234,5\nb;-2.345.678;2.345\nc;12,5;7\n"
    table = read_table(write(tmp_path, text), decimal=",")
    assert values(table, "Fat") == [1234.0, -2345678.0, 12.5]
    assert values(table, "Ash") == [1234.5, 2345.0, 7.0]


def test_a_number_in_one_part_settles_the_other_part(tmp_path: Path) -> None:
    # audit R4: the first row was read on its own, so the axis began at 1.0, 1000.5, ...
    text = "1,000\t5\t6\n1,000.5\t6\t7\n1,001\t7\t8\n1,001.5\t8\t9\n"
    table = read_table(write(tmp_path, text, "t.tsv"))
    assert list(table.columns) == ["1000", "1000.5", "1001", "1001.5"]
    text = "id\t1,000\t1,002\na\t1,234.5\t2\nb\t3\t4\n"
    table = read_table(write(tmp_path, text, "t.tsv"))
    assert list(table.columns) == ["id", "1000", "1002"]
    assert table.decimal == "."
    text = "id;Fat;Ash\na;1.234;1.234,5\nb;2.345;2,5\n"
    assert values(read_table(write(tmp_path, text)), "Fat") == [1234.0, 2345.0]


@pytest.mark.parametrize(
    ("text", "decimal", "column", "expected"),
    [
        # 0.987 has a decimal point, so 1.234 beside it is not 1234
        ("id;Fat;Dens\na;1.234,5;1.234\nb;2.345,5;0.987\n", ",", "Dens", [1.234, 0.987]),
        ('id,Fat,N\na,"1,234","1,234.5"\nb,"0,987",9.5\n', None, "Fat", ["1,234", "0,987"]),
        # one number in another style does not turn the decimal commas around
        ("id;Fat;C\na;12,5;1\nb;13,5;1,234.5\n", None, "Fat", [12.5, 13.5]),
    ],
)
def test_numbers_that_disagree_are_not_guessed(
    tmp_path: Path, text: str, decimal: Literal[",", "."] | None, column: str, expected: list[Any]
) -> None:
    table = read_table(write(tmp_path, text), decimal=decimal)
    assert values(table, column) == expected


def test_an_id_with_a_number_before_the_comma_stays_whole(tmp_path: Path) -> None:
    text = "Sample 1,100.5\nSample 2,200.5\nSample 3,300.5\n"
    assert read_table(write(tmp_path, text)).delimiter == ","


def test_grouped_numbers_do_not_change_the_other_reading_rules(tmp_path: Path) -> None:
    # "1,234" may still be 1.234 or 1234 when nothing in the file says which
    table = read_table(write(tmp_path, 'id,Fat,Ash\na,"1,234",1\nb,"2,345",2\n'))
    assert values(table, "Fat") == ["1,234", "2,345"]
    # wrong groups are no number, and IDs stay as written
    text = 'id,Fat\n"1,234.5","12,34.5"\n"1,235.5","1,2345.6"\n'
    table = read_table(write(tmp_path, text))
    assert values(table, "id") == ["1,234.5", "1,235.5"]
    assert values(table, "Fat") == ["12,34.5", "1,2345.6"]


# orientation

COLUMNS = "Wavelength,S1,S2,S3\n1100,0.1,0.4,0.7\n1102,0.2,0.5,0.8\n1104,0.3,0.6,NA\n"


def test_samples_in_columns_are_found_by_a_monotonic_first_column(tmp_path: Path) -> None:
    table = read_table(write(tmp_path, COLUMNS))
    assert table.orientation == "columns"
    assert table.orientation_reason == "strictly_monotonic_first_column"
    assert list(table.columns) == ["sample", "1100", "1102", "1104"]
    assert values(table, "sample") == ["S1", "S2", "S3"]
    np.testing.assert_array_equal(table.columns["1104"], [0.3, 0.6, np.nan])
    assert table.suggested_roles["sample_id"] == "sample"
    spectral = table.suggested_roles["spectral_columns"]
    assert spectral is not None
    assert (spectral["from"], spectral["to"], spectral["count"]) == ("1100", "1104", 3)


@pytest.mark.parametrize(
    "text",
    [
        "Wavenumber;S1;S2\n1104,5;0,1;0,2\n1102,5;0,3;0,4\n1100,5;0,5;0,6\n",  # descending, commas
        "Wavelength,S1,S2,\n1100,0.1,0.2,\n1102,0.3,0.4,\n1104,0.5,0.6,\n",  # trailing delimiter
    ],
)
def test_samples_in_columns_variants(tmp_path: Path, text: str) -> None:
    table = read_table(write(tmp_path, text))
    assert table.orientation == "columns"
    assert values(table, "sample") == ["S1", "S2"]
    assert table.n_columns == 4


@pytest.mark.parametrize(
    "text",
    [
        "Sample,Fat,Protein\n1,2.5,3\n2,2.6,4\n3,2.7,5\n",  # a known ID column
        "No,Fat,Protein\n1,2.5,3\n2,2.6,4\n3,2.7,5\n",  # row numbers
        "Run,1100,1102\n10,0.1,0.2\n20,0.3,0.4\n30,0.5,0.6\n",  # a spectral header
        "Dose,Origin,Fat\n10,FR,1\n20,DE,2\n30,FR,3\n",  # a text column
        "Wavelength,Fat,Protein\n10,1,2\n30,3,4\n20,5,6\n",  # an axis name, but not monotonic
        "Wavelength,Fat,Protein\n10,1,2\n20,3,4\n",  # two rows prove nothing
        "Sample No,Fat,Protein\n101,2.5,3\n102,2.6,4\n103,2.7,5\n",  # increasing sample numbers
        "Dose,Fat,Protein\n10,1,2\n20,3,4\n30,5,6\n",  # an increasing lab value
        "Max shift,Fat,Protein\n10,1,2\n20,3,4\n30,5,6\n",  # more than an axis name
    ],
)
def test_samples_stay_in_rows_without_strong_signs(tmp_path: Path, text: str) -> None:
    table = read_table(write(tmp_path, text))
    assert (table.orientation, table.orientation_reason) == ("rows", None)
    assert table.n_rows == text.count("\n") - 1


@pytest.mark.parametrize(
    "corner",
    [
        "", " ", "x", "Axis", "nm", "cm-1", "CM^-1", "um", "\u00b5m", "\u03bcm", "eV",
        "Wavelength (nm)", "wavelength_nm", "Wavenumbers / cm-1", "Raman shift [cm\u207b\u00b9]",
        "Freq.", "Frequency", "Energy (eV)", "X-axis", "wn", "WN (cm-1)",
    ],
)  # fmt: skip
def test_the_corner_cell_names_the_axis_of_samples_in_columns(tmp_path: Path, corner: str) -> None:
    table = read_table(write(tmp_path, COLUMNS.replace("Wavelength", corner)))
    assert table.orientation == "columns"
    assert values(table, "sample") == ["S1", "S2", "S3"]


@pytest.mark.parametrize(("corner", "id_column"), [("x", "x"), ("", "column_1"), ("nm", "S2")])
def test_a_table_with_the_id_column_in_its_header_is_not_turned(
    tmp_path: Path, corner: str, id_column: str
) -> None:
    path = write(tmp_path, COLUMNS.replace("Wavelength", corner))
    assert read_table(path).orientation == "columns"
    table = read_table(path, id_column=id_column)
    assert table.orientation == "rows"
    assert id_column in table.columns
    # the ID column of the turned table is not in the header of the file
    assert read_table(path, id_column="sample").orientation == "columns"


def test_an_explicit_orientation_overrides_the_guess(tmp_path: Path) -> None:
    rows = read_table(write(tmp_path, COLUMNS), orientation="rows")
    assert (rows.orientation, rows.orientation_reason) == ("rows", None)
    assert list(rows.columns) == ["Wavelength", "S1", "S2", "S3"]
    assert rows.n_rows == 3
    # a text row (class) and two wavelengths: no guess, but the user can say so
    path = write(tmp_path, "x,S1,S2\nclass,a,b\n1100,0.1,0.2\n1102,0.3,0.4\n")
    assert read_table(path).orientation == "rows"
    table = read_table(path, orientation="columns")
    assert (table.orientation, table.orientation_reason) == ("columns", None)
    assert values(table, "class") == ["a", "b"]
    assert values(table, "1102") == [0.3, 0.4]


def test_a_headerless_axis_file_has_its_samples_in_columns(tmp_path: Path) -> None:
    path = write(tmp_path, "1100,0.1,0.4\n1102,0.2,0.5\n1104,0.3,0.6\n1106,0.3,0.6\n")
    for table in (read_table(path), read_table(path, orientation="columns")):
        assert table.orientation == "columns"
        assert list(table.columns) == ["1100", "1102", "1104", "1106"]
        assert table.n_rows == 2


# header row


def test_header_row_skips_the_rows_above_it(tmp_path: Path) -> None:
    text = "Lab,Run 7\nOperator,X\nSample,1100,1102\nA,0.1,0.2\nB,0.3,0.4\n"
    path = write(tmp_path, text)
    with pytest.raises(VibeChemError):
        read_table(path)  # the rows differ in length
    table = read_table(path, header_row=3)
    assert table.title_rows == ("Lab Run 7", "Operator X")
    assert list(table.columns) == ["Sample", "1100", "1102"]
    assert table.n_rows == 2
    semicolons = write(tmp_path, "a, b, c\nSample;1100;1102\nA;0.1;0.2\n")
    assert read_table(semicolons, header_row=2).delimiter == ";"


def test_header_row_makes_an_all_number_row_the_header(tmp_path: Path) -> None:
    path = write(tmp_path, "1,2\n3,4\n5,6\n")
    assert list(read_table(path).columns) == ["1", "3", "5"]  # headerless: axis and one spectrum
    table = read_table(path, header_row=1)
    assert (list(table.columns), table.n_rows) == (["1", "2"], 2)


def test_header_row_must_leave_data(tmp_path: Path) -> None:
    path = write(tmp_path, "Sample,Fat\nA,1\n")
    with pytest.raises(ValueError, match="header_row"):
        read_table(path, header_row=0)
    for row in (2, 9):
        with pytest.raises(VibeChemError) as exc:
            read_table(path, header_row=row)
        assert exc.value.params["reason"] == "empty"


def test_an_unknown_encoding_is_a_value_error(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="encoding"):
        read_table(write(tmp_path, "a,b\n1,2\n"), encoding="no-such-codec")


# read_files options


def test_read_files_passes_the_options_to_the_table_reader(tmp_path: Path) -> None:
    book = xlsx(tmp_path, {"A": [["Sample", "Fat"], ["x", 1]], "B": [["Sample", "pH"], ["y", 7]]})
    table = read_files([book], sheet="B")
    assert (table.sheet, table.sheets) == ("B", ("A", "B"))
    assert values(table, "pH") == [7.0]
    text = write(tmp_path, "t\nSample|Fat\nx|1,5\n")
    table = read_files([text], delimiter="|", decimal=",", header_row=2, encoding="utf-8")
    assert (table.delimiter, table.decimal, table.encoding) == ("|", ",", "utf-8")
    assert values(table, "Fat") == [1.5]
    # the sheet concerns the Excel file only
    both = read_files([book, write(tmp_path, "Sample,pH\nz,6\n", "b.csv")], sheet="B")
    assert values(both, "pH") == [7.0, 6.0]
    with pytest.raises(ValueError, match="sheet"):
        read_files([text], sheet="B")


def test_stacked_files_report_the_rules_they_share(tmp_path: Path) -> None:
    a = write(tmp_path, "Sample,1100,1102\nA,0.1,0.2\n", "a.csv")
    b = write(tmp_path, "Sample;1100;1102\nB;0.1;0.2\n", "b.csv")
    table = read_files([a, b])
    assert (table.encoding, table.delimiter, table.decimal) == ("utf-8", None, ".")
    assert table.orientation == "rows"


# join

SPECTRA = "Sample,1100,1102\n01,0.1,0.2\n02,0.3,0.4\n03,0.5,0.6\n"


def join(*paths: Path, **options: Any) -> TableImport:
    return read_files(paths, combine="join", **options)


def test_join_pairs_the_rows_by_sample_id(tmp_path: Path) -> None:
    a = write(tmp_path, SPECTRA, "a.csv")
    b = write(tmp_path, "ID,Fat,Origin\n03,3.5,FR\n01,1.5,DE\n09,9.5,IT\n", "b.csv")
    table = join(a, b)
    assert SOURCE_FILE not in table.columns
    assert list(table.columns) == ["Sample", "Fat", "Origin", "1100", "1102"]
    # no row is lost: 02 has no lab value, 09 no spectrum
    assert values(table, "Sample") == ["01", "02", "03", "09"]
    np.testing.assert_array_equal(table.columns["Fat"], [1.5, np.nan, 3.5, 9.5])
    assert values(table, "Origin") == ["DE", "", "FR", "IT"]
    np.testing.assert_array_equal(table.columns["1100"], [0.1, 0.3, 0.5, np.nan])
    roles = table.suggested_roles
    assert (roles["sample_id"], roles["y"], roles["metadata"]) == ("Sample", ["Fat"], ["Origin"])


@pytest.mark.parametrize("name", ["Sample No", "x"])
def test_join_of_a_lab_table_with_increasing_sample_numbers(tmp_path: Path, name: str) -> None:
    a = write(tmp_path, f"{name},1100,1102\n101,0.1,0.2\n102,0.3,0.4\n103,0.5,0.6\n", "a.csv")
    b = write(tmp_path, f"{name},Fat,Protein\n103,3.5,13\n102,2.5,12\n101,1.5,11\n", "b.csv")
    table = join(a, b, join_column=name)
    assert values(table, name) == ["101", "102", "103"]
    assert values(table, "Fat") == [1.5, 2.5, 3.5]
    assert values(table, "Protein") == [11.0, 12.0, 13.0]


def test_join_repeats_the_lab_value_for_every_replicate(tmp_path: Path) -> None:
    a = write(tmp_path, "Sample,1100,1102\nA,1,2\nB,3,4\nA,5,6\n", "a.csv")
    b = write(tmp_path, "Sample,Fat\nB,20\nA,10\n", "b.csv")
    assert values(join(a, b), "Fat") == [10.0, 20.0, 10.0]
    with pytest.raises(ValueError, match="Duplicate sample IDs"):
        join(b, a)  # which of the two A rows?


def test_join_of_two_spectral_ranges_suggests_one_and_no_y(tmp_path: Path) -> None:
    a = write(tmp_path, "Sample,1100,1102\nA,1,2\nB,3,4\n", "nir.csv")
    b = write(tmp_path, "Sample,400,405,410\nB,5,6,7\nA,8,9,10\n", "raman.csv")
    table = join(a, b)
    assert list(table.columns) == ["Sample", "1100", "1102", "400", "405", "410"]
    assert values(table, "400") == [8.0, 5.0]
    spectral = table.suggested_roles["spectral_columns"]
    assert spectral is not None
    assert (spectral["from"], spectral["to"], spectral["count"]) == ("400", "410", 3)
    assert table.suggested_roles["y"] == []


def test_join_stops_when_no_id_matches(tmp_path: Path) -> None:
    a = write(tmp_path, SPECTRA, "a.csv")
    b = write(tmp_path, "Sample,Fat\n1,1.5\n2,2.5\n7,3.5\n", "b.csv")
    with pytest.raises(VibeChemError) as exc:
        join(a, b)
    assert exc.value.code == IMPORT_FILE_INVALID
    assert exc.value.params == {"reason": "no_id_match", "leading_zero_matches": 2}
    table = join(a, b, normalize_numeric_ids=True)
    assert values(table, "Sample") == ["01", "02", "03", "7"]
    np.testing.assert_array_equal(table.columns["Fat"], [1.5, 2.5, np.nan, 3.5])
    twice = write(tmp_path, "Sample,Fat\n1,1.5\n01,2.5\n", "c.csv")
    with pytest.raises(ValueError, match="leading zeros"):
        join(a, twice, normalize_numeric_ids=True)


def test_join_column_keeps_its_leading_zeros(tmp_path: Path) -> None:
    a = write(tmp_path, "Sample,Code,1100,1102\nA,007,1,2\nB,008,3,4\n", "a.csv")
    b = write(tmp_path, "Sample,Code,Fat\nX,7,1.5\nY,8,2.5\n", "b.csv")
    with pytest.raises(VibeChemError) as exc:
        join(a, b, join_column="Code")
    assert exc.value.params["leading_zero_matches"] == 2
    lab = write(tmp_path, "Code,Fat\n008,2.5\n007,1.5\n", "c.csv")
    table = join(a, lab, join_column="Code")
    assert values(table, "Code") == ["007", "008"]
    assert values(table, "Fat") == [1.5, 2.5]
    assert table.suggested_roles["sample_id"] == "Code"
    with pytest.raises(ValueError, match="Nope"):
        join(a, lab, join_column="Nope")


def test_join_refuses_two_columns_of_one_name(tmp_path: Path) -> None:
    a = write(tmp_path, "Sample,Fat\nA,1\n", "a.csv")
    with pytest.raises(VibeChemError) as exc:
        join(a, a)
    assert exc.value.params == {"reason": "duplicate_column", "column": "Fat"}


def test_join_needs_a_sample_id_in_every_file(tmp_path: Path) -> None:
    a = write(tmp_path, SPECTRA, "a.csv")
    b = write(tmp_path, "Origin,Fat\nFR,1\nFR,2\n", "b.csv")
    with pytest.raises(ValueError, match=r"b\.csv"):
        join(a, b)


# output ports of data.dataset


@pytest.mark.parametrize("params", [{}, {"output_ports": ""}, {"output_ports": "  "}])
def test_a_dataset_node_has_one_output_by_default(params: dict[str, Any]) -> None:
    assert dataset_output_ports(params) == ("spectra",)


def test_a_dataset_node_names_its_output_ports() -> None:
    assert dataset_output_ports({"output_ports": "nir, raman_2"}) == ("nir", "raman_2")


@pytest.mark.parametrize(
    "ports",
    ["NIR", "nir,", "nir,nir", "2nd", "a b", 5, "nir,train", "test"],  # train/test: row subsets
)
def test_bad_output_ports_are_a_parameter_error(ports: object) -> None:
    with pytest.raises(ParamError) as exc:
        dataset_output_ports({"output_ports": ports})
    assert exc.value.code == "BLOCK_PARAM_INVALID"
    assert exc.value.params["param_id"] == "output_ports"
