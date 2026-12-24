# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/formats/test_pipeline.py
"""Pipeline file v3: round trip, v1→v2→v3 migration, schema rejections (DATA_MODEL.md §6.3, §6.5)."""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

import pytest

from vibechem_engine import formats
from vibechem_engine.formats import FormatError, PipelineFile, load_pipeline, save_pipeline
from vibechem_engine.formats import migrations as mig

SCHEMA_DIR = Path(formats.__file__).parent / "schemas"

PIPELINE_V1: dict[str, Any] = {
    "format_version": 1,
    "pipeline_id": "ppl_01JD8V",
    "name": "NIR PLS – nested CV",
    "revision": 12,
    "nodes": [
        {"node_id": "nd_a", "block_id": "data.dataset", "block_version": "1.0.0",
         "params": {"dataset_id": "ds_01JD8T"}, "position": {"x": 80.0, "y": 120.5},
         "label": None, "auto_run": None},
        {"node_id": "nd_b", "block_id": "preprocess.snv", "block_version": "1.0.0",
         "params": {"ddof": 1, "ranges": [[1100, 1200.5]]}, "position": {"x": 300.0, "y": 120.0},
         "label": "SNV – 日本語", "auto_run": True},
    ],
    "edges": [
        {"edge_id": "eg_1", "from_node": "nd_a", "from_port": "spectra",
         "to_node": "nd_b", "to_port": "spectra"},
    ],
    "created_at": "2026-11-17T05:45:00Z",
    "updated_at": "2026-11-17T06:02:31.250Z",
}  # fmt: skip

PIPELINE_V2: dict[str, Any] = {
    **PIPELINE_V1,
    "format_version": 2,
    "nodes": [
        {**PIPELINE_V1["nodes"][0], "notes": None},
        {**PIPELINE_V1["nodes"][1], "notes": "Row-wise scatter correction"},
    ],
    "groups": [
        {
            "group_id": "grp_1",
            "label": "Preprocess",
            "node_ids": ["nd_b"],
            "promoted_params": [{"node_id": "nd_b", "param": "ddof"}],
            "collapsed": True,
        }
    ],
    "frames": [
        {
            "frame_id": "frm_1",
            "label": "Input & Prep",
            "node_ids": ["nd_a", "nd_b"],
            "color": "preprocess",
            "notes": "Calibration stage",
        }
    ],
}

PIPELINE: dict[str, Any] = {
    **PIPELINE_V2,
    "format_version": 3,
    "annotations": [
        {"id": "nt_1", "kind": "text", "x": 120.0, "y": 40.0, "text": "Compare SNV"},
        {"id": "nt_2", "kind": "arrow", "x1": 180.0, "y1": 52.0, "x2": 300.0, "y2": 110.0},
    ],
}


def write(tmp_path: Path, doc: object) -> Path:
    path = tmp_path / "p.vcp.json"
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return path


def reason_of(path: Path) -> dict[str, Any]:
    with pytest.raises(FormatError) as info:
        load_pipeline(path)
    assert info.value.code == "PIPELINE_FILE_INVALID"
    return dict(info.value.params)


def test_round_trip_keeps_every_field(tmp_path: Path) -> None:
    loaded = load_pipeline(write(tmp_path, PIPELINE))
    assert loaded.model_dump(mode="json") == PIPELINE
    save_pipeline(loaded, tmp_path / "again.vcp.json")
    data = (tmp_path / "again.vcp.json").read_bytes()
    assert load_pipeline(tmp_path / "again.vcp.json") == loaded
    assert b"\r\n" not in data
    assert "日本語".encode() in data
    assert not list(tmp_path.glob("*.tmp"))


def mutated(path: str, value: object) -> dict[str, Any]:
    doc = copy.deepcopy(PIPELINE)
    *parents, last = path.split(".")
    target: Any = doc
    for part in parents:
        target = target[int(part)] if part.isdigit() else target[part]
    if value is KeyError:
        del target[last]
    else:
        target[last] = value
    return doc


