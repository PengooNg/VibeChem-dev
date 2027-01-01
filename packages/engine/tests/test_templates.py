# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_templates.py
"""Template file v1 and the built-in templates (DATA_MODEL.md §6.7; T6.15)."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from vibechem_core.blocks import default_registry
from vibechem_engine.formats import (
    TEMPLATE_FILE_INVALID,
    FormatError,
    TemplateFile,
    load_template,
    save_template,
)
from vibechem_engine.templates import BUILTIN_TEMPLATES, builtin_templates, instantiate

TEMPLATE: dict[str, Any] = {
    "format_version": 1,
    "template_id": "tpl_01JD8V",
    "title_key": None,
    "name": "My PLS",
    "description_key": None,
    "task": None,
    "nodes": [
        {
            "node_id": "nd_src",
            "block_id": "data.dataset",
            "block_version": "1.0.0",
            "params": {"dataset_id": "dataset"},
            "position": {"x": 40.0, "y": 120.0},
            "label": None,
            "auto_run": None,
            "notes": None,
        },
        {
            "node_id": "nd_snv",
            "block_id": "preprocess.snv",
            "block_version": "1.0.0",
            "params": {},
            "position": {"x": 300.0, "y": 120.0},
            "label": None,
            "auto_run": None,
            "notes": None,
        },
    ],
    "edges": [
        {
            "edge_id": "eg_1",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_snv",
            "to_port": "spectra",
        },
    ],
    "groups": [],
    "frames": [],
}


def write(tmp_path: Path, doc: object) -> Path:
    path = tmp_path / "t.vct.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


def reason_of(path: Path) -> dict[str, Any]:
    with pytest.raises(FormatError) as info:
        load_template(path)
    assert info.value.code == TEMPLATE_FILE_INVALID
    return dict(info.value.params)


def mutated(path: str, value: object) -> dict[str, Any]:
    doc = copy.deepcopy(TEMPLATE)
    *parents, last = path.split(".")
    target: Any = doc
    for part in parents:
        target = target[int(part)] if part.isdigit() else target[part]
    if value is KeyError:
        del target[last]
    else:
        target[last] = value
    return doc


def test_round_trip_keeps_every_field(tmp_path: Path) -> None:
    loaded = load_template(write(tmp_path, TEMPLATE))
    assert loaded.model_dump(mode="json") == TEMPLATE
    target = tmp_path / "again.vct.json"
    save_template(loaded, target)
    data = target.read_bytes()
    assert load_template(target) == loaded
    assert b"\r\n" not in data
    assert not list(tmp_path.glob("*.tmp"))


def test_builtin_style_template_with_title_key(tmp_path: Path) -> None:
    doc = {
        **TEMPLATE,
        "template_id": "tpl_nir_pls",
        "title_key": "templates.nir_pls.title",
        "name": None,
        "description_key": "templates.nir_pls.description",
        "task": "regression",
    }
    loaded = load_template(write(tmp_path, doc))
    assert (loaded.title_key, loaded.name, loaded.task) == (
        "templates.nir_pls.title",
        None,
        "regression",
    )


@pytest.mark.parametrize(
    ("changes", "location"),
    [
        ({"title_key": "templates.nir_pls.title", "name": "Both"}, ""),
        ({"title_key": None, "name": None}, ""),
        ({"name": ""}, "name"),
    ],
)
def test_exactly_one_of_title_key_and_name(
    tmp_path: Path, changes: dict[str, Any], location: str
) -> None:
    params = reason_of(write(tmp_path, {**TEMPLATE, **changes}))
    assert params["reason"] == "schema"
    assert params["location"] == location


@pytest.mark.parametrize(
    ("path", "value", "location"),
    [
        ("extra_key", 1, "extra_key"),
        ("format_version", 2, "format_version"),
        ("template_id", "bad", "template_id"),
        ("template_id", "tpl_bad-id", "template_id"),
        ("template_id", "tpl_", "template_id"),
        ("template_id", "nd_01JD", "template_id"),
        ("name", KeyError, "name"),
        ("title_key", KeyError, "title_key"),
        ("task", "clustering", "task"),
        ("edges.0.to_node", "nd_zz", ""),
        ("edges.0.from_node", "nd_zz", ""),
        ("nodes.1.node_id", "nd_src", "nodes"),
        ("groups", [{"group_id": "grp_1", "label": "G", "node_ids": ["nd_zz"]}], ""),
        ("frames", [{"frame_id": "frm_1", "label": "F", "node_ids": ["nd_zz"]}], ""),
        ("edges.0.edge_id", "e1", "edges.0.edge_id"),
    ],
)
def test_schema_rejects_invalid_files(
    tmp_path: Path, path: str, value: object, location: str
) -> None:
    params = reason_of(write(tmp_path, mutated(path, value)))
    assert params["reason"] == "schema"
    assert params["location"] == location


def test_groups_must_be_disjoint(tmp_path: Path) -> None:
    groups = [
        {"group_id": "grp_1", "label": "One", "node_ids": ["nd_src"]},
        {"group_id": "grp_2", "label": "Two", "node_ids": ["nd_src"]},
    ]
    params = reason_of(write(tmp_path, {**TEMPLATE, "groups": groups}))
    assert params["reason"] == "schema"
    assert params["location"] == ""
    assert "more than one group" in params["detail"]


def test_non_json_file_is_rejected(tmp_path: Path) -> None:
    path = tmp_path / "t.vct.json"
    path.write_bytes(b"{")
    assert reason_of(path)["reason"] == "json"


def test_builtin_templates_validate_and_match_the_registry(tmp_path: Path) -> None:
    templates = builtin_templates()
    assert tuple(t.template_id for t in templates) == (
        "tpl_general_pls",
        "tpl_nir_pls",
        "tpl_explore_pca",
        "tpl_classification_plsda",
    )
    assert templates == BUILTIN_TEMPLATES
    registry = default_registry()
    for template in templates:
        assert isinstance(template, TemplateFile)
        assert template.format_version == 1
        assert template.title_key is not None
        assert template.name is None
        assert template.description_key == template.title_key.replace(".title", ".description")
        assert template.task in {"regression", "classification", "exploration"}
        assert template.groups == ()
        assert template.frames == ()
        for node in template.nodes:
            assert node.block_id in registry
            assert node.block_version == registry.meta(node.block_id).version, node.node_id
            assert node.label is None
        path = tmp_path / f"{template.template_id}.vct.json"
        save_template(template, path)
        assert load_template(path) == template


def test_instantiate_fills_dataset_id_only_when_given() -> None:
    template = builtin_templates()[0]
    blank = instantiate(template, None)
    assert [n.params for n in blank["nodes"] if n.block_id == "data.dataset"] == [
        {"dataset_id": "dataset"}
    ]
    assert (blank["edges"], blank["groups"], blank["frames"]) == (
        template.edges,
        template.groups,
        template.frames,
    )
    filled = instantiate(template, "ds_01JD")
    assert [n.params for n in filled["nodes"] if n.block_id == "data.dataset"] == [
        {"dataset_id": "ds_01JD"}
    ]
    assert [n.params for n in filled["nodes"] if n.block_id != "data.dataset"] == [
        n.params for n in template.nodes if n.block_id != "data.dataset"
    ]
    assert [n.node_id for n in filled["nodes"]] == [n.node_id for n in template.nodes]
    # the template itself is unchanged
    assert [n.params for n in template.nodes if n.block_id == "data.dataset"] == [
        {"dataset_id": "dataset"}
    ]
