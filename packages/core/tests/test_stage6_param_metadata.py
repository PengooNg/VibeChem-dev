# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage6_param_metadata.py
"""Block Panel metadata of parameters: ``essential``, ``control``, ``preview`` (DATA_MODEL.md §9.4)."""

from __future__ import annotations

import dataclasses
import json
from typing import Any, cast, get_args

import pytest

from vibechem_core.block import PARAM_CONTROLS, Block, Param, ParamSpec, param_specs
from vibechem_core.blocks.data.average import Average
from vibechem_core.blocks.data.dataset import Dataset
from vibechem_core.blocks.explore.pca import PCA
from vibechem_core.blocks.model.pls import PLS
from vibechem_core.blocks.model.plsda import PLSDA
from vibechem_core.blocks.model.simca import SIMCA
from vibechem_core.blocks.preprocess.baseline import BaselineCorrection
from vibechem_core.blocks.preprocess.cut import Cut
from vibechem_core.blocks.preprocess.despike import Despike
from vibechem_core.blocks.preprocess.msc import MSC
from vibechem_core.blocks.preprocess.savgol import SavitzkyGolay
from vibechem_core.blocks.preprocess.snv import SNV
from vibechem_core.blocks.select.selectivity_ratio import SelectivityRatio
from vibechem_core.blocks.split import SplitParams
from vibechem_core.blocks.split.by_group import SplitByGroup
from vibechem_core.blocks.split.duplex import Duplex
from vibechem_core.blocks.split.kennard_stone import KennardStone, PanelSplitParams
from vibechem_core.blocks.split.random_split import RandomSplit
from vibechem_core.blocks.split.spxy import SPXY
from vibechem_core.blocks.stats.anova import Anova
from vibechem_core.blocks.stats.group_tests import GroupTests
from vibechem_core.blocks.stats.ttest import TTest
from vibechem_engine.api.schemas import BlockDetail, ParamControl

WITH_PARAMS: list[type[Block]] = [
    *(Dataset, Average, Cut, SNV, SavitzkyGolay, BaselineCorrection, PCA, PLS, PLSDA, SIMCA),
    *(SelectivityRatio, RandomSplit, KennardStone, SPXY, SplitByGroup, GroupTests),
    *(TTest, Anova),
]
CURATED: list[type[Block]] = [*WITH_PARAMS, MSC]
UI_KEYS = {"essential", "control", "preview"}


def entries(block: type[Block]) -> dict[str, dict[str, Any]]:
    params = cast(list[dict[str, Any]], block.metadata().to_detail_dict()["params"])
    return {p["param_id"]: p for p in params}


def test_unknown_control_is_rejected() -> None:
    with pytest.raises(ValueError, match="control 'knob' must be one of"):
        Param(1, control=cast(Any, "knob"))


def test_metadata_is_emitted_only_when_set() -> None:
    assert not UI_KEYS & ParamSpec(1).to_dict("k", "x.y").keys()
    entry = ParamSpec(1, essential=True, control="slider", preview=True).to_dict("k", "x.y")
    assert {k: entry[k] for k in UI_KEYS} == {
        "essential": True,
        "control": "slider",
        "preview": True,
    }


@pytest.mark.parametrize("control", sorted(PARAM_CONTROLS))
def test_param_records_every_control(control: Any) -> None:
    @dataclasses.dataclass(frozen=True)
    class Params:
        k: int = Param(1, essential=True, control=control, preview=True)

    ((_, spec),) = param_specs(Params)
    assert (spec.essential, spec.control, spec.preview) == (True, control, True)
    assert Params().k == 1


def test_core_and_engine_list_the_same_controls() -> None:
    assert set(get_args(ParamControl)) == PARAM_CONTROLS


@pytest.mark.parametrize("block", CURATED)
def test_curated_block_serialises_through_the_api_model(block: type[Block]) -> None:
    detail = json.loads(json.dumps(block.metadata().to_detail_dict()))
    model = BlockDetail.model_validate(detail)
    assert model.model_dump(mode="json", exclude_unset=True) == detail


@pytest.mark.parametrize("block", WITH_PARAMS)
def test_curated_block_has_an_essential_param(block: type[Block]) -> None:
    assert any(p.get("essential") for p in entries(block).values())


def test_msc_has_no_params_to_curate() -> None:
    assert entries(MSC) == {}  # its reference is an input port, not a parameter


@pytest.mark.parametrize("block", WITH_PARAMS)
def test_essential_param_is_not_controlled_from_more_settings(block: type[Block]) -> None:
    params = entries(block)
    for p in params.values():
        if p.get("essential") and "visible_if" in p:
            assert params[p["visible_if"]["param_id"]].get("essential"), p["param_id"]


def test_split_metadata_changes_neither_shared_rules_nor_duplex() -> None:
    plain = dict(param_specs(SplitParams))
    curated = {
        name: dataclasses.replace(spec, essential=False, control=None, preview=False)
        for name, spec in param_specs(PanelSplitParams)
    }
    assert curated == plain
    # Stage 10.3 curates Duplex through PanelSplitParams
    assert any(p.get("essential") for p in entries(Duplex).values())
    assert not any(
        spec.essential or spec.control or spec.preview for _, spec in param_specs(SplitParams)
    )


@pytest.mark.parametrize(
    ("block", "param"),
    [
        (GroupTests, "alpha"),
        (TTest, "alpha"),
        (Anova, "alpha"),
        (KennardStone, "variance"),
        (SPXY, "variance"),
    ],
)
def test_a_fraction_is_a_slider_as_in_the_sibling_blocks(block: type[Block], param: str) -> None:
    assert entries(block)[param].get("control") == "slider"


def test_selectivity_ratio_and_simca_promote_tunable_alpha_and_threshold() -> None:
    sr = entries(SelectivityRatio)
    assert sr["alpha"].get("essential") is True
    assert sr["threshold"].get("essential") is True
    simca = entries(SIMCA)
    assert simca["alpha"].get("essential") is True


def test_both_settings_of_each_despike_method_are_main_settings() -> None:
    despike = entries(Despike)
    assert all(despike[p].get("essential") for p in ("threshold", "window", "width", "prominence"))
