# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage1_6_block_guards.py
"""Regression tests for the Phase 7 faults T10 (despike width), B06, B08, B11, B26, B30, B40,
B46, B48, B52 (block guards) and R125 (Kennard-Stone/SPXY input guards)."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, parse_params
from vibechem_core.blocks.explore.correlation import Correlation, CorrelationParams
from vibechem_core.blocks.explore.integrate import BandIntegration, IntegrateParams
from vibechem_core.blocks.explore.snr import SNR, SNRParams
from vibechem_core.blocks.preprocess import (
    BLOCK_AXIS_NOT_UNIFORM,
    BLOCK_CONSTANT_COLUMNS,
    BLOCK_CONSTANT_SPECTRA,
)
from vibechem_core.blocks.preprocess.convert import Convert, ConvertParams
from vibechem_core.blocks.preprocess.despike import Despike, DespikeParams
from vibechem_core.blocks.preprocess.emsc import EMSC, EMSCParams
from vibechem_core.blocks.preprocess.smooth import Smooth, SmoothParams
from vibechem_core.blocks.select.spa import SPA, SPAParams
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE, BLOCK_MISSING_VALUES
from vibechem_core.blocks.split.by_column import ByColumnParams, SplitByColumn
from vibechem_core.blocks.split.duplex import Duplex, DuplexParams
from vibechem_core.blocks.split.kennard_stone import KennardStone, KennardStoneParams
from vibechem_core.blocks.split.random_split import RandomSplit, RandomSplitParams
from vibechem_core.blocks.split.spxy import SPXY
from vibechem_core.blocks.validate.folds import MonteCarloCV, MonteCarloParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.metrics import METRIC_UNDEFINED
from vibechem_core.testing import assert_close


def make_dataset(
    X: Any,
    *,
    axis: Any = None,
    unit: str = "absorbance",
    y: Any = None,
    groups: list[str] | None = None,
    metadata: dict[str, Any] | None = None,
) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(X, dtype=np.float64))
    n, p = int(x.shape[0]), int(x.shape[1])
    y_arr = None if y is None else np.asarray(y, dtype=np.float64).reshape(n, -1)
    k = 0 if y_arr is None else int(y_arr.shape[1])
    return SpectralDataset(
        x,
        Axis(np.arange(1000.0, 1000.0 + p) if axis is None else np.asarray(axis), "cm-1"),
        signal_unit=unit,
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y_arr,
        y_columns=[f"y{i}" for i in range(k)],
        y_units=["%"] * k,
        group_ids=groups,
        metadata=metadata,
    )


def collect(block: Block, data: SpectralDataset, params: Any) -> tuple[Any, dict[str, Any]]:
    """``apply`` output and the coded warnings as ``{code: params}``."""
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        out = block.apply(data, params)
    assert all(isinstance(w.message, VibeChemWarning) for w in caught)
    messages: list[Any] = [w.message for w in caught]
    return out, {m.code: dict(m.params) for m in messages}


# --- T10: despike width -----------------------------------------------------------------

P = 300
INDEX: NDArray[np.float64] = np.arange(P, dtype=np.float64)
NOISE = 0.003


def gaussian(centre: float, fwhm: float) -> NDArray[np.float64]:
    sigma = fwhm / (2 * np.sqrt(2 * np.log(2)))
    return np.exp(-(((INDEX - centre) / sigma) ** 2) / 2)


BROAD = 0.8 * gaussian(80, 30) + gaussian(200, 45)
RAMAN = BROAD + np.random.default_rng(5).normal(scale=NOISE, size=P)


def despike(row: NDArray[np.float64], **kw: Any) -> NDArray[np.float64]:
    return Despike().apply(make_dataset(row, unit="counts"), parse_params(DespikeParams, kw)).X[0]


@pytest.mark.parametrize("width", [1, 2, 3, 4, 5])
@pytest.mark.parametrize("sign", [1.0, -1.0])
@pytest.mark.parametrize("position", [20, 68, 140, 200])  # background, flank, valley, band top
def test_t10_default_removes_spikes_of_one_to_five_channels(
    width: int, sign: float, position: int
) -> None:
    shape = np.array([0.7, 1.0, 0.8, 1.2, 0.6])[:width] * sign
    x = RAMAN.copy()
    x[position : position + width] += shape
    out = despike(x)
    spike = np.zeros(P, dtype=bool)
    spike[position : position + width] = True
    assert np.array_equal(out[~spike], RAMAN[~spike])
    assert np.abs(out[spike] - BROAD[spike]).max() < 0.08  # 6 % of the largest spike


def test_t10_wider_features_and_steps_are_kept() -> None:
    x = RAMAN.copy()
    x[20:26] += 1.0  # six channels
    x[250:] += 1.0  # a step
    assert np.array_equal(despike(x), x)
    assert np.array_equal(despike(x, max_width=6)[250:], x[250:])
    assert np.abs(despike(x, max_width=6)[20:26]).max() < 0.05


@pytest.mark.parametrize("fwhm", [4.0, 5.0, 7.0, 10.0, 20.0])
@pytest.mark.parametrize("shift", [0.0, 0.25, 0.5])
def test_t10_real_bands_are_kept_by_default(fwhm: float, shift: float) -> None:
    x = RAMAN + 2.0 * gaussian(140 + shift, fwhm)
    assert np.array_equal(despike(x), x)


@pytest.mark.parametrize("shift", [0.0, 0.25, 0.5])
def test_t10_narrow_raman_peak_is_kept_when_max_width_is_three(shift: float) -> None:
    x = RAMAN + 2.0 * gaussian(140 + shift, 3.0)
    assert np.array_equal(despike(x, max_width=3), x)
    spiked = x.copy()
    spiked[30:33] += 1.0
    out = despike(spiked, max_width=3)  # the spike goes, the narrow peak stays
    assert np.array_equal(out[34:], x[34:])
    assert np.abs(out[30:33] - BROAD[30:33]).max() < 0.05


def test_t10_narrow_peak_needs_the_lower_setting() -> None:
    x = RAMAN + 2.0 * gaussian(140, 3.0)  # five channels carry it: the default takes it
    assert despike(x)[140] < 1.0
    x4 = RAMAN.copy()
    x4[30:34] += 1.0
    assert np.array_equal(despike(x4, max_width=3), x4)


def test_t10_clean_points_between_two_spikes_are_kept() -> None:
    x = RAMAN.copy()
    x[20:23] += 1.0
    x[25:28] += 1.0
    out = despike(x)
    assert np.array_equal(out[23:25], RAMAN[23:25])
    assert np.abs(out[[20, 21, 22, 25, 26, 27]]).max() < 0.05


def test_t10_parameter() -> None:
    entries = {p["param_id"]: p for p in Despike.metadata().to_detail_dict()["params"]}  # type: ignore[union-attr]
    assert entries["max_width"]["default"] == 5
    assert entries["max_width"]["min"] == 1
    data = make_dataset(RAMAN)
    step = Despike().apply(data, parse_params(DespikeParams, {"max_width": 3})).history[-1]
    assert "max_width=3" in step


# --- B06: correlation -------------------------------------------------------------------


def test_b06_constant_wavelength_and_constant_y_warn() -> None:
    # 0.1 * 3 rows: the mean is not exactly 0.1, so a plain variance test misses the constant
    X = [[1.0, 0.1], [2.0, 0.1], [4.0, 0.1]]
    data = make_dataset(X, y=[[1.0, 0.1], [2.0, 0.1], [4.0, 0.1]])
    out, warned = collect(Correlation(), data, CorrelationParams())
    assert_close(out["r_y0"][0], 1.0, rtol=1e-12, atol=0)
    assert np.isnan(out["r_y0"][1])
    assert np.isnan(out["r_y1"]).all()
    assert warned[BLOCK_CONSTANT_COLUMNS] == {"columns": [1]}
    assert warned[METRIC_UNDEFINED] == {"metric": "r_y1", "reason": "constant_y"}


def test_b06_all_constant_y_is_an_error() -> None:
    data = make_dataset([[1.0, 3.0], [2.0, 5.0]], y=[1.0, 1.0])
    with pytest.raises(BlockInputError) as info:
        Correlation().apply(data, CorrelationParams())
    assert info.value.code == BLOCK_CONSTANT_RESPONSE


def test_b06_matrix_modes() -> None:
    X = [[1.0, 2.0, 0.1], [2.0, 1.0, 0.1], [0.1, 0.1, 0.1]]
    out, warned = collect(Correlation(), make_dataset(X), CorrelationParams(mode="variables"))
    assert np.isnan(out["1002.0"]).all()
    assert warned == {BLOCK_CONSTANT_COLUMNS: {"columns": [2]}}
    out, warned = collect(Correlation(), make_dataset(X), CorrelationParams(mode="samples"))
    assert np.isnan(out["s2"]).all()
    assert warned == {BLOCK_CONSTANT_SPECTRA: {"rows": [2]}}


# --- B08: integrate ---------------------------------------------------------------------


@pytest.mark.parametrize("n_baselines", [1, 3])
def test_b08_baseline_ranges_must_pair_with_ranges(n_baselines: int) -> None:
    values = {
        "method": "area_separate_baseline",
        "ranges": [[1000.0, 1002.0], [1003.0, 1005.0]],
        "baseline_ranges": [[1000.0, 1005.0]] * n_baselines,
    }
    with pytest.raises(ParamError) as info:
        BandIntegration().apply(
            make_dataset(np.ones((2, 6))), parse_params(IntegrateParams, values)
        )
    assert info.value.code == BLOCK_PARAM_INVALID
    assert info.value.params["param_id"] == "baseline_ranges"
    del values["baseline_ranges"]  # not given: the whole axis for every band
    out = BandIntegration().apply(
        make_dataset(np.ones((2, 6))), parse_params(IntegrateParams, values)
    )
    assert len(out) == 4


# --- B11: SNR ---------------------------------------------------------------------------


def test_b11_zero_sd_and_single_replicate_warn() -> None:
    X = [[10.0, 0.1], [12.0, 0.1], [14.0, 0.1], [8.0, 4.0]]
    data = make_dataset(X, groups=["A", "A", "A", "B"])
    out, warned = collect(SNR(), data, SNRParams())
    assert_close(out.X[0, 0], 6.0, rtol=1e-12, atol=0)
    assert np.isnan(out.X[0, 1])
    assert np.isnan(out.X[1]).all()
    assert warned[BLOCK_CONSTANT_COLUMNS] == {"columns": [1]}
    assert warned[METRIC_UNDEFINED] == {"metric": "snr", "reason": "n_lt_2", "class": "B"}

    _, warned = collect(SNR(), data, SNRParams(output="std"))
    assert warned == {METRIC_UNDEFINED: {"metric": "std", "reason": "n_lt_2", "class": "B"}}
    out, warned = collect(SNR(), data, SNRParams(ddof=0))  # one replicate: SD 0, SNR undefined
    assert np.isnan(out.X[1]).all()
    assert set(warned) == {BLOCK_CONSTANT_COLUMNS, METRIC_UNDEFINED}
    for params in (SNRParams(output="mean"), SNRParams(output="std", ddof=0)):
        out, warned = collect(SNR(), data, params)
        assert np.isfinite(out.X).all()
        assert not warned


# --- B26: convert -----------------------------------------------------------------------


@pytest.mark.parametrize("unit", ["absorbance", "Absorbance", "log(1/R)", "kubelka_munk"])
@pytest.mark.parametrize(
    ("conversion", "expected"),
    [
        ("transmittance_to_absorbance", "transmittance"),
        ("reflectance_to_log_inverse", "reflectance"),
        ("reflectance_to_kubelka_munk", "reflectance"),
    ],
)
def test_b26_converted_signal_warns(unit: str, conversion: str, expected: str) -> None:
    data = make_dataset([[0.5, 0.4]], unit=unit)
    _, warned = collect(Convert(), data, ConvertParams(conversion=conversion))
    assert warned == {"MODEL_SIGNAL_UNIT_MISMATCH": {"expected": expected, "found": unit}}


def test_b26_matching_or_unnamed_units_do_not_warn() -> None:
    for unit, conversion in (
        ("transmittance", "transmittance_to_absorbance"),
        ("arbitrary", "transmittance_to_absorbance"),
        ("absorbance", "absorbance_to_transmittance"),
        ("reflectance", "reflectance_to_log_inverse"),
    ):
        data = make_dataset([[0.5, 0.4]], unit=unit)
        assert not collect(Convert(), data, ConvertParams(conversion=conversion))[1]


# --- B30: EMSC --------------------------------------------------------------------------


def test_b30_too_high_order_names_the_order() -> None:
    train = np.vstack([RAMAN, 1.2 * RAMAN + 0.1])
    with pytest.raises(ParamError) as info:
        EMSC().fit(make_dataset(train), EMSCParams(order=60))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert info.value.params["param_id"] == "order"
    assert info.value.params["value"] == 60
    constraint = str(info.value.params["constraint"])
    assert constraint.startswith("order <= ")
    highest = int(constraint.removeprefix("order <= "))
    assert 10 < highest < 60
    EMSC().fit(make_dataset(train), EMSCParams(order=highest))  # the named limit works


def test_b30_constant_reference_keeps_its_own_error() -> None:
    with pytest.raises(BlockInputError) as info:
        EMSC().fit(make_dataset(np.ones((2, P))), EMSCParams(order=60))
    assert info.value.code == BLOCK_CONSTANT_SPECTRA


# --- B40: smooth ------------------------------------------------------------------------


@pytest.mark.parametrize("method", ["moving_average", "median"])
def test_b40_window_longer_than_the_spectrum(method: str) -> None:
    data = make_dataset(np.ones((1, 401)))
    with pytest.raises(ParamError) as info:
        Smooth().apply(data, SmoothParams(method=method, window=999))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {"param_id": "window", "reason": "constraint", "value": 999}
    Smooth().apply(data, SmoothParams(method=method, window=401))


@pytest.mark.parametrize("method", ["gaussian", "moving_average", "median"])
def test_b40_uneven_axis_warns(method: str) -> None:
    axis = np.array([1.0, 2.0, 3.0, 4.0, 6.0])  # mean step 1.25, largest step 2: 60 %
    _, warned = collect(Smooth(), make_dataset(np.ones((1, 5)), axis=axis), SmoothParams(method))
    assert list(warned) == [BLOCK_AXIS_NOT_UNIFORM]
    assert_close(warned[BLOCK_AXIS_NOT_UNIFORM]["max_deviation"], 0.6, rtol=1e-12, atol=0)
    assert not collect(Smooth(), make_dataset(np.ones((1, 5))), SmoothParams(method))[1]
    assert not collect(Smooth(), make_dataset(np.ones((1, 1))), SmoothParams())[1]  # one point


# --- B46: SPA ---------------------------------------------------------------------------


def test_b46_more_segments_than_samples() -> None:
    rng = np.random.default_rng(1)
    X = rng.normal(size=(20, 4))
    data = make_dataset(X, y=X[:, 1] + 0.01 * rng.normal(size=20))
    with pytest.raises(ParamError) as info:
        SPA().fit(data, SPAParams(n_segments=99, max_variables=2))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "n_segments",
        "reason": "constraint",
        "constraint": "n_segments <= 20",
        "value": 99,
    }
    SPA().fit(data, SPAParams(n_segments=20, max_variables=2))  # leave-one-out


# --- B48: split by column ---------------------------------------------------------------


def test_b48_third_value_is_explained() -> None:
    column = np.array(["train", "test", "validation", "train", "spare"])
    data = make_dataset(np.eye(5), metadata={"split": column})
    with pytest.raises(ParamError) as info:
        SplitByColumn().apply(data, ByColumnParams(column="split"))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "column",
        "reason": "constraint",
        "constraint": "every row is 'train' or 'test'",
        "value": "validation",
    }


# --- B52: one group ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("block", "params"),
    [
        (RandomSplit(), RandomSplitParams()),
        (RandomSplit(), RandomSplitParams(stratify="y")),
        (KennardStone(), KennardStoneParams()),
        (SPXY(), KennardStoneParams()),
        (Duplex(), DuplexParams()),
        (MonteCarloCV(), MonteCarloParams()),
    ],
)
def test_b52_one_group_cannot_be_split_group_aware(block: Block, params: Any) -> None:
    rng = np.random.default_rng(2)
    data = make_dataset(rng.normal(size=(8, 3)), y=rng.normal(size=8), groups=["g"] * 8)
    with pytest.raises(ParamError) as info:
        block.apply(data, params)
    assert info.value.code == BLOCK_PARAM_INVALID
    assert dict(info.value.params) == {
        "param_id": "group_aware",
        "reason": "constraint",
        "constraint": "at least 2 groups",
    }


# --- R125: Kennard-Stone and SPXY inputs --------------------------------------------------


@pytest.mark.parametrize("block", [KennardStone(), SPXY()], ids=["ks", "spxy"])
@pytest.mark.parametrize("groups", [None, ["a", "a", "b", "b", "c", "c"]])
@pytest.mark.parametrize("where", ["X", "y"])
def test_r125_nan_never_reaches_the_distances(
    block: Block, groups: list[str] | None, where: str
) -> None:
    rng = np.random.default_rng(3)
    X, y = rng.normal(size=(6, 3)), rng.normal(size=(6, 1))
    (X if where == "X" else y)[2, 0] = np.nan
    with pytest.raises(BlockInputError) as info:
        block.apply(make_dataset(X, y=y, groups=groups), KennardStoneParams())
    assert info.value.code == BLOCK_MISSING_VALUES


@pytest.mark.parametrize("block", [KennardStone(), SPXY()], ids=["ks", "spxy"])
@pytest.mark.parametrize("space", ["x", "pca"])
@pytest.mark.parametrize("start", ["most_distant", "nearest_mean"])
def test_r125_two_samples_and_all_tied_spectra(block: Block, space: str, start: str) -> None:
    params = KennardStoneParams(space=space, start=start)
    two = block.apply(make_dataset([[1.0, 2.0], [3.0, 5.0]], y=[1.0, 2.0]), params)
    assert two["train"].n_samples == two["test"].n_samples == 1
    tied = block.apply(make_dataset(np.ones((8, 3)), y=np.arange(8.0)), params)
    fold = tied["folds"].folds[0]
    assert sorted([*fold.train, *fold.validation]) == list(range(8))
    assert fold.validation.size == 2
