# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage7_format3.py
"""Pipeline format 3 (Stage 7.3): the Phase 7 fields and ``upgrade_to_validation_v3``."""

from __future__ import annotations

import dataclasses
import itertools
import json
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.validate import ValidationBlock, parse_tests
from vibechem_core.blocks.validate.grid_search import DEFAULT_SEARCH_SPACE, candidate_chains
from vibechem_core.blocks.validate.validation import FOLD_BLOCKS
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.formats import (
    FormatError,
    PipelineFile,
    TemplateFile,
    load_pipeline,
    save_pipeline,
    save_project,
    upgrade_to_validation_v3,
)
from vibechem_engine.project import create_project, open_project
from vibechem_engine.runners import run_pipeline
from vibechem_engine.templates import builtin_templates, instantiate

from .runners.test_runners import ThreadExecutor

STAMP = "2026-12-24T00:00:00Z"
Spec = tuple[str, str, dict[str, Any]]
Wire = tuple[str, str, str, str]


def _doc(nodes: list[Spec], wires: list[Wire], **extra: Any) -> dict[str, Any]:
    return {
        "format_version": 3,
        "pipeline_id": "ppl_1",
        "name": "p",
        "revision": 0,
        "nodes": [
            {"node_id": n, "block_id": b, "block_version": "1.0.0", "params": p,
             "position": {"x": 260.0 * i, "y": 0.0}, "label": None}
            for i, (n, b, p) in enumerate(nodes)
        ],
        "edges": [
            {"edge_id": f"eg_{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(wires)
        ],
        "created_at": STAMP,
        "updated_at": STAMP,
        **extra,
    }  # fmt: skip


def _round_trip(tmp_path: Path, pipeline: PipelineFile) -> dict[str, Any]:
    """Save, load and save again: the same model and the same bytes."""
    path = tmp_path / "p.vcp.json"
    save_pipeline(pipeline, path)
    text = path.read_bytes()
    loaded = load_pipeline(path)
    assert loaded == pipeline
    save_pipeline(loaded, path)
    assert path.read_bytes() == text
    return json.loads(text)


def _full_document() -> dict[str, Any]:
    """Every Format 3 field at once, shaped as the plan's §6.8 example."""
    doc = _doc(
        [
            *((f"nd_{i}", "preprocess.snv", dict[str, Any]()) for i in range(2, 9)),
            ("nd_9", "validate.validation", {}),
        ],
        [],
        groups=[
            {"group_id": "grp_1", "kind": "one_of", "members": ["nd_2", "grp_2"],
             "allow_none": True, "folded": True},
            {"group_id": "grp_2", "kind": "all_of", "members": ["nd_3", "nd_6"], "folded": False},
            {"group_id": "grp_3", "kind": "best_of", "members": ["nd_7", "nd_8"],
             "allow_skip": False, "scaling_last": False, "ties": [["nd_7", "nd_8"]],
             "folded": False},
            {"group_id": "grp_4", "label": "Visual", "node_ids": ["nd_4"],
             "promoted_params": [], "collapsed": True},
        ],
        frames=[],
        annotations=[{"id": "nt_1", "kind": "arrow", "x1": 1.0, "y1": 2.0, "x2": 3.0, "y2": 4.0}],
        notes=[
            {"note_id": "nt_2", "kind": "text", "x": 0.0, "y": 0.0, "text": "比較"},
            {"note_id": "nt_3", "kind": "arrow", "x": 0.0, "y": 0.0, "x2": 60.0, "y2": 40.0},
        ],
    )  # fmt: skip
    for node in doc["nodes"]:
        node.update(auto_run=None, notes=None)
    doc["nodes"][0]["try"] = {"window": [5, 15], "n_components": {"from": 1, "to": 20}}
    doc["nodes"][0]["auto_run_override"] = "wait"
    doc["nodes"][-1]["tests"] = [
        {"id": "t1", "type": "kfold", "params": {"k": 5},
         "inner": {"id": "t2", "type": "kfold", "params": {"k": 3}}},
        {"id": "t3", "type": "permutation", "params": {"n_permutations": 199}},
    ]  # fmt: skip
    return doc


def _write(tmp_path: Path, doc: dict[str, Any]) -> Path:
    path = tmp_path / "in.vcp.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


# ---- The file -------------------------------------------------------------------------


def test_phase7_fields_round_trip_without_loss(tmp_path: Path) -> None:
    doc = _full_document()
    assert _round_trip(tmp_path, load_pipeline(_write(tmp_path, doc))) == doc


def test_unset_phase7_fields_are_not_written(tmp_path: Path) -> None:
    saved = _round_trip(tmp_path, PipelineFile.model_validate_json(json.dumps(_doc(
        [("nd_a", "preprocess.snv", {})], []
    ))))  # fmt: skip
    assert "notes" not in saved  # the file-level list; a node's ``notes`` text is always written
    assert not {"try", "tests", "auto_run_override"} & set(saved["nodes"][0])


@pytest.mark.parametrize(
    ("path", "value", "location"),
    [
        ("nodes.0.tests", [dict[str, Any]()], "nodes.0"),  # not a validation node
        ("nodes.0.auto_run_override", "never", "nodes.0.auto_run_override"),
        ("nodes.0.try", [1], "nodes.0.try"),
        ("groups.0.kind", "any_of", "groups.0"),
        ("groups.0.members", ["nd_2", "nd_2"], "groups.0.members"),
        ("groups.0.members", ["nd_zz"], ""),
        ("groups.0.members", ["grp_1"], ""),  # holds itself
        ("groups.0.members", ["grp_4"], ""),  # a visual group
        ("groups.1.members", ["grp_3"], ""),  # three levels
        ("groups.1.members", ["nd_2"], ""),  # in two groups
        ("groups.1.allow_none", True, "groups.1.allow_none"),
        ("groups.2.ties", [["nd_7", "nd_2"]], "groups.2"),
        ("notes.1.note_id", "nt_2", "notes"),
        ("notes.1.x1", 0.0, "notes.1.arrow.x1"),
    ],
)
def test_rejects_invalid_phase7_fields(
    tmp_path: Path, path: str, value: object, location: str
) -> None:
    doc = _full_document()
    *parents, last = path.split(".")
    target: Any = doc
    for part in parents:
        target = target[int(part)] if part.isdigit() else target[part]
    target[last] = value
    with pytest.raises(FormatError) as caught:
        load_pipeline(_write(tmp_path, doc))
    params = caught.value.params
    assert (params["reason"], params["location"]) == ("schema", location)


def test_project_folder_keeps_phase7_fields(tmp_path: Path) -> None:
    folder = tmp_path / "proj"
    create_project(folder, "p")
    doc = _full_document()
    path = folder / "pipelines" / "ppl_1.vcp.json"
    save_pipeline(PipelineFile.model_validate_json(json.dumps(doc)), path)
    open_project(folder)
    assert load_pipeline(path).model_dump(mode="json") == doc


# ---- Conversion -----------------------------------------------------------------------


def _upgraded(tmp_path: Path, doc: dict[str, Any]) -> dict[str, Any]:
    """The converted document, after a save/load round trip; converting again changes nothing, and
    the engine accepts it when it accepted ``doc``."""
    new = upgrade_to_validation_v3(doc)
    assert upgrade_to_validation_v3(new.model_dump(mode="json")) == new
    if not compile_pipeline(doc, default_registry()).issues:
        assert not compile_pipeline(new.model_dump(mode="json"), default_registry()).issues
    return _round_trip(tmp_path, new)


def _nodes(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {n["node_id"]: n for n in doc["nodes"]}


def _wires(doc: dict[str, Any]) -> set[Wire]:
    return {(e["from_node"], e["from_port"], e["to_node"], e["to_port"]) for e in doc["edges"]}


def _search(block_id: str, fold: str = "validate.kfold", **params: Any) -> dict[str, Any]:
    """data → detrend → PLS → ``block_id``, with a fold node on the data."""
    return _doc(
        [
            ("nd_src", "data.dataset", {"dataset_id": "d"}),
            ("nd_pre", "preprocess.detrend", {"degree": 1}),
            ("nd_pls", "model.pls", {"n_components": 8, "n_components_mode": "search_max"}),
            ("nd_folds", fold, {"k": 4}),
            ("nd_val", block_id, params),
        ],
        [
            ("nd_src", "spectra", "nd_pre", "spectra"),
            ("nd_pre", "spectra", "nd_pls", "spectra"),
            ("nd_src", "spectra", "nd_folds", "spectra"),
            ("nd_pls", "model", "nd_val", "model"),
            ("nd_folds", "folds", "nd_val", "folds"),
        ],
    )


@pytest.mark.parametrize(
    ("kind", "params"),
    [
        ("kfold", {"k": 4, "shuffle": True, "seed": 3}),
        ("venetian", {"k": 4}),
        ("contiguous", {"k": 4}),
        ("loo", {}),
        ("repeated_kfold", {"k": 4, "repeats": 2, "seed": 1}),
        ("group_kfold", {"k": 3, "group_by": "metadata", "group_column": "farm"}),
        ("monte_carlo", {"n_splits": 7, "test_fraction": 0.2, "seed": 5}),
    ],
)
def test_fold_block_and_cv_become_one_validation_node(
    tmp_path: Path, kind: str, params: dict[str, Any]
) -> None:
    doc = _search("validate.cv", FOLD_BLOCKS[kind].block_id, lv_rule="one_se")
    doc["nodes"][3].update(params=params, notes="five farms")
    doc["nodes"][4].update(label="CV", notes="keep", auto_run=False)
    new = _upgraded(tmp_path, doc)
    val = _nodes(new)["nd_val"]
    assert set(_nodes(new)) == {"nd_src", "nd_pre", "nd_pls", "nd_val"}
    assert (val["block_id"], val["block_version"]) == (
        "validate.validation",
        ValidationBlock.version,
    )
    assert val["tests"] == [{"id": "t1", "type": kind, "params": params, "seed_node": "nd_folds"}]
    assert parse_tests(val["tests"])[0].params == params
    assert (val["params"], val["label"], val["notes"], val["auto_run"]) == (
        {"lv_rule": "one_se"}, "CV", "keep", False,
    )  # fmt: skip
    assert _wires(new) == {
        ("nd_src", "spectra", "nd_pre", "spectra"),
        ("nd_pre", "spectra", "nd_pls", "spectra"),
        ("nd_pls", "model", "nd_val", "model"),
    }
    assert [a["text"] for a in new["annotations"]] == ["five farms"]  # the fold node's notes


def test_nested_cv_becomes_a_test_inside_a_test(tmp_path: Path) -> None:
    inner = {"block_id": "validate.venetian_blinds", "params": {"k": 3}}
    doc = _search("validate.nested_cv", inner_folds=inner, n_jobs=2, aggregation="fold_mean")
    val = _nodes(_upgraded(tmp_path, doc))["nd_val"]
    assert val["params"] == {"aggregation": "fold_mean"}
    assert val["tests"] == [
        {"id": "t1", "type": "kfold", "params": {"k": 4}, "seed_node": "nd_folds",
         "inner": {"id": "t2", "type": "venetian", "params": {"k": 3}}}
    ]  # fmt: skip
    default = _nodes(_upgraded(tmp_path, _search("validate.nested_cv")))["nd_val"]
    assert default["tests"][0]["inner"] == {"id": "t2", "type": "kfold", "params": {}}


def _filled(block_id: str, params: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """A step with every parameter, as ``candidate_chains`` writes it."""
    params_type: Any = default_registry().get(block_id).params_type
    return block_id, json.loads(json.dumps(dataclasses.asdict(parse_params(params_type, params))))


def _group_chains(doc: dict[str, Any]) -> list[list[tuple[str, dict[str, Any]]]]:
    """Every chain of steps the converted groups allow, first group slowest."""
    nodes = _nodes(doc)
    slots: list[list[str | None]] = [
        ([None] if g["allow_none"] else []) + g["members"] for g in doc["groups"]
    ]
    return [
        [_filled(nodes[n]["block_id"], nodes[n]["params"]) for n in combo if n is not None]
        for combo in itertools.product(*slots)
    ]


def test_grid_search_slots_become_one_of_groups(tmp_path: Path) -> None:
    doc = _search("validate.grid_search")  # no search_space: the block's default one
    new = _upgraded(tmp_path, doc)
    assert [(g["kind"], len(g["members"]), g["allow_none"]) for g in new["groups"]] == [
        ("one_of", 2, True), ("one_of", 3, True), ("one_of", 6, True), ("one_of", 2, True),
    ]  # fmt: skip
    # The same candidates in the same order as the block builds them
    want = candidate_chains(DEFAULT_SEARCH_SPACE, default_registry())
    assert _group_chains(new) == [[(o.block_id, dict(o.params)) for o in chain] for chain in want]
    # A search has one set of folds: they choose and judge, as before
    test = {"id": "t1", "type": "kfold", "params": {"k": 4}, "seed_node": "nd_folds"}
    assert _nodes(new)["nd_val"]["tests"] == [test]
    # Wires: every option of a slot feeds every option of the next
    first, second = new["groups"][0]["members"], new["groups"][1]["members"]
    assert {(a, "spectra", b, "spectra") for a in first for b in second} <= _wires(new)
    assert ("nd_pre", "spectra", "nd_pls", "spectra") not in _wires(new)


def test_single_option_slots_and_model_settings(tmp_path: Path) -> None:
    space = [
        [{"block_id": "preprocess.snv"}],
        [None, {"block_id": "preprocess.msc"}],
        [{"block_id": "model.pls", "params": {"n_components": n}} for n in (3, 5)],
        [{"block_id": "model.pls", "params": {"n_components_mode": "fixed"}}],
    ]
    new = _upgraded(tmp_path, _search("validate.grid_search", search_space=space))
    nodes = _nodes(new)
    assert [(g["kind"], g["allow_none"], len(g["members"])) for g in new["groups"]] == [
        ("one_of", True, 1)  # "MSC or nothing"; SNV alone is a plain step
    ]
    assert nodes["nd_pls"]["try"] == {"n_components": [3, 5]}
    assert nodes["nd_pls"]["params"] == {
        "n_components": 8, "n_components_mode": "fixed",
    }  # fmt: skip


def test_tied_model_settings_become_a_one_of_of_models(tmp_path: Path) -> None:
    options = [
        {"block_id": "model.pls", "params": {"n_components": 2, "n_components_mode": "fixed"}},
        {"block_id": "model.pls", "params": {"n_components": 6}},
    ]
    new = _upgraded(tmp_path, _search("validate.grid_search", search_space=[options]))
    (group,) = new["groups"]
    nodes = _nodes(new)
    assert [nodes[m]["params"] for m in group["members"]] == [
        {"n_components": 2, "n_components_mode": "fixed"},
        {"n_components": 6, "n_components_mode": "search_max"},
    ]
    for member in group["members"]:
        assert ("nd_pre", "spectra", member, "spectra") in _wires(new)
        assert (member, "model", "nd_val", "model") in _wires(new)


def test_a_model_something_else_reads_is_copied(tmp_path: Path) -> None:
    doc = _search("validate.grid_search", search_space=[[None, {"block_id": "preprocess.snv"}]])
    doc["nodes"].append(
        {**doc["nodes"][4], "node_id": "nd_cv", "block_id": "validate.cv", "params": {}}
    )
    doc["edges"] += [
        {"edge_id": "eg_8", "from_node": "nd_pls", "from_port": "model", "to_node": "nd_cv", "to_port": "model"},
        {"edge_id": "eg_9", "from_node": "nd_folds", "from_port": "folds", "to_node": "nd_cv", "to_port": "folds"},
    ]  # fmt: skip
    new = _upgraded(tmp_path, doc)
    wires = _wires(new)
    assert ("nd_pre", "spectra", "nd_pls", "spectra") in wires  # the plain CV is unchanged
    assert ("nd_pls", "model", "nd_cv", "model") in wires
    assert ("nd_valm", "model", "nd_val", "model") in wires
    assert ("nd_pre", "spectra", "nd_valm", "spectra") not in wires
    assert "nd_folds" not in _nodes(new)


@pytest.mark.parametrize(
    "change",
    [
        {"fold": "split.random"},  # not a fold block
        {"search_space": [[{"block_id": "preprocess.unknown"}]]},
        {"search_space": [[{"block_id": "preprocess.snv"}, {"block_id": "model.pls"}]]},
    ],
)
def test_what_cannot_be_converted_stays(tmp_path: Path, change: dict[str, Any]) -> None:
    doc = _search("validate.grid_search", **change)
    new = _upgraded(tmp_path, doc)
    assert _nodes(new)["nd_val"]["block_id"] == "validate.grid_search"
    assert _wires(new) == _wires(doc)


def test_visual_groups_become_frames(tmp_path: Path) -> None:
    doc = _search("validate.cv")
    doc["groups"] = [
        {"group_id": "grp_1", "label": "Prep", "node_ids": ["nd_pre", "nd_folds"],
         "promoted_params": [{"node_id": "nd_pre", "param": "degree"}], "collapsed": True}
    ]  # fmt: skip
    doc["frames"] = [{"frame_id": "frm_1", "label": "Kept", "node_ids": ["nd_src"]}]
    new = _upgraded(tmp_path, doc)
    assert new["groups"] == []
    assert [(f["frame_id"], f["label"], f["node_ids"]) for f in new["frames"]] == [
        ("frm_1", "Kept", ["nd_src"]),
        ("frm_12", "Prep", ["nd_pre"]),  # the removed fold node has left it
    ]


@pytest.mark.parametrize("version", [1, 2])
def test_old_format_versions_convert_like_format_3(version: int) -> None:
    doc = _search("validate.cv")
    old = {**doc, "format_version": version}
    if version == 2:
        old.update(groups=[], frames=[])
    assert upgrade_to_validation_v3(old) == upgrade_to_validation_v3(doc)


@pytest.mark.parametrize("template", builtin_templates(), ids=lambda t: t.template_id)
def test_every_builtin_template_converts(tmp_path: Path, template: TemplateFile) -> None:
    pipeline = PipelineFile(
        format_version=3, pipeline_id="ppl_1", name="t", revision=0,
        created_at=STAMP, updated_at=STAMP, **instantiate(template, "ds_1"),
    )  # fmt: skip
    old = pipeline.model_dump(mode="json")
    new = _upgraded(tmp_path, old)
    blocks = [n["block_id"] for n in new["nodes"]]
    assert not {"validate.cv", "validate.nested_cv", "validate.kfold"} & set(blocks)
    # Every node that stays is as it was, apart from the validation node's new form
    for node_id, node in _nodes(new).items():
        if node["block_id"] != "validate.validation":
            assert node == _nodes(old)[node_id]
    assert all(parse_tests(n["tests"]) for n in new["nodes"] if "tests" in n)


# ---- Same numbers ---------------------------------------------------------------------


def _run(doc: dict[str, Any]) -> Results:
    registry = default_registry()
    if ValidationBlock.block_id not in registry:
        registry.register(ValidationBlock)
    raw = load_reference_dataset("gasoline_nir")
    data = SpectralDataset(
        raw.spectra[:, ::8], Axis(raw.axis[::8], "nm"), signal_unit="absorbance",
        sample_ids=[f"g{i}" for i in range(60)], row_index=np.arange(60), source_id="gas",
        y=raw.target.astype(np.float64)[:, None], y_columns=["octane"], y_units=["RON"],
    )  # fmt: skip
    compiled = compile_pipeline(doc, registry)
    assert not compiled.issues, compiled.issues
    sources = {"nd_src": {"spectra": data}}
    run = run_pipeline(compiled, doc, registry, sources, ThreadExecutor(), root_seed=11)
    assert not run.errors, run.errors
    return cast(Results, run.output("nd_val", "results"))


@pytest.mark.parametrize("rule", ["global_min", "van_der_voet"])  # the second draws signs
@pytest.mark.parametrize("shuffle", [False, True])
@pytest.mark.parametrize("block_id", ["validate.cv", "validate.nested_cv", "validate.grid_search"])
def test_converted_pipeline_gives_the_same_numbers(block_id: str, shuffle: bool, rule: str) -> None:
    """Shuffled folds too: random draws follow a node id, which ``seed_node`` keeps (audit F09)."""
    doc = _search(block_id)
    doc["nodes"][3]["params"] = {"k": 5, "shuffle": shuffle, "seed": 3}
    doc["nodes"][4]["params"] = {**doc["nodes"][4]["params"], "lv_rule": rule}
    if block_id == "validate.nested_cv":
        inner = {"block_id": "validate.kfold", "params": {"k": 3, "shuffle": shuffle}}
        doc["nodes"][4]["params"]["inner_folds"] = inner
    if block_id == "validate.grid_search":
        space: list[list[dict[str, Any] | None]] = [
            [None, {"block_id": "preprocess.snv", "params": {}}]
        ]
        doc["nodes"][4]["params"] |= {"search_space": space, "n_jobs": 1}
    new = upgrade_to_validation_v3(doc).model_dump(mode="json")
    assert _nodes(new)["nd_val"]["block_id"] == "validate.validation"
    got, want = _run(new), _run(doc)
    assert got.metrics.keys() == want.metrics.keys()
    for name, value in want.metrics.items():
        np.testing.assert_allclose(got.metrics[name], value, rtol=1e-9, atol=1e-9)
    assert got.predictions is not None
    assert want.predictions is not None
    np.testing.assert_allclose(
        got.predictions["y_pred_octane"], want.predictions["y_pred_octane"], rtol=1e-9
    )


# ---- Upgrade on load and on open ---------------------------------------------------------


def _old_format(doc: dict[str, Any], version: int) -> dict[str, Any]:
    """``doc`` as a file of format 1 or 2."""
    old = {**doc, "format_version": version}
    return {**old, "groups": [], "frames": []} if version == 2 else old


@pytest.mark.parametrize("version", [1, 2, 3])
@pytest.mark.parametrize("block_id", ["validate.cv", "validate.nested_cv", "validate.grid_search"])
def test_loading_upgrades_old_validation_blocks(
    tmp_path: Path, version: int, block_id: str
) -> None:
    doc = _search(block_id)
    path = _write(tmp_path, _old_format(doc, version))
    before = path.read_bytes()
    assert load_pipeline(path) == upgrade_to_validation_v3(doc)
    kept = load_pipeline(path, upgrade=False)
    assert [n.block_id for n in kept.nodes] == [n["block_id"] for n in doc["nodes"]]
    assert path.read_bytes() == before


def test_loading_leaves_what_cannot_be_upgraded(tmp_path: Path) -> None:
    doc = _search("validate.cv")
    doc["edges"].pop()  # no folds
    doc["groups"] = [{"group_id": "grp_1", "label": "G", "node_ids": ["nd_pre"]}]
    path = _write(tmp_path, doc)
    loaded = load_pipeline(path)
    assert loaded == load_pipeline(path, upgrade=False)
    assert len(loaded.groups) == 1  # a format 3 file is all or nothing


def test_opening_a_project_upgrades_its_pipelines_once(tmp_path: Path) -> None:
    folder = tmp_path / "proj"
    project = create_project(folder, "p")
    pipelines = folder / "pipelines"
    old, new = _old_format(_search("validate.cv"), 2), _full_document()
    docs = {"ppl_old": json.dumps(old), "ppl_new": json.dumps(new), "ppl_bad": "{"}
    for pipeline_id, text in docs.items():
        doc = text.replace("ppl_1", pipeline_id)
        (pipelines / f"{pipeline_id}.vcp.json").write_text(doc, encoding="utf-8")
    texts = {p.name: p.read_bytes() for p in pipelines.iterdir()}
    listed = project.model_copy(update={"pipelines": (*docs, "ppl_gone")})
    save_project(listed, folder / "project.json")

    assert open_project(folder) == listed  # a broken or missing pipeline does not stop it
    stored = load_pipeline(pipelines / "ppl_old.vcp.json", upgrade=False)
    want = upgrade_to_validation_v3(json.loads(texts["ppl_old.vcp.json"]))
    assert stored.revision == 1  # a client that shows the old document notices
    assert stored.nodes == want.nodes
    assert stored.edges == want.edges
    (backup,) = pipelines.glob("*.bak-*")
    assert backup.name.startswith("ppl_old.vcp.json.bak-")
    assert backup.read_bytes() == texts["ppl_old.vcp.json"]
    for name in ("ppl_new.vcp.json", "ppl_bad.vcp.json"):
        assert (pipelines / name).read_bytes() == texts[name]

    after = {p.name: p.read_bytes() for p in pipelines.iterdir()}
    open_project(folder)
    assert {p.name: p.read_bytes() for p in pipelines.iterdir()} == after
