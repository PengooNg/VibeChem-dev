# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/report.py
"""Self-contained HTML analysis reports (T6.14a).

:func:`reference_keys` collects the bibliography keys of exactly the blocks a pipeline
node's results depend on (including blocks implied by ``SearchOption`` parameters and the
grid search inside nested CV). :func:`render_report` turns a :class:`ReportSource` into
one HTML document with inline CSS, base64 SVG plots, provenance, metrics, outer-fold and
prediction tables, a methods paragraph and the bibliography. matplotlib and jinja2 are
imported lazily inside the functions that need them.
"""

from __future__ import annotations

import base64
import dataclasses
import graphlib
import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal, cast

import numpy as np
from pydantic import BaseModel, ConfigDict, StrictBool

from vibechem_core.block import SearchOption, SearchSpace, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.data import Results
from vibechem_core.registry import Registry
from vibechem_engine import references
from vibechem_engine.api.records import cut
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.report_text import TEMPLATE, TEXT

__all__ = [
    "ReportDataset",
    "ReportOptions",
    "ReportRun",
    "ReportSource",
    "ReportStep",
    "reference_keys",
    "render_report",
]


SVG_MAX_POINTS = 5000


class ReportOptions(BaseModel):
    """The ``options`` of a ``kind: report`` export (strict)."""

    model_config = ConfigDict(extra="forbid", strict=True)

    language: Literal["en", "ja", "vi"] = "en"
    include_methods_paragraph: StrictBool = True
    include_bibliography: StrictBool = True
    bib_format: Literal["bibtex", "ris"] = "bibtex"


@dataclass(frozen=True)
class ReportStep:
    """One pipeline step shown in the provenance table and methods paragraph."""

    node_id: str
    label: str
    block_id: str
    version: str
    params: Mapping[str, Any]


@dataclass(frozen=True)
class ReportDataset:
    """One dataset used by the reported node."""

    node_id: str
    dataset_id: str
    name: str
    n_samples: int
    result_key: str


@dataclass(frozen=True)
class ReportRun:
    """Provenance of the finished run that produced the reported results."""

    run_id: str
    seed: int
    started_at: str | None
    finished_at: str | None
    cores_used: int


@dataclass(frozen=True)
class ReportSource:
    """Everything :func:`render_report` needs to describe one node's results."""

    project_name: str
    pipeline_id: str
    pipeline_name: str
    revision: int
    node_id: str
    node_label: str
    results: Results
    steps: Sequence[ReportStep]
    datasets: Sequence[ReportDataset]
    run: ReportRun
    versions: Mapping[str, str]
    generated_at: str


def _add_block_references(
    block_id: str, registry: Registry, seen: set[str], keys: list[str]
) -> None:
    for key in registry.meta(block_id).references:
        if key not in seen:
            seen.add(key)
            keys.append(key)


def _implied_blocks(block_id: str, parsed: Any, registry: Registry) -> list[str]:
    """Block ids implied by a node's parameters (SearchSpace/SearchOption values)."""
    found: list[str] = []
    if block_id == "validate.nested_cv":
        found.append("validate.grid_search")
    for field in dataclasses.fields(parsed):
        value = getattr(parsed, field.name)
        if isinstance(value, SearchSpace):
            for slot in value.slots:
                for option in slot:
                    if isinstance(option, SearchOption):
                        found.append(option.block_id)
        elif isinstance(value, SearchOption):
            found.append(value.block_id)
    return [item for item in found if item in registry]


def reference_keys(doc: dict[str, Any], node_id: str, registry: Registry) -> list[str]:
    """Bibliography keys of exactly the blocks ``node_id`` depends on, first-use order."""
    part = cut(doc, [node_id])
    nodes = cast("list[dict[str, Any]]", part["nodes"])
    edges = cast("list[dict[str, Any]]", part["edges"])
    order = [str(node["node_id"]) for node in nodes]
    graph: dict[str, list[str]] = {nid: [] for nid in order}
    for edge in edges:
        target = str(edge["to_node"])
        source = str(edge["from_node"])
        if target in graph and source in graph:
            graph[target].append(source)
    by_id = {str(node["node_id"]): node for node in nodes}

    keys: list[str] = []
    seen: set[str] = set()
    for nid in graphlib.TopologicalSorter(graph).static_order():
        node = by_id[nid]
        block_id = str(node.get("block_id", ""))
        if block_id == DATASET_BLOCK or block_id not in registry:
            continue
        _add_block_references(block_id, registry, seen, keys)
        params = node.get("params", {})
        parsed = cast("Any", parse_params(registry.get(block_id).params_type, params))
        for implied in _implied_blocks(block_id, parsed, registry):
            _add_block_references(implied, registry, seen, keys)
    return keys