@pytest.mark.parametrize(
    ("path", "value", "location"),
    [
        ("name", KeyError, "name"),
        ("extra_key", 1, "extra_key"),
        ("revision", "12", "revision"),
        ("revision", True, "revision"),
        ("revision", -1, "revision"),
        ("nodes.0.node_id", "a", "nodes.0.node_id"),
        ("nodes.0.node_id", "nd_../x", "nodes.0.node_id"),
        ("nodes.0.block_version", "1.0", "nodes.0.block_version"),
        ("nodes.0.position", {"x": 1.0}, "nodes.0.position.y"),
        ("nodes.0.params", [1], "nodes.0.params"),
        ("edges.0.to_port", "Spectra", "edges.0.to_port"),
        ("created_at", "2026-11-17 05:45:00", "created_at"),
        ("nodes.1.node_id", "nd_a", "nodes"),
        ("edges", [PIPELINE["edges"][0], PIPELINE["edges"][0]], "edges"),
        ("edges.0.to_node", "nd_zz", ""),
        ("nodes.0.notes", "x" * 2001, "nodes.0.notes"),
        ("frames.0.notes", "x" * 2001, "frames.0.notes"),
        ("frames.0.color", "not_a_class", "frames.0.color"),
        ("groups.0.group_id", "g1", "groups.0.group_id"),
        ("groups.0.node_ids", [], "groups.0.node_ids"),
        ("groups.0.node_ids", ["nd_b", "nd_b"], "groups.0.node_ids"),
        ("groups.0.node_ids", ["nd_b", "nd_zz"], ""),
        ("groups.0.promoted_params", [{"node_id": "nd_a", "param": "ddof"}], "groups.0"),
        (
            "groups.0.promoted_params",
            [{"node_id": "nd_b", "param": "ddof"}, {"node_id": "nd_b", "param": "ddof"}],
            "groups.0",
        ),
        (
            "groups",
            [
                PIPELINE["groups"][0],
                {
                    "group_id": "grp_2",
                    "label": "Overlap",
                    "node_ids": ["nd_b"],
                    "promoted_params": [],
                    "collapsed": False,
                },
            ],
            "",
        ),
        ("frames.0.node_ids", ["nd_zz"], ""),
        ("frames.0.node_ids", ["nd_a", "nd_a"], "frames.0.node_ids"),
    ],
)
def test_schema_rejects_invalid_files(
    tmp_path: Path, path: str, value: object, location: str
) -> None:
    params = reason_of(write(tmp_path, mutated(path, value)))
    assert params["reason"] == "schema"
    assert params["location"] == location


@pytest.mark.parametrize(
    "text",
    [b"\xff\xfe", b"{", b"[]", b'{"a": NaN}', b'{"a": 1, "a": 2}'],
)
def test_rejects_non_json(tmp_path: Path, text: bytes) -> None:
    path = tmp_path / "p.vcp.json"
    path.write_bytes(text)
    assert reason_of(path)["reason"] == "json"


