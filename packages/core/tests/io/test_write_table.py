# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/io/test_write_table.py
"""CSV and Excel writers round-trip through the table reader (DATA_MODEL.md §2.9)."""

from __future__ import annotations

import csv
from pathlib import Path

import numpy as np
import openpyxl
import pytest

from vibechem_core.io import read_table, write_table

COLUMNS = [
    ("sample_id", np.array(["S1", "S2", "S3"], dtype=np.str_)),
    ("value", np.array([1.5, np.nan, -2.25])),
    ("count", np.array([1, 2, 3])),
]


@pytest.mark.parametrize(("fmt", "name"), [("csv", "data.csv"), ("xlsx", "data.xlsx")])
def test_a_written_table_reads_back_with_the_same_values(
    tmp_path: Path, fmt: str, name: str
) -> None:
    path = tmp_path / name
    write_table(path, COLUMNS, fmt)  # type: ignore[arg-type]
    assert path.is_file()

    table = read_table(path)
    assert list(table.columns) == ["sample_id", "value", "count"]
    assert table.columns["sample_id"].tolist() == ["S1", "S2", "S3"]
    assert table.columns["value"][0] == 1.5
    assert np.isnan(table.columns["value"][1])  # a non-finite value is an empty cell
    assert table.columns["value"][2] == -2.25
    assert table.columns["count"].tolist() == [1.0, 2.0, 3.0]


def test_csv_cells_are_text_in_the_shortest_round_trip_form(tmp_path: Path) -> None:
    path = tmp_path / "cells.csv"
    write_table(path, [("x", np.array([0.1, 1 / 3, np.inf]))], "csv")
    lines = path.read_text(encoding="utf-8").splitlines()
    assert lines[0] == "x"
    assert repr(0.1) == lines[1]
    assert repr(1 / 3) == lines[2]
    assert lines[3] == '""'  # an empty cell, quoted because it is the row's only field


@pytest.mark.parametrize("text", ["=1+1", "+A1", "-A1", "@SUM(A1)", "\tx", "\rx", "-1.2.3"])
def test_csv_text_that_a_spreadsheet_would_run_gets_a_quote_mark(tmp_path: Path, text: str) -> None:
    path = tmp_path / "formula.csv"
    write_table(path, [(text, np.array([text], dtype=object))], "csv")
    with path.open(encoding="utf-8", newline="") as f:
        assert list(csv.reader(f)) == [[f"'{text}"], [f"'{text}"]]  # the header too


def test_csv_numbers_keep_their_sign(tmp_path: Path) -> None:
    path = tmp_path / "numbers.csv"
    texts = np.array(["-1.23", "+5", "-.5", "-1e-05"], dtype=np.str_)
    write_table(path, [("-1", texts), ("x", np.array([-2.5, -1e-20, -3.0, 4.0]))], "csv")
    lines = path.read_text(encoding="utf-8").splitlines()
    assert lines == ["-1,x", "-1.23,-2.5", "+5,-1e-20", "-.5,-3.0", "-1e-05,4.0"]


def test_bad_columns_are_value_errors(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="at least one column"):
        write_table(tmp_path / "x.csv", [], "csv")
    with pytest.raises(ValueError, match="Duplicate column names"):
        write_table(tmp_path / "x.csv", [("a", np.array([1])), ("a", np.array([2]))], "csv")
    with pytest.raises(ValueError, match="differ in length"):
        write_table(tmp_path / "x.csv", [("a", np.array([1])), ("b", np.array([1, 2]))], "csv")
    with pytest.raises(ValueError, match="Unknown format"):
        write_table(tmp_path / "x.csv", [("a", np.array([1]))], "pdf")  # type: ignore[arg-type]
    assert not (tmp_path / "x.csv").exists()  # nothing half-written is left behind


def test_none_cell_in_csv_is_empty_not_literal_none(tmp_path: Path) -> None:
    path = tmp_path / "none.csv"
    write_table(path, [("a", np.array(["x", None], dtype=object)), ("b", np.array([1, 2]))], "csv")
    lines = path.read_text(encoding="utf-8").splitlines()
    assert lines == ["a,b", "x,1", ",2"]


def test_xlsx_rejects_more_than_16384_columns(tmp_path: Path) -> None:
    cols = [(f"c{i}", np.array([1.0])) for i in range(16_385)]
    with pytest.raises(ValueError, match="16,384"):
        write_table(tmp_path / "wide.xlsx", cols, "xlsx")
    assert not (tmp_path / "wide.xlsx").exists()


@pytest.mark.parametrize("text", ["=1+1", '=HYPERLINK("https://example.com")', "+A1", "@SUM(A1)"])
def test_xlsx_formula_like_text_is_stored_as_string_never_formula(
    tmp_path: Path, text: str
) -> None:
    path = tmp_path / "formula.xlsx"
    write_table(path, [(text, np.array([text], dtype=object))], "xlsx")
    book = openpyxl.load_workbook(path)
    sheet = book["data"]
    assert sheet["A1"].data_type == "s"
    assert sheet["A1"].value == text
    assert sheet["A2"].data_type == "s"
    assert sheet["A2"].value == text
