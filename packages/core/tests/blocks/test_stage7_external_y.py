# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage7_external_y.py
"""Stage 7.4: Y (or classes) by its own wire, matched by ``sample_id``."""

from __future__ import annotations

from dataclasses import replace
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_INPUT_ROWS_MISMATCH,
    Block,
    State,
    parse_params,
)
from vibechem_core.blocks.model._external_y import attach_external_y
from vibechem_core.blocks.model.elastic_net import ElasticNet
from vibechem_core.blocks.model.knn import KNN
from vibechem_core.blocks.model.lasso import Lasso
from vibechem_core.blocks.model.lda import LDA
from vibechem_core.blocks.model.mlr import MLR
from vibechem_core.blocks.model.pca_lda import PCALDA
from vibechem_core.blocks.model.pcr import PCR
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.model.plsda import PLSDA
from vibechem_core.blocks.model.qda import QDA
from vibechem_core.blocks.model.ridge import Ridge
from vibechem_core.blocks.model.simca import SIMCA
from vibechem_core.blocks.preprocess.scaling import Autoscale, ScalingParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError

pytestmark = pytest.mark.filterwarnings("ignore::vibechem_core.errors.VibeChemWarning")

REGRESSION: list[type[Block]] = [PLS, PCR, MLR, Ridge, Lasso, ElasticNet]
CLASSIFIERS: list[type[Block]] = [PLSDA, LDA, PCALDA, QDA, KNN, SIMCA]
N, P = 30, 4


