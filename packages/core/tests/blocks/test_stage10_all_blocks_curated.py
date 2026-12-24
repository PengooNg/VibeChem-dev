# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage10_all_blocks_curated.py
"""Block Panel curation of every remaining core block (plan_phase7.md §14.3)."""

from __future__ import annotations

import json

import pytest

from vibechem_core.block import PARAM_CONTROLS, BlockMeta
from vibechem_core.blocks import default_registry
from vibechem_engine.api.schemas import BlockDetail

CURATED_CLASSES = ("data", "preprocess", "explore", "select", "split", "stats", "model")
PREVIEW_PREFIXES = (
    "preprocess.",
    "split.",
    "stats.",
    "data.average",
    "data.select",
    "data.impute",
    "data.interpolate",
    "data.transform_columns",
)


def block_ids() -> list[str]:
    """Every registered parameterized block in the seven curated block classes."""
    registry = default_registry()
    return [
        meta.block_id
        for meta in registry.metadata()
        if meta.block_id.partition(".")[0] in CURATED_CLASSES and meta.params
    ]


def meta(block_id: str) -> BlockMeta:
    return default_registry().meta(block_id)


def test_param_ui_block_list_covers_every_remaining_parameterized_block() -> None:
    ids = block_ids()
    assert "split.duplex" in ids
    assert "split.random" in ids
    assert "stats.describe" in ids
    assert "data.impute" in ids
    assert "preprocess.despike" in ids
    assert "model.knn" in ids
    assert "select.cars" in ids
    # Blocks without parameters (MSC, NormaliseReference, MLR) are not curated
    registry = default_registry()
    for no_params in ("preprocess.msc", "preprocess.normalise_reference", "model.mlr"):
        assert registry.meta(no_params).params == ()
        assert no_params not in ids


@pytest.mark.parametrize("block_id", block_ids())
def test_param_ui_parameterized_block_has_an_essential_param(block_id: str) -> None:
    params = meta(block_id).params
    assert any(spec.essential for _, spec in params), block_id


@pytest.mark.parametrize("block_id", block_ids())
def test_param_ui_controls_are_known_parameter_controls(block_id: str) -> None:
    for name, spec in meta(block_id).params:
        assert spec.control is None or spec.control in PARAM_CONTROLS, f"{block_id}.{name}"


@pytest.mark.parametrize("block_id", block_ids())
def test_param_ui_essential_params_are_visible_on_the_main_panel(block_id: str) -> None:
    specs = dict(meta(block_id).params)
    for name, spec in specs.items():
        if not spec.essential:
            continue
        assert not spec.advanced, f"{block_id}.{name} is essential but advanced"
        if spec.visible_if is not None:
            controller, _ = spec.visible_if
            assert specs[controller].essential, f"{block_id}.{name} depends on {controller}"


@pytest.mark.parametrize("block_id", block_ids())
def test_param_ui_previewable_blocks_mark_essential_params_for_preview(block_id: str) -> None:
    if not block_id.startswith(PREVIEW_PREFIXES):
        return
    params = meta(block_id).params
    assert any(spec.preview for _, spec in params), block_id
    for name, spec in params:
        if spec.essential:
            assert spec.preview, f"{block_id}.{name} is essential but not previewed"


@pytest.mark.parametrize("block_id", block_ids())
def test_param_ui_curated_metadata_serialises_through_the_api_model(block_id: str) -> None:
    detail = json.loads(json.dumps(meta(block_id).to_detail_dict()))
    model = BlockDetail.model_validate(detail)
    assert model.model_dump(mode="json", exclude_unset=True) == detail