def test_rejects_too_large(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("vibechem_engine.formats._files.MAX_JSON_BYTES", 10)
    assert reason_of(write(tmp_path, PIPELINE))["reason"] == "too_large"


@pytest.mark.parametrize("version", [4, 0, "3", None])
def test_rejects_unsupported_version(tmp_path: Path, version: object) -> None:
    params = reason_of(write(tmp_path, mutated("format_version", version)))
    assert params == {"reason": "version", "found": version if type(version) is int else None,
                      "supported": 3}  # fmt: skip


def test_v1_and_v2_files_migrate_to_v3_in_memory(tmp_path: Path) -> None:
    path_v1 = write(tmp_path, PIPELINE_V1)
    before_v1 = path_v1.read_bytes()
    loaded_v1 = load_pipeline(path_v1)
    assert loaded_v1.format_version == 3
    assert loaded_v1.groups == ()
    assert loaded_v1.frames == ()
    assert loaded_v1.annotations == ()
    assert all(n.notes is None for n in loaded_v1.nodes)
    assert path_v1.read_bytes() == before_v1  # v1 file on disk is untouched until edited

    path_v2 = tmp_path / "p_v2.vcp.json"
    path_v2.write_text(json.dumps(PIPELINE_V2, ensure_ascii=False), encoding="utf-8")
    loaded_v2 = load_pipeline(path_v2)
    assert loaded_v2.format_version == 3
    assert loaded_v2.annotations == ()
    assert loaded_v2.groups == ()  # a visual group opens as a frame
    label = PIPELINE_V2["groups"][0]["label"]
    assert label in [f.label for f in loaded_v2.frames]
    kept = load_pipeline(path_v2, upgrade=False)
    assert [g["label"] for g in kept.model_dump()["groups"]] == [label]


@pytest.mark.parametrize(
    "bad_old",
    [
        {**PIPELINE_V1, "groups": []},
        {**PIPELINE_V1, "frames": []},
        {**PIPELINE_V1, "nodes": [{**PIPELINE_V1["nodes"][0], "notes": "hi"}]},
        {**PIPELINE_V2, "annotations": []},
    ],
)
def test_old_file_rejects_newer_fields(tmp_path: Path, bad_old: dict[str, Any]) -> None:
    assert reason_of(write(tmp_path, bad_old))["reason"] == "schema"


def test_example_migration_upgrades_old_files(monkeypatch: pytest.MonkeyPatch) -> None:
    # The example migration of DATA_MODEL.md §6.5: a v2 that renames `label` to `title`.
    monkeypatch.setitem(mig.CURRENT_VERSIONS, "example", 2)
    monkeypatch.setattr(mig, "MIGRATIONS", {})

    @mig.migration("example", 1)
    def _example_1_to_2(doc: dict[str, Any]) -> dict[str, Any]:
        doc["format_version"] = 2
        for node in doc["nodes"]:
            node["title"] = node.pop("label")
        return doc

    upgraded = mig.migrate("example", copy.deepcopy(PIPELINE_V1), "PIPELINE_FILE_INVALID")
    assert upgraded["format_version"] == 2
    assert [n["title"] for n in upgraded["nodes"]] == [None, "SNV – 日本語"]
    with pytest.raises(ValueError, match="already exists"):
        mig.migration("example", 1)(_example_1_to_2)


def test_migration_must_set_the_version(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(mig.CURRENT_VERSIONS, "example", 2)

    def _forgets_version(doc: dict[str, Any]) -> dict[str, Any]:
        return doc

    monkeypatch.setattr(mig, "MIGRATIONS", {("example", 1): _forgets_version})
    with pytest.raises(RuntimeError, match="did not set format_version"):
        mig.migrate("example", copy.deepcopy(PIPELINE_V1), "PIPELINE_FILE_INVALID")


def test_committed_json_schemas_match_the_models() -> None:
    for name, schema in formats.json_schemas().items():
        path = SCHEMA_DIR / name
        text = json.dumps(schema, indent=1, ensure_ascii=False) + "\n"
        if os.environ.get("VIBECHEM_UPDATE_SCHEMAS") == "1":
            path.write_text(text, encoding="utf-8", newline="\n")
        assert path.read_text(encoding="utf-8") == text, (
            f"{name} is stale: rerun with VIBECHEM_UPDATE_SCHEMAS=1"
        )


def test_model_is_immutable() -> None:
    pipeline = PipelineFile.model_validate_json(json.dumps(PIPELINE))
    with pytest.raises(ValueError, match="frozen"):
        pipeline.name = "x"  # type: ignore[misc]


@pytest.mark.parametrize("number", [b"1e400", b"-1e400"])
def test_rejects_overflowing_numbers(tmp_path: Path, number: bytes) -> None:
    path = tmp_path / "p.vcp.json"
    path.write_bytes(json.dumps(PIPELINE).encode().replace(b'"ddof": 1', b'"ddof": ' + number))
    assert reason_of(path)["reason"] == "json"


FULLWIDTH_2026 = "".join(chr(0xFF10 + int(c)) for c in "2026")


@pytest.mark.parametrize("stamp", [FULLWIDTH_2026 + "-11-17T05:45:00Z", "2026-99-99T99:99:99Z"])
def test_rejects_bad_timestamps(tmp_path: Path, stamp: str) -> None:
    params = reason_of(write(tmp_path, mutated("created_at", stamp)))
    assert params["location"] == "created_at"


def test_failing_migration_is_a_format_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def _needs_nodes(doc: dict[str, Any]) -> dict[str, Any]:
        doc["format_version"] = 2
        doc["nodes"][0]["title"] = None
        return doc

    monkeypatch.setitem(mig.CURRENT_VERSIONS, "example", 2)
    monkeypatch.setattr(mig, "MIGRATIONS", {("example", 1): _needs_nodes})
    with pytest.raises(FormatError) as info:
        mig.migrate("example", {"format_version": 1}, "PIPELINE_FILE_INVALID")
    assert info.value.params["reason"] == "schema"


def test_auto_run_optional_in_v1(tmp_path: Path) -> None:
    doc = copy.deepcopy(PIPELINE_V1)
    for node in doc["nodes"]:
        node.pop("auto_run", None)
    loaded = load_pipeline(write(tmp_path, doc))
    assert all(n.auto_run is None for n in loaded.nodes)
    assert reason_of(write(tmp_path, mutated("nodes.0.auto_run", "yes")))["reason"] == "schema"
