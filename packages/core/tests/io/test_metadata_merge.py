# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/io/test_metadata_merge.py
"""Tests for the metadata merge by sample ID (DATA_MODEL.md §2.5, T6.03b)."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType

import numpy as np
import pytest

from vibechem_core.io.metadata_merge import merge_metadata
from vibechem_core.io.table import TableImport


def table(**columns: object) -> TableImport:
    arrays = {name: np.array(values) for name, values in columns.items()}
    roles: Mapping[str, object] = {
        "sample_id": "Sample",
        "group_id": None,
        "class_label": None,
        "y": [],
        "metadata": [],
        "spectral_columns": None,
    }
    return TableImport("csv", MappingProxyType(arrays), roles, ())  # type: ignore[arg-type]


def test_rows_pair_by_sample_id_not_position() -> None:
    existing = {"Origin": np.array(["old", "old"])}
    merged = merge_metadata(
        ["S1", "S2"],
        existing,
        table(Sample=["S2", "S1"], Origin=["FR", "DE"], Year=[2020, 2021]),
        sample_id_column="Sample",
        metadata_columns=["Origin", "Year"],
    )
    assert merged.metadata["Origin"].tolist() == ["DE", "FR"]
    assert merged.metadata["Year"].tolist() == [2021, 2020]
    assert merged.matched == 2
    assert merged.unmatched_dataset == ()
    assert merged.unmatched_table == ()


def test_unmatched_ids_are_reported_on_both_sides() -> None:
    merged = merge_metadata(
        ["S1", "S2", "S3"],
        {"Origin": np.array(["a", "b", "c"])},
        table(Sample=["S3", "S9"], Origin=["new", "lost"]),
        sample_id_column="Sample",
        metadata_columns=["Origin"],
    )
    # the merged column wins for the whole dataset; unmatched samples get an empty value
    assert merged.metadata["Origin"].tolist() == ["", "", "new"]
    assert merged.matched == 1
    assert merged.unmatched_dataset == ("S1", "S2")
    assert merged.unmatched_table == ("S9",)


def test_numeric_metadata_stays_numeric_and_unmatched_rows_are_nan() -> None:
    merged = merge_metadata(
        ["S1", "S2"],
        None,
        table(Sample=["S1"], Year=[2020]),
        sample_id_column="Sample",
        metadata_columns=["Year"],
    )
    assert merged.metadata["Year"].dtype == np.float64
    assert np.isnan(merged.metadata["Year"][1])
    # other metadata columns are untouched
    kept = merge_metadata(["S1"], {"Group": np.array(["g"])}, table(Sample=["S1"], Year=[2020]),
                          sample_id_column="Sample", metadata_columns=["Year"])  # fmt: skip
    assert kept.metadata["Group"].tolist() == ["g"]


def test_numeric_sample_ids_match_their_text_form() -> None:
    merged = merge_metadata(
        ["1", "2"],
        None,
        table(Sample=[2.0, 1.0], Origin=["FR", "DE"]),
        sample_id_column="Sample",
        metadata_columns=["Origin"],
    )
    assert merged.metadata["Origin"].tolist() == ["DE", "FR"]


def test_duplicate_ids_unknown_columns_and_empty_list_are_errors() -> None:
    with pytest.raises(ValueError, match="Duplicate sample IDs"):
        merge_metadata(["S1"], None, table(Sample=["S1", "S1"], Origin=["FR", "FR"]),
                       sample_id_column="Sample", metadata_columns=["Origin"])  # fmt: skip
    with pytest.raises(ValueError, match="No column"):
        merge_metadata(["S1"], None, table(Sample=["S1"]),
                       sample_id_column="Sample", metadata_columns=["Origin"])  # fmt: skip
    with pytest.raises(ValueError, match="must not be empty"):
        merge_metadata(["S1"], None, table(Sample=["S1"]),
                       sample_id_column="Sample", metadata_columns=[])  # fmt: skip


def test_nan_or_empty_sample_id_is_rejected() -> None:
    with pytest.raises(ValueError, match="Empty sample ID"):
        merge_metadata(["1", "nan"], None, table(Sample=[1.0, np.nan], Origin=["DE", "FR"]),
                       sample_id_column="Sample", metadata_columns=["Origin"])  # fmt: skip
    with pytest.raises(ValueError, match="Empty sample ID"):
        merge_metadata(["S1"], None, table(Sample=["S1", "  "], Origin=["DE", "FR"]),
                       sample_id_column="Sample", metadata_columns=["Origin"])  # fmt: skip
