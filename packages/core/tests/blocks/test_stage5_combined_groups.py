# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage5_combined_groups.py
"""Combined Replicate/Factor grouping (Cultivar by Farm, DATA_MODEL.md §4.2) in the
averaging, splitting, SNR and grouped cross-validation blocks."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.data.average import Average, AverageParams
from vibechem_core.blocks.explore.snr import SNR, SNRParams
from vibechem_core.blocks.split import combined_group_labels
from vibechem_core.blocks.split.by_group import ByGroupParams, SplitByGroup
from vibechem_core.blocks.stats._common import extract_group_labels
from vibechem_core.blocks.validate.folds import (
    GroupKFold,
    GroupKFoldParams,
    MonteCarloCV,
    MonteCarloParams,
)
from vibechem_core.data import Axis, FoldSet, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_reference

CULTIVAR = ["C1", "C1", "C2", "C2", "C1", "C1", "C2", "C2"]
FARM = ["F1", "F1", "F1", "F1", "F2", "F2", "F2", "F2"]
REPLICATE = ["R1", "R2", "R1", "R2", "R1", "R2", "R1", "R2"]
X = "\u00d7"  # the multiplication sign that joins combined labels
COMBINED = [f"{c} {X} {f}" for c, f in zip(CULTIVAR, FARM, strict=True)]
OFFSET = 100


def _dataset(
    groups: list[str] | None = None,
    classes: list[str] | None = None,
    metadata: dict[str, np.ndarray] | None = None,
) -> SpectralDataset:
    n = len(CULTIVAR)
    return SpectralDataset(
        # Rows 2i and 2i + 1 are 2 apart, so a pair has mean 4i + 1 (+ column) and SD sqrt(2)
        np.arange(n)[:, None] * 2.0 + np.arange(3.0),
        Axis(np.array([1000.0, 1100.0, 1200.0]), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n) + OFFSET,
        source_id="ds",
        group_ids=groups,
        classes=classes,
        class_column=None if classes is None else "cls",
        metadata={"Cultivar": np.array(CULTIVAR), "Farm": np.array(FARM), **(metadata or {})},
    )


def _average(data: SpectralDataset, column: str) -> object:
    values = {"group_by": "metadata", "group_column": column}
    return Average().apply(data, parse_params(AverageParams, values))


def _snr(data: SpectralDataset, column: str) -> object:
    values = {"group_by": "metadata", "group_column": column}
    return SNR().apply(data, parse_params(SNRParams, values))


def _by_group(data: SpectralDataset, column: str) -> object:
    values = {"group_by": "metadata", "group_column": column, "select_by": "count", "n_test": 1}
    return SplitByGroup().apply(data, parse_params(ByGroupParams, values))


def _group_kfold(data: SpectralDataset, column: str) -> FoldSet:
    values = {"group_by": "metadata", "group_column": column, "k": 2}
    return GroupKFold().apply(data, parse_params(GroupKFoldParams, values))


def _monte_carlo(data: SpectralDataset, column: str) -> FoldSet:
    values = {"group_by": "metadata", "group_column": column, "n_splits": 6}
    return MonteCarloCV().apply(data, parse_params(MonteCarloParams, values))


BLOCKS: list[Callable[[SpectralDataset, str], object]] = [
    _average,
    _snr,
    _by_group,
    _group_kfold,
    _monte_carlo,
]


def _assert_no_leak(folds: FoldSet, labels: list[str]) -> None:
    for f in folds.folds:
        train = {labels[int(r) - OFFSET] for r in f.train}
        validation = {labels[int(r) - OFFSET] for r in f.validation}
        assert train
        assert validation
        assert not train & validation


# The shared helper ------------------------------------------------------------------


def test_the_class_column_is_found_by_its_own_name_like_a_factor() -> None:
    """The import window sends the first factor as the class column (DATA_MODEL.md §9.2)."""
    data = _dataset(classes=CULTIVAR)
    assert combined_group_labels(data, "cls, Farm") == COMBINED
    assert extract_group_labels(data, "metadata", "cls") == CULTIVAR
    assert list(data.label_columns()) == ["Cultivar", "Farm", "cls"]
    assert "cls" not in _dataset().label_columns()
    with pytest.raises(ParamError):
        combined_group_labels(_dataset(), "cls, Farm")


@pytest.mark.parametrize("column", ["Cultivar, Farm", "Cultivar,Farm", " Cultivar ,, Farm, "])
def test_columns_are_joined_in_the_listed_order(column: str) -> None:
    labels = combined_group_labels(_dataset(), column)
    assert labels == COMBINED
    assert labels[0] == "C1 \u00d7 F1"


def test_single_column_label_is_unchanged() -> None:
    data = _dataset(metadata={"plot": np.array([1.0, 1.0, 2.0, 2.0, 3.5, 3.5, 4.0, 4.0])})
    assert combined_group_labels(data, "Cultivar") == CULTIVAR
    assert combined_group_labels(data, "plot") == ["1", "1", "2", "2", "3.5", "3.5", "4", "4"]
    assert combined_group_labels(data, "Farm, plot")[4] == f"F2 {X} 3.5"


@pytest.mark.parametrize("replicate", ["__replicate__", "group_ids"])
def test_replicate_combines_with_a_factor(replicate: str) -> None:
    data = _dataset(groups=REPLICATE)
    want = [f"{r} {X} {f}" for r, f in zip(REPLICATE, FARM, strict=True)]
    assert combined_group_labels(data, f"{replicate}, Farm") == want
    assert combined_group_labels(data, replicate) == REPLICATE


def test_metadata_column_wins_over_the_replicate_alias() -> None:
    data = _dataset(groups=REPLICATE, metadata={"group_ids": np.array(FARM)})
    assert combined_group_labels(data, "group_ids") == FARM


def test_column_whose_own_name_has_a_comma_still_works() -> None:
    data = _dataset(metadata={"Dose, mg/L": np.array([1, 1, 2, 2, 3, 3, 4, 4])})
    assert combined_group_labels(data, "Dose, mg/L") == ["1", "1", "2", "2", "3", "3", "4", "4"]


# Errors, the same in every block ----------------------------------------------------


@pytest.mark.parametrize("block", BLOCKS)
@pytest.mark.parametrize(
    "column", ["", " , ", "missing", "Cultivar, missing", "Farm, Farm", "Farm, Cultivar, Farm"]
)
def test_bad_group_column_is_a_param_error(
    block: Callable[[SpectralDataset, str], object], column: str
) -> None:
    with pytest.raises(ParamError) as err:
        block(_dataset(groups=REPLICATE), column)
    assert err.value.code == BLOCK_PARAM_INVALID
    assert dict(err.value.params) == {"param_id": "group_column", "reason": "constraint"}


@pytest.mark.parametrize("bad", [np.array([1.0] * 7 + [np.nan]), np.array(["a"] * 7 + [" "])])
def test_blank_or_non_finite_cell_in_any_column_is_a_param_error(bad: np.ndarray) -> None:
    with pytest.raises(ParamError) as err:
        combined_group_labels(_dataset(metadata={"k": bad}), "Farm, k")
    assert dict(err.value.params) == {"param_id": "group_column", "reason": "constraint"}


@pytest.mark.parametrize("block", BLOCKS)
@pytest.mark.parametrize("groups", [None, ["", *REPLICATE[1:]]])
def test_replicate_needs_every_group_label(
    block: Callable[[SpectralDataset, str], object], groups: list[str] | None
) -> None:
    with pytest.raises(BlockInputError) as err:
        block(_dataset(groups=groups), "__replicate__, Farm")
    assert err.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert dict(err.value.params) == {"port_id": "spectra", "requirement": "groups"}


# The five blocks --------------------------------------------------------------------


def test_average_by_combined_factors_matches_hand_means() -> None:
    params = parse_params(AverageParams, {"group_by": "metadata", "group_column": "Cultivar, Farm"})
    out = Average().apply(_dataset(), params)
    assert out.sample_ids == out.group_ids == tuple(COMBINED[::2])
    assert out.row_index.tolist() == [100, 102, 104, 106]
    for label, actual, expected in zip(COMBINED[::2], out.X[:, 0], (1, 5, 9, 13), strict=True):
        assert_reference(
            method=f"Average by Cultivar and Farm ({label})",
            dataset="hand calculation",
            actual=float(actual),
            expected=expected,
            rtol=0.0,
            atol=1e-12,
            source="Pair means of 0, 2, ..., 14",
        )


def test_average_keeps_the_replicate_of_rows_it_does_not_mix() -> None:
    temp = np.array([20, 20, 20, 20, 30, 30, 30, 30])
    out = _average(_dataset(groups=REPLICATE, metadata={"temp": temp}), "__replicate__, temp")
    assert isinstance(out, SpectralDataset)
    assert out.sample_ids == (f"R1 {X} 20", f"R2 {X} 20", f"R1 {X} 30", f"R2 {X} 30")
    assert out.group_ids == ("R1", "R2", "R1", "R2")
    # both temperatures of a Replicate stay on one side of a grouped split
    folds = GroupKFold().apply(out, parse_params(GroupKFoldParams, {"k": 2}))
    assert folds.groups_respected is True
    label = {int(r): g for r, g in zip(out.row_index, out.group_ids or (), strict=True)}
    for f in folds.folds:
        assert not {label[int(r)] for r in f.train} & {label[int(r)] for r in f.validation}
    # ... and splitting by temperature is reported as breaking the Replicates
    assert _group_kfold(out, "temp").groups_respected is False


@pytest.mark.parametrize(
    ("groups", "expected"),
    [
        (None, COMBINED[::2]),
        (REPLICATE, COMBINED[::2]),  # every pair mixes R1 and R2
        ([""] * 8, COMBINED[::2]),  # no label to keep
        (["P1", "P1", "P2", "P2", "P1", "P1", "P2", "P3"], ["P1", "P2", "P1", COMBINED[6]]),
    ],
)
def test_average_labels_a_group_that_mixes_replicates_with_its_own_name(
    groups: list[str] | None, expected: list[str]
) -> None:
    out = _average(_dataset(groups=groups), "Cultivar, Farm")
    assert isinstance(out, SpectralDataset)
    assert out.group_ids == tuple(expected)
    assert out.sample_ids == tuple(COMBINED[::2])


def test_snr_by_combined_factors_matches_hand_values() -> None:
    params = parse_params(SNRParams, {"group_by": "metadata", "group_column": "Cultivar, Farm"})
    out = SNR().apply(_dataset(), params)
    assert out.group_ids == tuple(COMBINED[::2])
    for label, actual, mean in zip(COMBINED[::2], out.X[:, 0], (1, 5, 9, 13), strict=True):
        assert_reference(
            method=f"SNR by Cultivar and Farm ({label})",
            dataset="hand calculation",
            actual=float(actual),
            expected=mean / 2**0.5,
            rtol=1e-12,
            atol=0.0,
            source="Pair mean over the pair SD (ddof = 1) sqrt(2)",
        )


def test_split_by_group_holds_out_a_named_combination() -> None:
    values = {"group_by": "metadata", "group_column": "Cultivar, Farm", "test_groups": f"C2 {X} F1"}
    out = SplitByGroup().apply(_dataset(), parse_params(ByGroupParams, values))
    assert out["test"].row_index.tolist() == [102, 103]
    assert out["train"].row_index.tolist() == [100, 101, 104, 105, 106, 107]
    assert out["folds"].groups_respected is True


@pytest.mark.parametrize("groups", [None, REPLICATE])
@pytest.mark.parametrize("shuffle", [True, False])
def test_group_kfold_keeps_combined_groups_whole(groups: list[str] | None, shuffle: bool) -> None:
    values = {
        "k": 4,
        "shuffle": shuffle,
        "group_by": "metadata",
        "group_column": "Cultivar, Farm",
    }
    folds = GroupKFold().apply(_dataset(groups=groups), parse_params(GroupKFoldParams, values))
    assert folds.scheme == "group_kfold"
    # Every Cultivar by Farm pair holds R1 and R2, so its folds split both Replicates
    assert folds.groups_respected is (groups is None)
    _assert_no_leak(folds, COMBINED)
    # k = number of combined groups: every fold validates exactly one pair of rows
    pairs = sorted(sorted(f.validation.tolist()) for f in folds.folds)
    assert pairs == [[100, 101], [102, 103], [104, 105], [106, 107]]


@pytest.mark.parametrize("groups", [None, REPLICATE])
def test_monte_carlo_keeps_combined_groups_whole(groups: list[str] | None) -> None:
    folds = _monte_carlo(_dataset(groups=groups), "Cultivar, Farm")
    assert folds.n_repeats == 6
    assert folds.groups_respected is (groups is None)
    _assert_no_leak(folds, COMBINED)
    assert all(f.validation.size == 2 for f in folds.folds)  # ceil(0.25 * 4 groups) = 1 pair


@pytest.mark.parametrize("block", [_group_kfold, _monte_carlo])
def test_cv_by_replicate_and_factor(block: Callable[[SpectralDataset, str], FoldSet]) -> None:
    labels = [f"{r} {X} {f}" for r, f in zip(REPLICATE, FARM, strict=True)]
    folds = block(_dataset(groups=REPLICATE), "__replicate__, Farm")
    assert (
        folds.groups_respected is False
    )  # R1 is on both farms: "R1 x F1" may train, "R1 x F2" not
    _assert_no_leak(folds, labels)


@pytest.mark.parametrize("block", [_group_kfold, _monte_carlo])
@pytest.mark.parametrize(
    ("groups", "column", "respected"),
    [
        (None, "Cultivar, Farm", True),
        # one Replicate per row pair, nested inside Cultivar by Farm, and inside Farm alone
        (["P1", "P1", "P2", "P2", "P3", "P3", "P4", "P4"], "Cultivar, Farm", True),
        (["P1", "P1", "P2", "P2", "P3", "P3", "P4", "P4"], "Farm", True),
        (["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"], "Cultivar, Farm", True),
        # Replicates measured on both farms: a Farm split puts each in training and validation
        (REPLICATE, "Farm", False),
        (["P1", "P2", "P3", "P4", "P1", "P2", "P3", "P4"], "Cultivar, Farm", False),
    ],
)
def test_groups_respected_is_about_the_replicates(
    block: Callable[[SpectralDataset, str], FoldSet],
    groups: list[str] | None,
    column: str,
    respected: bool,
) -> None:
    folds = block(_dataset(groups=groups), column)
    assert folds.groups_respected is respected
    if groups is not None and respected:
        _assert_no_leak(folds, groups)


def test_one_split_replicate_in_one_fold_is_enough() -> None:
    groups = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P1"]  # only P1 is on both farms
    assert _group_kfold(_dataset(groups=groups), "Farm").groups_respected is False


@pytest.mark.parametrize(
    ("block", "params_type"), [(GroupKFold, GroupKFoldParams), (MonteCarloCV, MonteCarloParams)]
)
def test_cv_by_classes(block: Any, params_type: type[Any]) -> None:
    labels = ["A", "A", "B", "B", "C", "C", "D", "D"]
    values = {"k": 2} if params_type is GroupKFoldParams else {"n_splits": 4}
    params = parse_params(params_type, {**values, "group_by": "classes"})
    folds = block().apply(_dataset(classes=labels), params)
    assert folds.groups_respected is True
    _assert_no_leak(folds, labels)
    with pytest.raises(BlockInputError) as err:
        block().apply(_dataset(), params)
    assert dict(err.value.params) == {"port_id": "spectra", "requirement": "classes"}


def test_monte_carlo_ignores_the_grouping_when_not_group_aware() -> None:
    values = {
        "n_splits": 5,
        "group_aware": False,
        "group_by": "metadata",
        "group_column": "Cultivar, Farm",
    }
    data = _dataset(groups=REPLICATE)
    folds = MonteCarloCV().apply(data, parse_params(MonteCarloParams, values))
    plain = MonteCarloCV().apply(
        data, parse_params(MonteCarloParams, {"n_splits": 5, "group_aware": False})
    )
    assert folds.groups_respected is False
    for a, b in zip(folds.folds, plain.folds, strict=True):
        assert a.validation.tolist() == b.validation.tolist()
