# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_pyexport.py
"""Runnable Python script export (DATA_MODEL.md §2.9; T6.14b)."""

from __future__ import annotations

import ast
import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from vibechem_engine.pyexport import PythonOptions, render_script


def _document(label: str = "SNV", name: str = "My pipeline") -> dict[str, Any]:
    return {
        "format_version": 2,
        "pipeline_id": "ppl_test",
        "name": name,
        "revision": 4,
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-01T00:00:00Z",
        "nodes": [
            {
                "node_id": "nd_snv",
                "block_id": "preprocess.snv",
                "label": label,
                "block_version": "1.0.0",
                "params": {},
            }
        ],
        "edges": [],
        "groups": [],
        "frames": [],
    }


def _render(document: dict[str, Any], **changes: Any) -> str:
    values: dict[str, Any] = {
        "project_dir": Path("C:/projects/demo.vibechem"),
        "seed": 7,
        "versions": {"vibechem-engine": "0.1.0", "vibechem-core": "0.1.0"},
        "pipeline_name": document["name"],
        "pipeline_id": document["pipeline_id"],
        "revision": document["revision"],
    }
    values.update(changes)
    return render_script(document, **values)


def _exec(script: str) -> dict[str, Any]:
    namespace: dict[str, Any] = {"__name__": "vibechem_export_test"}
    exec(compile(script, "<export>", "exec"), namespace)  # noqa: S102 — our own generated script
    return namespace


def test_script_compiles_and_embeds_document_and_settings() -> None:
    document = _document()
    script = _render(document)
    compile(script, "<export>", "exec")
    namespace = _exec(script)
    assert namespace["PIPELINE"] == json.loads(json.dumps(document, sort_keys=True))
    assert namespace["SEED"] == 7
    assert str(namespace["PROJECT_DIR"]) == str(Path("C:/projects/demo.vibechem"))
    assert "# Pipeline ID: ppl_test" in script
    assert "# Revision: 4" in script
    assert "# Seed: 7" in script
    assert "# vibechem-engine: 0.1.0" in script
    assert "# vibechem-core: 0.1.0" in script


def test_hostile_names_and_labels_round_trip() -> None:
    hostile = 'he said "hi"\nline two\r\n\\ backslash """ triple \u00e9 \u6f22'
    pipeline_name = 'evil\r\nname "quoted" \\'
    document = _document(label=hostile, name=pipeline_name)
    script = _render(document, pipeline_name=pipeline_name)
    compile(script, "<export>", "exec")
    namespace = _exec(script)
    assert namespace["PIPELINE"]["nodes"][0]["label"] == hostile
    assert namespace["PIPELINE"]["name"] == pipeline_name
    header = [line for line in script.splitlines() if line.startswith("# Pipeline: ")]
    flat = pipeline_name.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
    assert header == [f"# Pipeline: {flat}"]


def test_render_is_deterministic() -> None:
    document = _document()
    assert _render(document) == _render(document)


def test_windows_project_dir_round_trips() -> None:
    path = Path(r"C:\Users\me\My Projects\demo.vibechem")
    script = _render(_document(), project_dir=path)
    compile(script, "<export>", "exec")
    namespace = _exec(script)
    assert str(namespace["PROJECT_DIR"]) == r"C:\Users\me\My Projects\demo.vibechem"


def test_script_imports_only_allowed_modules() -> None:
    script = _render(_document())
    tree = ast.parse(script)
    modules: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            assert node.module is not None
            modules.add(node.module)
    assert modules <= {
        "json",
        "sys",
        "pathlib",
        "vibechem",
        "vibechem_engine.project.datasets",
    }


def test_python_options_are_strict_and_non_negative() -> None:
    assert PythonOptions.model_validate({}).seed is None
    assert PythonOptions.model_validate({"seed": 0}).seed == 0
    with pytest.raises(ValidationError):
        PythonOptions.model_validate({"seed": -1})
    with pytest.raises(ValidationError):
        PythonOptions.model_validate({"seed": True})
    with pytest.raises(ValidationError):
        PythonOptions.model_validate({"seed": "3"})
    with pytest.raises(ValidationError):
        PythonOptions.model_validate({"foo": 1})