def _number(value: object, na: str) -> str:
    try:
        number = float(cast(Any, value))
    except (TypeError, ValueError):
        return na
    if not math.isfinite(number):
        return na
    return f"{number:.8g}"


def _cell(value: object, na: str) -> str:
    if isinstance(value, (float, np.floating)):
        return _number(cast("Any", value), na)
    return str(value)


def _param_value(value: object) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if value is None:
        return "null"
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)


def _params_text(params: Mapping[str, Any]) -> str:
    return ", ".join(f"{key}={_param_value(params[key])}" for key in sorted(params))


def _plots(results: Results, t: Mapping[str, str]) -> list[dict[str, str]]:
    predictions = results.predictions
    if not predictions:
        return []
    panels: list[dict[str, object]] = []
    n_points = 0
    for name in predictions:
        if not name.startswith("y_true_"):
            continue
        suffix = name.removeprefix("y_true_")
        pred_name = f"y_pred_{suffix}"
        if pred_name not in predictions:
            continue
        try:
            truth = np.asarray(predictions[name], dtype=np.float64)
            pred = np.asarray(predictions[pred_name], dtype=np.float64)
        except (TypeError, ValueError):
            continue
        if truth.shape != pred.shape or truth.ndim != 1:
            continue
        finite = np.isfinite(truth) & np.isfinite(pred)
        if not bool(finite.any()):
            continue
        n_points += int(finite.sum())
        panels.append(
            {
                "kind": "scatter",
                "series": [
                    {
                        "x": truth[finite].tolist(),
                        "y": pred[finite].tolist(),
                    }
                ],
                "x_label": name,
                "y_label": pred_name,
            }
        )
        if len(panels) >= 4:
            break
    if not panels:
        return []

    from vibechem_engine.figures import FigureSpec, render_figure  # noqa: PLC0415

    spec = FigureSpec.model_validate(
        {
            "template": "double",
            "columns": 2,
            "panel_labels": True,
            "font_pt": 8.0,
            "panels": panels,
        }
    )
    # An SVG holds one element per point: past SVG_MAX_POINTS the file would be megabytes
    fmt = "svg" if n_points <= SVG_MAX_POINTS else "png"
    data, _ = render_figure(spec, fmt)
    encoded = base64.b64encode(data).decode("ascii")
    mime = "image/svg+xml" if fmt == "svg" else "image/png"
    return [{"src": f"data:{mime};base64,{encoded}", "alt": t["plot_alt"]}]


def _methods_paragraph(source: ReportSource, t: Mapping[str, str]) -> str:
    registry = default_registry()
    datasets_text = ", ".join(dataset.name for dataset in source.datasets)
    total_samples = sum(dataset.n_samples for dataset in source.datasets)

    steps_parts: list[str] = []
    for step in source.steps:
        cite_text = ""
        if step.block_id in registry:
            cited = registry.meta(step.block_id).references
            cites = [references.cite(ref) for ref in references.get(cited)]
            cite_text = "; ".join(cites)
        label = f"{step.block_id} v{step.version}"
        steps_parts.append(f"{label} ({cite_text})" if cite_text else label)
    steps_text = "; ".join(steps_parts)

    results = source.results
    details = results.details
    if "outer" in details:
        outer = details["outer"]
        n_folds = (
            len(cast("list[Any] | tuple[Any, ...]", outer))
            if isinstance(outer, (list, tuple))
            else 0
        )
    elif results.predictions and "fold" in results.predictions:
        n_folds = int(np.unique(results.predictions["fold"]).size)
    else:
        n_folds = 0

    validation_key = f"methods_validation_{results.kind}"
    validation = t[validation_key].format(n_folds=n_folds)
    version = source.versions.get("vibechem-engine") or source.versions.get("vibechem-core", "")
    seed_version = t["methods_seed_version"].format(seed=source.run.seed, version=version)
    sentences = [
        t["methods_data"].format(datasets=datasets_text, n_samples=total_samples),
        t["methods_steps"].format(steps=steps_text),
        validation,
        seed_version,
    ]
    return " ".join(sentences)