def dataset() -> SpectralDataset:
    """30 rows, 4 variables, two y columns and three classes of ten rows."""
    rng = np.random.default_rng(74)
    codes = np.arange(N) % 3
    X = rng.normal(size=(N, P)) + rng.normal(scale=3.0, size=(3, P))[codes]
    Y = X @ rng.normal(size=(P, 2)) + rng.normal(scale=0.1, size=(N, 2))
    return SpectralDataset(
        X,
        Axis(np.arange(1.0, P + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(N)],
        row_index=np.arange(N),
        source_id="ds_test",
        group_ids=[f"g{i // 2}" for i in range(N)],
        y=Y,
        y_columns=("protein", "moisture"),
        y_units=("%", "%"),
        classes=[("a", "b", "c")[c] for c in codes],
        class_column="variety",
        metadata={"operator": np.array(["x"] * N)},
    )


def bare(spectra: SpectralDataset) -> SpectralDataset:
    """The same spectra with neither y nor classes."""
    return replace(spectra, y=None, y_columns=(), y_units=(), classes=None, class_column=None)


def permutation() -> np.ndarray[Any, Any]:
    return np.random.default_rng(1).permutation(N)


def y_table(spectra: SpectralDataset, order: np.ndarray[Any, Any]) -> dict[str, Any]:
    assert spectra.y is not None
    return {
        "sample_id": np.array(spectra.sample_ids)[order],
        "protein": spectra.y[order, 0],
        "moisture": spectra.y[order, 1],
    }


def class_table(spectra: SpectralDataset, order: np.ndarray[Any, Any]) -> dict[str, Any]:
    return {
        "sample_id": np.array(spectra.sample_ids)[order],
        "variety": np.array(spectra.classes)[order],
    }


def defaults(block: type[Block]) -> Any:
    # PLS has a fixed LV count by default, which must fit the P variables
    values = {"n_components": P} if block is PLS else {}
    return parse_params(cast(Any, block.params_type), values)


def assert_same_bits(found: Any, expected: Any) -> None:
    assert found.dtype == expected.dtype
    assert found.shape == expected.shape
    if found.dtype.kind == "U":
        assert found.tolist() == expected.tolist()
    else:
        assert found.tobytes() == expected.tobytes()


def assert_same_model(block: type[Block], found: State, expected: State) -> None:
    assert found.values == expected.values
    assert found.arrays.keys() == expected.arrays.keys()
    for name in expected.arrays:
        assert_same_bits(found.arrays[name], expected.arrays[name])
    rows = dataset()
    params = defaults(block)
    predicted = block().apply(rows, params, found)
    for name, column in block().apply(rows, params, expected).items():
        assert_same_bits(predicted[name], column)


@pytest.mark.parametrize("block", REGRESSION + CLASSIFIERS)
def test_model_has_an_optional_y_port(block: type[Block]) -> None:
    ports = {p.port_id: p for p in block.metadata().inputs}
    assert (ports["y"].port_type, ports["y"].required) == ("Table", False)


@pytest.mark.parametrize("source", ["table", "spectra"])
@pytest.mark.parametrize("block", REGRESSION + CLASSIFIERS)
def test_permuted_y_wire_fits_the_same_model(block: type[Block], source: str) -> None:
    spectra = dataset()
    params = defaults(block)
    expected = block().fit(spectra, params)
    order = permutation()
    wired: Any = spectra.subset(order)
    if source == "table":
        make = y_table if block in REGRESSION else class_table
        wired = make(spectra, order)
    found = block().fit(bare(spectra), params, y=wired)
    assert_same_model(block, found, expected)


@pytest.mark.parametrize("block", [PLS, LDA])
def test_apply_accepts_a_wired_y_and_ignores_it(block: type[Block]) -> None:
    spectra = dataset()
    params = defaults(block)
    state = block().fit(spectra, params)
    plain = block().apply(bare(spectra), params, state)
    wired = block().apply(bare(spectra), params, state, y=spectra)
    for name, column in plain.items():
        assert_same_bits(wired[name], column)


def test_fold_rows_take_their_values_from_the_full_table() -> None:
    spectra = dataset()
    train = spectra.subset(np.arange(0, N, 2))
    found = attach_external_y(bare(train), y_table(spectra, permutation()), target="y")
    assert train.y is not None
    assert found.y is not None
    assert_same_bits(found.y, train.y)
    assert found.y_columns == ("protein", "moisture")


def test_wired_y_replaces_y_and_keeps_everything_else() -> None:
    spectra = dataset()
    table = {"sample_id": np.array(spectra.sample_ids), "operator": np.arange(N)}
    found = attach_external_y(spectra, table, target="y")
    assert found.y is not None
    np.testing.assert_array_equal(found.y[:, 0], np.arange(N))
    assert (found.y_columns, found.y_units) == (("operator",), ("",))
    assert found.metadata is not None
    assert "operator" not in found.metadata
    assert (found.sample_ids, found.group_ids, found.classes) == (
        spectra.sample_ids,
        spectra.group_ids,
        spectra.classes,
    )
    assert_same_bits(found.X, spectra.X)
    assert found.axis is spectra.axis


def test_y_columns_of_the_spectra_are_picked_from_a_wider_table() -> None:
    spectra = dataset()
    table = y_table(spectra, permutation()) | {"temperature": np.zeros(N)}
    found = attach_external_y(spectra, table, target="y")
    assert found.y is not None
    assert spectra.y is not None
    assert_same_bits(found.y, spectra.y)
    assert found.y_units == ("%", "%")


def test_numeric_sample_ids_match_as_text() -> None:
    spectra = replace(dataset(), sample_ids=[str(i) for i in range(N)])
    table = {"sample_id": np.arange(N, dtype=np.float64)[::-1], "protein": np.arange(N)[::-1]}
    found = attach_external_y(spectra, table, target="y")
    assert found.y is not None
    np.testing.assert_array_equal(found.y[:, 0], np.arange(N))


def test_no_y_wire_returns_the_spectra_itself() -> None:
    spectra = dataset()
    assert attach_external_y(spectra, None, target="y") is spectra


def test_y_by_wire_with_the_y_transform_of_the_same_rows() -> None:
    spectra = dataset()
    params = defaults(PLS)
    scaling = ScalingParams("y")
    state = Autoscale().fit(spectra, scaling)
    scaled = Autoscale().apply(spectra, scaling, state)
    expected = PLS().fit(scaled, params, y_transform=state)
    wired = scaled.subset(permutation())
    found = PLS().fit(bare(spectra), params, y_transform=state, y=wired)
    for name in expected.arrays:
        assert_same_bits(found.arrays[name], expected.arrays[name])


def _rows(found: int) -> dict[str, Any]:
    return {"port_id": "y", "other_port_id": "spectra", "n_common": found, "n_required": N}


def _without_row(table: dict[str, Any]) -> dict[str, Any]:
    return {name: column[1:] for name, column in table.items()}


def _with_repeated_id(table: dict[str, Any]) -> dict[str, Any]:
    ids = table["sample_id"].copy()
    ids[1] = ids[0]
    return table | {"sample_id": ids}


def _extra_repeated_row(table: dict[str, Any]) -> dict[str, Any]:
    return {name: np.concatenate([column, column[:1]]) for name, column in table.items()}


def _with_other_ids(table: dict[str, Any]) -> dict[str, Any]:
    return table | {"sample_id": np.array([f"z{i}" for i in range(N)])}


def _without_ids(table: dict[str, Any]) -> dict[str, Any]:
    return {name: column for name, column in table.items() if name != "sample_id"}


def _with_short_column(table: dict[str, Any]) -> dict[str, Any]:
    return table | {"protein": table["protein"][:-1]}


@pytest.mark.parametrize(
    ("change", "n_common"),
    [
        (_without_row, N - 1),
        (_with_repeated_id, N - 1),
        (_extra_repeated_row, N),
        (_with_other_ids, 0),
        (_without_ids, 0),
        (_with_short_column, 0),
    ],
    ids=["missing", "repeated", "repeated-extra", "no-overlap", "no-id-column", "short-column"],
)
def test_rows_that_cannot_be_matched_are_refused(change: Any, n_common: int) -> None:
    spectra = dataset()
    table = change(y_table(spectra, np.arange(N)))
    with pytest.raises(BlockInputError) as error:
        PLS().fit(spectra, PLSParams(), y=table)
    assert (error.value.code, error.value.params) == (BLOCK_INPUT_ROWS_MISMATCH, _rows(n_common))


@pytest.mark.parametrize("value", [np.nan, np.inf])
def test_a_missing_y_value_is_refused(value: float) -> None:
    spectra = dataset()
    table = y_table(spectra, np.arange(N))
    table["protein"] = np.where(np.arange(N) == 3, value, table["protein"])
    with pytest.raises(BlockInputError) as error:
        attach_external_y(spectra, table, target="y")
    assert (error.value.code, error.value.params) == (BLOCK_MISSING_VALUES, {"port_id": "y"})


@pytest.mark.parametrize("empty", ["", np.nan])
def test_a_missing_class_label_is_refused(empty: Any) -> None:
    spectra = dataset()
    labels = np.array([empty] + [1.0 if empty != "" else "a"] * (N - 1))
    table = {"sample_id": np.array(spectra.sample_ids), "variety": labels}
    with pytest.raises(BlockInputError) as error:
        attach_external_y(spectra, table, target="classes")
    assert (error.value.code, error.value.params) == (BLOCK_MISSING_VALUES, {"port_id": "y"})


def _ids_only() -> dict[str, Any]:
    return {"sample_id": np.array(dataset().sample_ids)}


@pytest.mark.parametrize(
    ("y_input", "target"),
    [
        (_ids_only(), "y"),
        (_ids_only() | {"protein": np.array(["n/a"] * N)}, "y"),
        (bare(dataset()), "y"),
        (_ids_only(), "classes"),
        (_ids_only() | {"a": np.zeros(N), "b": np.zeros(N)}, "classes"),
        (bare(dataset()), "classes"),
    ],
    ids=["no-column", "text-y", "dataset-no-y", "no-class", "two-classes", "dataset-no-classes"],
)
def test_a_y_input_without_a_usable_target_is_refused(y_input: Any, target: Any) -> None:
    spectra = replace(dataset(), class_column=None, classes=None)
    with pytest.raises(BlockInputError) as error:
        attach_external_y(spectra, y_input, target=target)
    assert error.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert error.value.params == {"port_id": "y", "requirement": target}
