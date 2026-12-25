# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage6_transform_scale.py
"""``data.transform_columns`` and the unified ``preprocess.scale`` (Stage 6.5)."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    State,
    load_state,
    param_specs,
    parse_params,
    save_state,
)
from vibechem_core.blocks.data.transform_columns import TransformColumns, TransformColumnsParams
from vibechem_core.blocks.model.pls import PLS, PLSParams, original_y
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_COLUMNS
from vibechem_core.blocks.preprocess.scaling import (
    Autoscale,
    MeanCentre,
    Pareto,
    RangeScale,
    Scale,
    ScaleParams,
    ScalingParams,
    inverse_y,
)
from vibechem_core.blocks.preprocess.shift_scale import ShiftScale, ShiftScaleParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.testing import assert_close

NAN = float("nan")
LEGACY = {
    "mean_centre": MeanCentre,
    "autoscale": Autoscale,
    "pareto": Pareto,
    "range_scale": RangeScale,
}


def make_dataset(
    *,
    y: Any = ((1.0, 4.0), (10.0, NAN), (100.0, 16.0)),
    metadata: dict[str, Any] | None = None,
) -> SpectralDataset:
    y = None if y is None else np.asarray(y, dtype=np.float64)
    k = 0 if y is None else int(y.shape[1])
    n = 3 if y is None else int(y.shape[0])
    if metadata is None:
        metadata = {
            "dose": np.arange(1, n + 1),
            "site": np.array([f"p{i}" for i in range(n)]),
            "ok": np.ones(n, dtype=bool),
        }
    return SpectralDataset(
        np.random.default_rng(65).normal(size=(n, 4)),
        Axis(np.array([4000.0, 3000.0, 2000.0, 1000.0]), "cm-1"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n) + 7,
        source_id="ds_test",
        group_ids=[f"g{i // 2}" for i in range(n)],
        y=y,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["mg/kg"] * k,
        classes=["a"] * n,
        class_column="kind",
        metadata=metadata,
        history=["Import"],
    )


def transform(data: SpectralDataset, **params: Any) -> SpectralDataset:
    return TransformColumns().apply(data, parse_params(TransformColumnsParams, params))


def assert_same_except_columns(out: SpectralDataset, data: SpectralDataset) -> None:
    np.testing.assert_array_equal(out.X, data.X)
    np.testing.assert_array_equal(out.axis.values, data.axis.values)
    np.testing.assert_array_equal(out.row_index, data.row_index)
    for name in ("source_id", "sample_ids", "group_ids", "classes", "class_column", "signal_unit"):
        assert getattr(out, name) == getattr(data, name), name


# ---- data.transform_columns ----------------------------------------------------------


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"method": "log10"}, [0.0, 1.0, 2.0]),
        ({"method": "ln"}, [0.0, 2.302585092994046, 4.605170185988092]),
        ({"method": "sqrt", "offset": 21.0}, [22.0**0.5, 31.0**0.5, 11.0]),
        ({"method": "power"}, [1.0, 100.0, 10000.0]),
        ({"method": "power", "exponent": -1.0, "offset": 1.0}, [0.5, 1 / 11, 1 / 101]),
        ({"method": "inverse", "offset": -2.0}, [-1.0, 0.125, 1 / 98]),
    ],
)
def test_every_method_on_one_y_column(params: dict[str, Any], expected: list[float]) -> None:
    data = make_dataset()
    out = transform(data, columns="c0", **params)
    assert out.y is not None
    assert data.y is not None
    assert_close(out.y[:, 0], expected, rtol=1e-12, atol=1e-12, name=str(params))
    np.testing.assert_array_equal(out.y[:, 1], data.y[:, 1])
    assert out.y_columns == ("c0", "c1")
    assert out.y_units == ("", "mg/kg")  # log10(mg/kg) is no longer mg/kg
    assert_same_except_columns(out, data)
    assert out.history[0] == "Import"
    assert out.history[1].startswith(
        f"TransformColumns(target=y, columns=c0, method={params['method']}, "
    )


def test_empty_columns_means_every_y_column_and_nan_stays_nan() -> None:
    out = transform(make_dataset())
    assert out.y is not None
    assert_close(
        out.y, [[0, np.log10(4)], [1, NAN], [2, np.log10(16)]], rtol=1e-12, atol=0, name="all y"
    )
    # numpy gives nan ** 0 = 1, which would invent a value
    out = transform(make_dataset(), method="power", exponent=0.0)
    assert out.y is not None
    assert np.isnan(out.y[1, 1])


def test_append_adds_y_columns_without_unit() -> None:
    data = make_dataset()
    out = transform(data, columns=" c1 , c1", method="sqrt", overwrite=False)
    assert out.y is not None
    assert data.y is not None
    assert out.y_columns == ("c0", "c1", "c1_sqrt")
    assert out.y_units == ("mg/kg", "mg/kg", "")
    np.testing.assert_array_equal(out.y[:, :2], data.y)
    np.testing.assert_array_equal(out.y[:, 2], [2.0, NAN, 4.0])


def test_metadata_overwrite_and_append() -> None:
    data = make_dataset()
    assert data.metadata is not None
    out = transform(data, target="metadata", columns="dose", method="power")
    assert out.metadata is not None
    assert list(out.metadata) == ["dose", "site", "ok"]
    assert out.metadata["dose"].dtype == np.float64
    np.testing.assert_array_equal(out.metadata["dose"], [1.0, 4.0, 9.0])
    np.testing.assert_array_equal(out.metadata["site"], data.metadata["site"])
    np.testing.assert_array_equal(out.y, data.y)
    assert_same_except_columns(out, data)

    out = transform(data, target="metadata", columns="dose", method="power", overwrite=False)
    assert out.metadata is not None
    assert list(out.metadata) == ["dose", "site", "ok", "dose_power"]
    np.testing.assert_array_equal(out.metadata["dose"], [1, 2, 3])
    np.testing.assert_array_equal(out.metadata["dose_power"], [1.0, 4.0, 9.0])


@pytest.mark.parametrize(
    ("params", "values", "param_id", "constraint"),
    [
        ({"method": "log10"}, [1.0, 0.0], "method", "values + offset must be > 0"),
        ({"method": "ln", "offset": -2.0}, [3.0, 2.0], "method", "values + offset must be > 0"),
        ({"method": "sqrt"}, [0.0, -1.0], "method", "values + offset must be >= 0"),
        ({"method": "inverse", "offset": 1.0}, [1.0, -1.0], "method", "values + offset must be != 0"),
        ({"method": "inverse"}, [1.0, 1e-310], "method", None),  # overflows
        ({"method": "power", "exponent": 0.5}, [1.0, -1.0], "exponent", None),
        ({"method": "power", "exponent": -1.0}, [1.0, 0.0], "exponent", None),
        ({"method": "power", "exponent": 400.0}, [1.0, 10.0], "exponent", None),
    ],
)  # fmt: skip
def test_values_outside_the_domain_are_rejected(
    params: dict[str, Any], values: list[float], param_id: str, constraint: str | None
) -> None:
    expected = {"param_id": param_id, "reason": "constraint"}
    if constraint is not None:
        expected["constraint"] = constraint
    as_y = make_dataset(y=[[v] for v in [*values, NAN]])
    as_metadata = make_dataset(metadata={"m": np.array([*values, NAN])})
    for data, where in ((as_y, {}), (as_metadata, {"target": "metadata", "columns": "m"})):
        with pytest.raises(ParamError) as info:
            transform(data, **params, **where)
        assert info.value.code == BLOCK_PARAM_INVALID
        assert dict(info.value.params) == expected


def test_boundary_values_that_are_allowed() -> None:
    data = make_dataset(y=[[0.0], [-2.0], [3.0]])
    for params, expected in (
        ({"method": "sqrt", "offset": 2.0}, [2.0**0.5, 0.0, 5.0**0.5]),
        ({"method": "power", "exponent": 3.0}, [0.0, -8.0, 27.0]),
    ):
        out = transform(data, **params)
        assert out.y is not None
        assert_close(out.y[:, 0], expected, rtol=1e-12, atol=0, name=str(params))


@pytest.mark.parametrize("method", ["log10", "ln", "sqrt", "power", "inverse"])
def test_infinite_metadata_is_rejected(method: str) -> None:
    for inf in (np.inf, -np.inf):
        data = make_dataset(metadata={"m": np.array([1.0, 2.0, inf])})
        with pytest.raises(ParamError):
            transform(data, target="metadata", columns="m", method=method)


@pytest.mark.parametrize(
    "params",
    [
        {"columns": "nope"},
        {"columns": "c0, dose"},  # metadata column, target y
        {"target": "metadata"},  # empty
        {"target": "metadata", "columns": " , "},
        {"target": "metadata", "columns": "nope"},
        {"target": "metadata", "columns": "c0"},
        {"target": "metadata", "columns": "site"},  # text
        {"target": "metadata", "columns": "ok"},  # boolean
    ],
)
def test_unusable_columns_are_rejected(params: dict[str, Any]) -> None:
    with pytest.raises(ParamError) as info:
        transform(make_dataset(), **params)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "columns", "reason": "constraint"}


@pytest.mark.parametrize("target", ["y", "metadata"])
def test_append_rejects_a_name_that_is_taken(target: str) -> None:
    source = "c0" if target == "y" else "dose"
    data = make_dataset(metadata={"dose": np.ones(3), f"{source}_log10": np.ones(3)})
    with pytest.raises(ParamError) as info:
        transform(data, target=target, columns=source, overwrite=False)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "overwrite", "reason": "constraint"}


def test_y_target_needs_y() -> None:
    with pytest.raises(BlockInputError) as info:
        transform(make_dataset(y=None))
    assert info.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert dict(info.value.params) == {"port_id": "spectra", "requirement": "y"}


# ---- preprocess.scale ----------------------------------------------------------------


def scaling_data(n: int = 12, seed: int = 3) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    return make_dataset(y=rng.normal(5.0, 2.0, size=(n, 2)))


def assert_same_state(actual: State, expected: State) -> None:
    assert dict(actual.values) == dict(expected.values)
    assert list(actual.arrays) == list(expected.arrays)
    for name, array in expected.arrays.items():
        np.testing.assert_array_equal(actual.arrays[name], array, err_msg=name)


@pytest.mark.parametrize("target", ["X", "y"])
@pytest.mark.parametrize("method", list(LEGACY))
def test_scale_equals_the_separate_block_bit_for_bit(method: str, target: str) -> None:
    train, new = scaling_data(), scaling_data(5, seed=4)
    params = parse_params(ScaleParams, {"method": method, "target": target})
    old_params = ScalingParams(target)
    state = Scale().fit(train, params)
    old_state = LEGACY[method]().fit(train, old_params)
    assert_same_state(state, old_state)
    out = Scale().apply(new, params, state)
    old = LEGACY[method]().apply(new, old_params, old_state)
    np.testing.assert_array_equal(out.X, old.X)
    np.testing.assert_array_equal(out.y, old.y)
    assert out.history == ("Import", f"Scale(method={method}, target={target})")


def test_shift_scale_equals_the_separate_block_bit_for_bit() -> None:
    data = scaling_data()
    for offset, scale in ((0.1, 0.01), (-3.7, -1.3), (2.0, 0.0), (0.0, 1.0)):
        values = {"offset": offset, "scale": scale}
        params = parse_params(ScaleParams, {"method": "shift_scale", **values})
        out = Scale().apply(data, params, Scale().fit(data, params))
        old = ShiftScale().apply(data, parse_params(ShiftScaleParams, values))
        np.testing.assert_array_equal(out.X, old.X)
        np.testing.assert_array_equal(out.y, data.y)


@pytest.mark.parametrize("method", [*LEGACY, "shift_scale"])
def test_y_target_round_trips_through_a_saved_state(method: str, tmp_path: Path) -> None:
    train, new = scaling_data(), scaling_data(5, seed=4)
    params = parse_params(
        ScaleParams, {"method": method, "target": "y", "offset": 3.0, "scale": -0.25}
    )
    save_state(Scale().fit(train, params), tmp_path / "state")
    state = load_state(tmp_path / "state")
    out = Scale().apply(new, params, state)
    assert out.y is not None
    assert new.y is not None
    np.testing.assert_array_equal(out.X, new.X)
    if method == "shift_scale":
        np.testing.assert_array_equal(out.y, -0.25 * new.y + 3.0)
    assert_close(inverse_y(state, out.y), new.y, rtol=1e-12, atol=1e-12, name="inverse_y")


@pytest.mark.parametrize("method", [*LEGACY, "shift_scale"])
def test_scaling_y_refuses_an_empty_cell(method: str) -> None:
    """One empty cell made the whole scaled column empty; the import accepts such files."""
    data = scaling_data()
    assert data.y is not None
    y = data.y.copy()
    y[1, 0] = np.nan
    params = parse_params(ScaleParams, {"method": method, "target": "y"})
    with pytest.raises(BlockInputError) as info:
        Scale().fit(replace(data, y=y), params)
    assert info.value.code == BLOCK_MISSING_VALUES
    Scale().fit(replace(data, y=y), parse_params(ScaleParams, {"method": method}))  # X only


@pytest.mark.parametrize("scale", [0.0, 1e-320])  # audit R9: 1 / 1e-320 is infinite
def test_shift_scale_of_y_without_an_inverse_is_rejected(scale: float) -> None:
    params = parse_params(ScaleParams, {"method": "shift_scale", "target": "y", "scale": scale})
    with pytest.raises(ParamError) as info:
        Scale().fit(scaling_data(), params)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "scale", "reason": "constraint", "constraint": "scale != 0",
    }  # fmt: skip


@pytest.mark.parametrize("method", list(LEGACY))
def test_scale_state_works_as_the_pls_y_transform(method: str) -> None:
    train = scaling_data()
    params = parse_params(ScaleParams, {"method": method, "target": "y"})
    old_params = ScalingParams("y")
    pls = parse_params(PLSParams, {"n_components": 2, "n_components_mode": "fixed"})
    state, old_state = Scale().fit(train, params), LEGACY[method]().fit(train, old_params)
    model = PLS().fit(Scale().apply(train, params, state), pls, y_transform=state)
    old = PLS().fit(
        LEGACY[method]().apply(train, old_params, old_state), pls, y_transform=old_state
    )
    assert_same_state(model, old)
    assert model.values["y_transform"] is True


@pytest.mark.parametrize("algorithm", ["nipals", "simpls"])
@pytest.mark.parametrize(
    ("offset", "scale"), [(3.0, 0.25), (3.0, -0.25), (0.0, -1.0), (100.0, 1.0)]
)
def test_shift_scale_of_y_works_as_the_pls_y_transform(
    offset: float, scale: float, algorithm: str, tmp_path: Path
) -> None:
    """PLS with one Y column does not change with an affine map of y (METHODS.md#y-scaling)."""
    rng = np.random.default_rng(5)
    train = make_dataset(y=rng.normal(5.0, 2.0, size=(12, 1)))
    params = parse_params(
        ScaleParams, {"method": "shift_scale", "target": "y", "offset": offset, "scale": scale}
    )
    pls = parse_params(
        PLSParams, {"n_components": 2, "n_components_mode": "fixed", "algorithm": algorithm}
    )
    save_state(Scale().fit(train, params), tmp_path / "state")
    state = load_state(tmp_path / "state")
    scaled = Scale().apply(train, params, state)
    model = PLS().fit(scaled, pls, y_transform=state)
    plain = PLS().fit(train, pls)
    assert_close(
        PLS().apply(scaled, pls, model)["y_pred_c0"],
        PLS().apply(train, pls, plain)["y_pred_c0"],
        rtol=1e-10, atol=1e-12, name="predictions in original units",
    )  # fmt: skip
    assert train.y is not None
    assert_close(original_y(model, scaled), train.y, rtol=1e-12, atol=1e-12, name="original_y")


@pytest.mark.parametrize(("offset", "scale"), [(3.0, 0.25), (3.0, -0.25), (0.0, -1.0), (0.0, 2.0)])
@pytest.mark.parametrize("centred", [False, True])
def test_y_that_did_not_come_through_shift_scale_is_rejected(
    offset: float, scale: float, centred: bool
) -> None:
    y = np.array([[-2.0], [-1.0], [0.0], [1.0], [2.0]])  # -y has the same mean, SD and range
    raw = make_dataset(y=y if centred else y + 5.0)
    params = parse_params(
        ScaleParams, {"method": "shift_scale", "target": "y", "offset": offset, "scale": scale}
    )
    state = Scale().fit(raw, params)
    other = raw.subset(np.arange(4))  # scaled by a transform that was fitted on other rows
    pls = parse_params(PLSParams, {"n_components": 1, "n_components_mode": "fixed"})
    for spectra in (raw, Scale().apply(other, params, state)):
        with pytest.raises(BlockInputError) as info:
            PLS().fit(spectra, pls, y_transform=state)
        assert info.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
        assert info.value.params["requirement"] == "y_scaled_by_transform"


def test_a_negative_scale_does_not_switch_the_centring_check_off() -> None:
    """A state without the ``shift_scale`` mark must be centred, whatever its sign."""
    raw = scaling_data()
    state = State(
        {"target": "y", "y_columns": ["c0", "c1"]},
        {"mean": np.array([1.0, 1.0]), "scale": np.array([-2.0, -2.0])},
    )
    with pytest.raises(BlockInputError) as info:
        PLS().fit(raw, PLSParams(n_components=2), y_transform=state)
    assert info.value.params["requirement"] == "y_scaled_by_transform"


def test_scale_keeps_the_input_checks_and_warnings() -> None:
    data = scaling_data()
    flat = data.with_X(np.column_stack([data.X[:, :3], np.ones(12)]))
    with pytest.warns(VibeChemWarning) as record:
        Scale().fit(flat, ScaleParams())
    message = record[0].message
    assert isinstance(message, VibeChemWarning)
    assert message.code == BLOCK_CONSTANT_COLUMNS
    assert dict(message.params) == {"columns": [3]}
    cut = data.with_X(data.X[:, :3], axis=Axis(data.axis.values[:3], "cm-1"))
    for method in ("autoscale", "shift_scale"):
        on_x = parse_params(ScaleParams, {"method": method})
        with pytest.raises(BlockInputError) as info:
            Scale().apply(cut, on_x, Scale().fit(data, on_x))
        assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH
        on_y = parse_params(ScaleParams, {"method": method, "target": "y"})
        with pytest.raises(BlockInputError) as info:
            Scale().fit(make_dataset(y=None), on_y)
        assert info.value.code == BLOCK_INPUT_REQUIREMENT_MISSING


def test_metadata_of_both_blocks() -> None:
    meta = Scale.metadata()
    assert (meta.block_id, meta.version, meta.icon) == (
        "preprocess.scale", "1.0.0", "glyph-autoscale",
    )  # fmt: skip
    assert meta.fitted is True
    assert [p.port_id for p in meta.outputs] == ["spectra", "transform"]
    meta = TransformColumns.metadata()
    assert (meta.block_id, meta.version, meta.icon) == (
        "data.transform_columns", "1.0.0", "glyph-transform",
    )  # fmt: skip
    assert meta.fitted is False


def ui(block: type[Block]) -> dict[str, tuple[bool, str | None, bool]]:
    """The Block Panel metadata of every parameter (DATA_MODEL.md §9.4)."""
    return {k: (s.essential, s.control, s.preview) for k, s in param_specs(block.params_type)}


def test_block_panel_metadata_of_both_blocks() -> None:
    assert ui(Scale) == {
        "method": (True, "segmented", True),
        "target": (True, "segmented", True),
        "offset": (True, None, True),
        "scale": (True, None, True),
    }
    assert ui(TransformColumns) == {
        "target": (True, "segmented", True),
        "columns": (True, "column_picker", True),
        "method": (True, "segmented", True),
        "exponent": (True, "slider", True),
        "offset": (False, None, True),
        "overwrite": (False, None, True),
    }