def render_report(source: ReportSource, keys: Sequence[str], options: ReportOptions) -> str:
    """Render a self-contained HTML report for ``source`` and bibliography ``keys``."""
    from jinja2 import Environment, StrictUndefined  # noqa: PLC0415

    t = TEXT[options.language]
    na = t["not_a_number"]
    results = source.results

    version_labels = (
        ("vibechem-engine", t["label_vibechem_version"]),
        ("vibechem-core", t["label_core_version"]),
        ("python", t["label_python"]),
        ("numpy", t["label_numpy"]),
    )
    provenance_rows: list[dict[str, str]] = []
    for key, label in version_labels:
        if key in source.versions:
            provenance_rows.append({"label": label, "value": source.versions[key]})
    provenance_rows += [
        {"label": t["label_project"], "value": source.project_name},
        {"label": t["label_run_id"], "value": source.run.run_id},
        {"label": t["label_seed"], "value": str(source.run.seed)},
        {"label": t["label_started"], "value": source.run.started_at or ""},
        {"label": t["label_finished"], "value": source.run.finished_at or ""},
        {"label": t["label_cores"], "value": str(source.run.cores_used)},
        {"label": t["label_pipeline"], "value": source.pipeline_name},
        {"label": t["label_pipeline_id"], "value": source.pipeline_id},
        {"label": t["label_revision"], "value": str(source.revision)},
        {
            "label": t["label_node"],
            "value": f"{source.node_label} ({source.node_id})",
        },
        {"label": t["label_generated"], "value": source.generated_at},
    ]

    dataset_rows = [
        {
            "name": dataset.name,
            "n_samples": str(dataset.n_samples),
            "data_hash": dataset.result_key,
        }
        for dataset in source.datasets
    ]
    step_rows = [
        {
            "block": step.block_id,
            "version": step.version,
            "parameters": _params_text(step.params),
        }
        for step in source.steps
    ]

    metric_rows = [
        {"name": str(name), "value": _number(value, na)} for name, value in results.metrics.items()
    ]

    outer_rows: list[dict[str, str]] = []
    outer = results.details.get("outer")
    if isinstance(outer, list):
        for entry in cast("list[Mapping[str, Any]]", outer):
            outer_rows.append(
                {
                    "fold": _cell(entry.get("fold", ""), na),
                    "repeat": _cell(entry.get("repeat", ""), na),
                    "chain": _cell(entry.get("chain", ""), na),
                    "n_lv": _cell(entry.get("n_lv", ""), na),
                    "inner_rmsecv": _number(entry.get("inner_rmsecv"), na),
                }
            )

    prediction_columns: list[str] = []
    prediction_rows: list[list[str]] = []
    showing_rows = ""
    predictions = results.predictions
    if predictions:
        prediction_columns = [str(name) for name in predictions][:12]
        if prediction_columns:
            total = min(len(predictions[column]) for column in prediction_columns)
            shown = min(200, total)
            showing_rows = t["showing_rows"].format(shown=shown, total=total)
            for index in range(shown):
                row = [_cell(predictions[column][index], na) for column in prediction_columns]
                prediction_rows.append(row)

    plots = _plots(results, t)
    methods = _methods_paragraph(source, t) if options.include_methods_paragraph else None
    bibliography: dict[str, object] | None = None
    if options.include_bibliography:
        refs = references.get(keys)
        bib_text = (
            references.to_bibtex(refs)
            if options.bib_format == "bibtex"
            else references.to_ris(refs)
        )
        bibliography = {
            "entries": [references.format_reference(ref) for ref in refs],
            "heading": t["section_bibtex"] if options.bib_format == "bibtex" else t["section_ris"],
            "text": bib_text,
        }

    environment = Environment(autoescape=True, undefined=StrictUndefined)
    template = environment.from_string(TEMPLATE)
    return template.render(
        lang=options.language,
        t=t,
        provenance_rows=provenance_rows,
        dataset_rows=dataset_rows,
        step_rows=step_rows,
        metric_rows=metric_rows,
        y_unit=results.y_unit,
        leakage_safe=results.leakage_safe,
        outer_rows=outer_rows,
        plots=plots,
        prediction_columns=prediction_columns,
        prediction_rows=prediction_rows,
        showing_rows=showing_rows,
        methods_paragraph=methods,
        bibliography=bibliography,
    )
