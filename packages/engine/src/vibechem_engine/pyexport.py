# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/pyexport.py
"""Runnable Python script export of a stored pipeline (DATA_MODEL.md §2.9, T6.14b).

:func:`render_script` returns one standalone script for a pipeline document: a comment
header with provenance, the document as a JSON string, ``PROJECT_DIR`` and ``SEED``. Running
``python script.py [PROJECT_DIR]`` loads the pipeline's datasets, runs it with
``vibechem.Pipeline.run(seed=SEED)`` and prints one JSON object of the Results metrics.
It is a pure function: no I/O, no timestamp, so the output is deterministic.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field

__all__ = ["PythonOptions", "render_script"]


class PythonOptions(BaseModel):
    """The ``options`` of a ``kind: python`` export (strict)."""

    model_config = ConfigDict(extra="forbid", strict=True)

    seed: Annotated[int, Field(ge=0)] | None = None


def _one_line(text: str) -> str:
    """``text`` on one line: CR and LF become spaces."""
    return text.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")


def _header(
    *,
    seed: int,
    versions: Mapping[str, str],
    pipeline_name: str,
    pipeline_id: str,
    revision: int,
) -> list[str]:
    lines = ["# VibeChem Python export"]
    for dist in ("vibechem-engine", "vibechem-core"):
        lines.append(f"# {dist}: {versions.get(dist, 'unknown')}")
    for name in sorted(set(versions) - {"vibechem-engine", "vibechem-core"}):
        lines.append(f"# {name}: {versions[name]}")
    lines += [
        f"# Pipeline: {_one_line(pipeline_name)}",
        f"# Pipeline ID: {_one_line(pipeline_id)}",
        f"# Revision: {revision}",
        f"# Seed: {seed}",
    ]
    return lines


def render_script(
    document: Mapping[str, Any],
    *,
    project_dir: Path,
    seed: int,
    versions: Mapping[str, str],
    pipeline_name: str,
    pipeline_id: str,
    revision: int,
) -> str:
    """The source of a runnable script for ``document`` (see the module docstring)."""
    # Strip free canvas annotations so private scratch notes are not embedded in shared scripts (S2).
    exported = {k: v for k, v in document.items() if k != "annotations"}
    pipeline_json = json.dumps(exported, sort_keys=True)
    lines = [
        *_header(
            seed=seed,
            versions=versions,
            pipeline_name=pipeline_name,
            pipeline_id=pipeline_id,
            revision=revision,
        ),
        "",
        "import json",
        "import sys",
        "from pathlib import Path",
        "",
        "from vibechem import Pipeline, results_of",
        "from vibechem_engine.project.datasets import load_dataset_outputs",
        "",
        f"PIPELINE = json.loads({pipeline_json!r})",
        f"PROJECT_DIR = Path({str(project_dir)!r})",
        f"SEED = {int(seed)}",
        "",
        "",
        "def main(argv):",
        "    project = Path(argv[1]) if len(argv) > 1 else PROJECT_DIR",
        "    pipeline = Pipeline(PIPELINE)",
        "    data = {id: load_dataset_outputs(project, id) for id in pipeline.dataset_ids}",
        "    run = pipeline.run(data, seed=SEED)",
        '    if run.status != "succeeded":',
        "        for task_id, error in sorted(run.errors.items()):",
        '            print(f"{task_id}: {error!r}", file=sys.stderr)',
        "        return 1",
        "    summary = {",
        '        node_id: {"kind": r.kind, "metrics": dict(r.metrics)}',
        "        for node_id, r in sorted(results_of(run, pipeline).items())",
        "    }",
        "    print(json.dumps(summary, sort_keys=True))",
        "    return 0",
        "",
        "",
        'if __name__ == "__main__":',
        "    raise SystemExit(main(sys.argv))",
        "",
    ]
    return "\n".join(lines)
