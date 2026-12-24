# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/report.py
"""Analysis reports as HTML, Markdown and plain text (T6.14a, Stage 8.3).

:func:`reference_keys` collects the bibliography keys of exactly the blocks a pipeline
node's results depend on (including blocks implied by ``SearchOption`` parameters and the
grid search inside nested CV). :class:`ReportOptions` picks the range, form and contents;
:func:`_sections` turns it and the :class:`ReportSource` items into sections of blocks, which
:func:`render_report` (one HTML file with inline CSS and base64 pictures),
:func:`render_markdown` and :func:`render_text` each draw, so every file type holds the same
values. The desktop app prints the HTML to PDF. matplotlib and jinja2 load lazily.
"""

from __future__ import annotations

import base64
import dataclasses
import graphlib
import json
import math
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path, PurePath
from typing import Annotated, Any, Literal, cast
from urllib.parse import quote

import numpy as np
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StringConstraints,
    TypeAdapter,
    ValidationInfo,
    field_validator,
)

from vibechem_core.block import SearchOption, SearchSpace, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.data import Results
from vibechem_core.registry import Registry
from vibechem_engine import references
from vibechem_engine.figures import FigureSpec, render_figure, write_atomic
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.report_text import TEMPLATE, TEXT

__all__ = [
    "ReportDataset",
    "ReportFormat",
    "ReportOptions",
    "ReportRun",
    "ReportSource",
    "ReportStep",
    "dump_presets",
    "load_presets",
    "reference_keys",
    "render_markdown",
    "render_preview",
    "render_report",
    "render_text",
    "write_report",
]


SVG_MAX_POINTS = 5000
MAX_PREDICTION_ROWS = 200
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

type ReportFormat = Literal["html", "md", "txt"]


class ReportOptions(BaseModel):
    """The ``options`` of a ``kind: report`` export (strict).

    The defaults give the T6.14a report. ``precision`` counts decimals or significant figures
    once ``number_format`` is chosen; without one, numbers have 8 significant digits.
    """

    model_config = ConfigDict(extra="forbid", strict=True)

    language: Literal["en", "ja", "vi", "zh"] = "en"
    include_methods_paragraph: StrictBool = True
    include_bibliography: StrictBool = True
    bib_format: Literal["bibtex", "ris"] = "bibtex"
    scope: Literal["project", "pipeline", "selected_blocks", "single_block"] = "pipeline"
    node_ids: list[str] = Field(default_factory=list[str], validate_default=True)
    node_id: str | None = Field(default=None, validate_default=True)
    form: Literal["summary", "full", "methods_text"] = "full"
    include_canvas_image: StrictBool = False
    include_settings: StrictBool = True
    include_tables: StrictBool = True
    include_plots: StrictBool = True
    include_warnings: StrictBool = True
    include_versions: StrictBool = True
    include_seed: StrictBool = True
    number_format: Literal["decimals", "sigfigs"] | None = None
    precision: int = Field(default=4, ge=0, le=15)
    decimal_sign: Literal[".", ","] = "."

    @field_validator("node_ids")
    @classmethod
    def _selection_has_blocks(cls, value: list[str], info: ValidationInfo) -> list[str]:
        if not value and info.data.get("scope") == "selected_blocks":
            raise ValueError("node_ids is required when scope is selected_blocks")
        return value

    @field_validator("node_id")
    @classmethod
    def _single_block_is_named(cls, value: str | None, info: ValidationInfo) -> str | None:
        if not value and info.data.get("scope") == "single_block":
            raise ValueError("node_id is required when scope is single_block")
        return value

    @field_validator("precision")
    @classmethod
    def _at_least_one_figure(cls, value: int, info: ValidationInfo) -> int:
        if value < 1 and info.data.get("number_format") == "sigfigs":
            raise ValueError("precision must be at least 1 significant figure")
        return value

    @property
    def selects_blocks(self) -> bool:
        """Whether the range is some blocks of a pipeline instead of all of it."""
        return self.scope in ("selected_blocks", "single_block")


type _PresetName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
]
_PRESETS = TypeAdapter(dict[_PresetName, ReportOptions])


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
    warnings: Sequence[str] = ()  # messages of the run that concern these results
    canvas_png: bytes | None = None  # picture of this pipeline's canvas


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


def _step_references(block_id: str, params: Mapping[str, Any], registry: Registry) -> list[str]:
    """Reference keys of one block and the blocks its parameters imply (may repeat)."""
    if block_id == DATASET_BLOCK or block_id not in registry:
        return []
    parsed = cast("Any", parse_params(registry.get(block_id).params_type, dict(params)))
    blocks = [block_id, *_implied_blocks(block_id, parsed, registry)]
    return [key for item in blocks for key in registry.meta(item).references]


def reference_keys(doc: dict[str, Any], node_id: str, registry: Registry) -> list[str]:
    """Bibliography keys of exactly the blocks ``node_id`` depends on, first-use order."""
    # Lazy: the api package imports this module.
    from vibechem_engine.api.records import cut  # noqa: PLC0415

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
    for nid in graphlib.TopologicalSorter(graph).static_order():
        node = by_id[nid]
        keys += _step_references(str(node.get("block_id", "")), node.get("params", {}), registry)
    return list(dict.fromkeys(keys))


def _number(value: object, options: ReportOptions) -> str:
    """``value`` in the report's number format; the localized "n/a" when it is not finite.

    Without a ``number_format`` it is 8 significant digits with no trailing zeros. A chosen
    format keeps trailing zeros: they say how precise the number is.
    """
    na = TEXT[options.language]["not_a_number"]
    try:
        number = float(cast(Any, value))
    except (TypeError, ValueError):
        return na
    if not math.isfinite(number):
        return na
    if options.number_format is None:
        text = f"{number:.8g}"
    elif options.number_format == "decimals":
        text = f"{number:z.{options.precision}f}"  # z: never "-0.00"
    else:
        text = f"{number:#.{options.precision}g}".removesuffix(".")  # "#" gives "1234."
    return text.replace(".", options.decimal_sign)


def _cell(value: object, options: ReportOptions) -> str:
    if isinstance(value, (float, np.floating)):
        return _number(cast("Any", value), options)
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
    """``key=value`` pairs, exact: a rounded setting would not reproduce the run."""
    return ", ".join(f"{key}={_param_value(params[key])}" for key in sorted(params))


@dataclass(frozen=True)
class _Block:
    """One piece of a report section, drawn by each file type in its own way."""

    kind: Literal["heading", "text", "warning", "table", "picture", "list", "code"]
    text: str = ""  # the alternative text of a picture
    headers: Sequence[str] = ()  # a table without headers has row headings in column 0
    rows: Sequence[Sequence[str]] = ()
    numeric: frozenset[int] = frozenset()  # right-aligned columns
    items: Sequence[str] = ()
    data: bytes = b""
    extension: Literal["svg", "png"] = "png"


@dataclass(frozen=True)
class _Section:
    id: str
    title: str
    blocks: Sequence[_Block]


def _plot(results: Results, t: Mapping[str, str]) -> _Block | None:
    predictions = results.predictions
    if not predictions:
        return None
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
        return None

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
    return _Block("picture", t["plot_alt"], data=data, extension=fmt)


def _methods_paragraph(source: ReportSource, options: ReportOptions, *, with_results: bool) -> str:
    t = TEXT[options.language]
    registry = default_registry()
    datasets_text = ", ".join(dataset.name for dataset in source.datasets)
    total_samples = sum(dataset.n_samples for dataset in source.datasets)
    sentences = [t["methods_data"].format(datasets=datasets_text, n_samples=total_samples)]

    steps_parts: list[str] = []
    for step in source.steps:
        cite_text = ""
        if step.block_id in registry:
            cited = registry.meta(step.block_id).references
            cites = [references.cite(ref) for ref in references.get(cited)]
            cite_text = "; ".join(cites)
        label = f"{step.block_id} v{step.version}" if options.include_versions else step.block_id
        steps_parts.append(f"{label} ({cite_text})" if cite_text else label)
    if steps_parts:
        key = "methods_selected_steps" if options.selects_blocks else "methods_steps"
        sentences.append(t[key].format(steps="; ".join(steps_parts)))

    if with_results:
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
        sentences.append(t[f"methods_validation_{results.kind}"].format(n_folds=n_folds))

    version = source.versions.get("vibechem-engine") or source.versions.get("vibechem-core", "")
    if options.include_seed and options.include_versions:
        sentences.append(
            t["methods_seed_version"].format(seed=source.run.seed, version=version),
        )
    elif options.include_seed:
        sentences.append(t["methods_seed"].format(seed=source.run.seed))
    elif options.include_versions:
        sentences.append(t["methods_version"].format(version=version))
    return " ".join(sentences)


def _in_scope(
    sources: Sequence[ReportSource], options: ReportOptions
) -> list[tuple[ReportSource, bool]]:
    """The sources of the chosen range, and whether each one's results are part of it."""
    if not sources:
        raise ValueError("A report needs at least one result")
    if options.scope == "project":
        return [(source, True) for source in sources]
    pipeline = [source for source in sources if source.pipeline_id == sources[0].pipeline_id]
    if not options.selects_blocks:
        return [(source, True) for source in pipeline]

    single = options.scope == "single_block"
    wanted = {options.node_id or ""} if single else set(options.node_ids)
    missing = set(wanted)
    parts: list[tuple[ReportSource, bool]] = []
    # Selected results first, so a block upstream of several results is listed only once.
    for source in sorted(pipeline, key=lambda item: item.node_id not in wanted):
        with_results = source.node_id in wanted
        nodes = {source.node_id, *(item.node_id for item in (*source.steps, *source.datasets))}
        found = nodes & (wanted if with_results else missing)
        if found:
            steps = tuple(step for step in source.steps if step.node_id in found)
            parts.append((replace(source, steps=steps), with_results))
            missing -= found
    if missing:
        raise ValueError(f"Blocks not part of these results: {', '.join(sorted(missing))}")
    return parts


def _provenance(source: ReportSource, options: ReportOptions) -> _Section:
    t = TEXT[options.language]
    run = source.run
    rows: list[tuple[str, str]] = []
    if options.include_versions:
        for key, label in (
            ("vibechem-engine", t["label_vibechem_version"]),
            ("vibechem-core", t["label_core_version"]),
            ("python", t["label_python"]),
            ("numpy", t["label_numpy"]),
        ):
            if key in source.versions:
                rows.append((label, source.versions[key]))
    rows += [(t["label_project"], source.project_name), (t["label_run_id"], run.run_id)]
    if options.include_seed:
        rows.append((t["label_seed"], str(run.seed)))
    rows += [
        (t["label_started"], run.started_at or ""),
        (t["label_finished"], run.finished_at or ""),
        (t["label_cores"], str(run.cores_used)),
        (t["label_pipeline"], source.pipeline_name),
        (t["label_pipeline_id"], source.pipeline_id),
        (t["label_revision"], str(source.revision)),
        (t["label_node"], f"{source.node_label} ({source.node_id})"),
        (t["label_generated"], source.generated_at),
    ]
    blocks = [
        _Block("table", rows=rows),
        _Block("heading", t["label_dataset"]),
        _Block(
            "table",
            headers=(t["header_dataset"], t["header_samples"], t["header_data_hash"]),
            rows=[(item.name, str(item.n_samples), item.result_key) for item in source.datasets],
            numeric=frozenset({1}),
        ),
    ]
    if options.include_settings and options.form == "full":
        headers = [t["header_block"], t["header_version"], t["header_parameters"]]
        steps = [[step.block_id, step.version, _params_text(step.params)] for step in source.steps]
        if not options.include_versions:
            for row in (headers, *steps):
                del row[1]
        blocks += [
            _Block("heading", t["section_steps"]),
            _Block("table", headers=headers, rows=steps),
        ]
    return _Section("provenance", t["section_provenance"], blocks)


def _warnings(source: ReportSource, options: ReportOptions) -> list[_Block]:
    """The warnings asked for. A data leak is always told (Quan): it makes the numbers wrong."""
    texts = list(source.warnings) if options.include_warnings else []
    if not source.results.leakage_safe:
        texts.insert(0, TEXT[options.language]["leakage_warning"])
    return [_Block("warning", text) for text in texts]


def _results(source: ReportSource, options: ReportOptions) -> _Section:
    t = TEXT[options.language]
    results = source.results
    blocks: list[_Block] = []
    if results.y_unit:
        blocks.append(_Block("text", f"{t['label_y_unit']}: {results.y_unit}"))
    blocks += _warnings(source, options)
    if results.metrics:
        metrics = [(str(name), _number(value, options)) for name, value in results.metrics.items()]
        blocks += [
            _Block("heading", t["section_metrics"]),
            _Block(
                "table",
                headers=(t["header_metric"], t["header_value"]),
                rows=metrics,
                numeric=frozenset({1}),
            ),
        ]
    outer = results.details.get("outer")
    if outer and isinstance(outer, list) and options.include_tables and options.form == "full":
        columns = ("fold", "repeat", "chain", "n_lv")
        folds = [
            [
                *(_cell(entry.get(name, ""), options) for name in columns),
                _number(entry.get("inner_rmsecv"), options),
            ]
            for entry in cast("list[Mapping[str, Any]]", outer)
        ]
        blocks += [
            _Block("heading", t["section_outer_folds"]),
            _Block(
                "table",
                headers=[t[f"header_{name}"] for name in (*columns, "inner_rmsecv")],
                rows=folds,
                numeric=frozenset({0, 1, 3, 4}),
            ),
        ]
    return _Section("results", t["section_results"], blocks)


def _predictions(source: ReportSource, options: ReportOptions) -> _Section | None:
    predictions = source.results.predictions
    if not predictions:
        return None
    t = TEXT[options.language]
    columns = list(predictions)[:12]
    total = min(len(predictions[column]) for column in columns)
    shown = min(MAX_PREDICTION_ROWS, total)
    rows = [
        [_cell(predictions[column][index], options) for column in columns] for index in range(shown)
    ]
    numeric = frozenset(
        index
        for index, column in enumerate(columns)
        if np.issubdtype(np.asarray(predictions[column]).dtype, np.number)
    )
    blocks = [
        _Block("text", t["showing_rows"].format(shown=shown, total=total)),
        _Block("table", headers=[str(name) for name in columns], rows=rows, numeric=numeric),
    ]
    return _Section("predictions", t["section_predictions"], blocks)


def _source_sections(
    source: ReportSource, options: ReportOptions, *, with_results: bool, with_canvas: bool
) -> list[_Section]:
    t = TEXT[options.language]
    full = options.form == "full"
    if options.form == "methods_text":
        blocks = _warnings(source, options) if with_results else []
        text = _methods_paragraph(source, options, with_results=with_results)
        return [_Section("methods", t["section_methods"], [*blocks, _Block("text", text)])]

    sections = [_provenance(source, options)]
    if with_canvas:
        if source.canvas_png is None:
            canvas = _Block("text", t["canvas_missing"])
        elif source.canvas_png.startswith(PNG_SIGNATURE):
            canvas = _Block("picture", t["canvas_alt"], data=source.canvas_png)
        else:
            raise ValueError("The picture of the canvas is not a PNG image")
        sections.append(_Section("canvas", t["section_canvas"], [canvas]))
    if with_results:
        sections.append(_results(source, options))
        plot = _plot(source.results, t) if options.include_plots else None
        if plot is not None:
            sections.append(_Section("plots", t["section_plots"], [plot]))
        predictions = _predictions(source, options) if full and options.include_tables else None
        if predictions is not None:
            sections.append(predictions)
    if full and options.include_methods_paragraph:
        text = _methods_paragraph(source, options, with_results=with_results)
        sections.append(_Section("methods", t["section_methods"], [_Block("text", text)]))
    return sections


def _bibliography(keys: Sequence[str], options: ReportOptions) -> _Section:
    t = TEXT[options.language]
    refs = references.get(keys)
    bibtex = options.bib_format == "bibtex"
    blocks = [
        _Block("list", items=[references.format_reference(ref) for ref in refs]),
        _Block("heading", t["section_bibtex"] if bibtex else t["section_ris"]),
        _Block("code", references.to_bibtex(refs) if bibtex else references.to_ris(refs)),
    ]
    return _Section("bibliography", t["section_bibliography"], blocks)


def _sections(
    source: ReportSource | Sequence[ReportSource], keys: Sequence[str], options: ReportOptions
) -> list[_Section]:
    """Everything the chosen range, form and contents put in the report, in order."""
    sources = [source] if isinstance(source, ReportSource) else list(source)
    parts = _in_scope(sources, options)
    sections: list[_Section] = []
    drawn: set[str] = set()  # one canvas picture per pipeline
    for number, (part, with_results) in enumerate(parts, start=1):
        with_canvas = options.include_canvas_image and part.pipeline_id not in drawn
        drawn.add(part.pipeline_id)
        for section in _source_sections(
            part, options, with_results=with_results, with_canvas=with_canvas
        ):
            if len(parts) == 1:
                sections.append(section)
                continue
            title = f"{section.title}: {part.pipeline_name} / {part.node_label}"
            sections.append(replace(section, id=f"{section.id}-{number}", title=title))

    if options.include_bibliography and options.form != "summary":
        if options.selects_blocks or len(parts) < len(sources):
            registry = default_registry()
            cited = {
                key
                for part, _ in parts
                for step in part.steps
                for key in _step_references(step.block_id, step.params, registry)
            }
            keys = [key for key in keys if key in cited]
        sections.append(_bibliography(keys, options))
    return sections


def _text_options(options: ReportOptions) -> ReportOptions:
    """The options of a plain-text report: tables and numbers, prose only as ``methods_text``."""
    return options.model_copy(
        update={
            "include_canvas_image": False,
            "include_plots": False,
            "include_methods_paragraph": False,
            "include_bibliography": options.include_bibliography and options.form == "methods_text",
        }
    )


def _data_uri(block: _Block) -> str:
    mime = "image/svg+xml" if block.extension == "svg" else "image/png"
    return f"data:{mime};base64,{base64.b64encode(block.data).decode('ascii')}"


def render_report(
    source: ReportSource | Sequence[ReportSource], keys: Sequence[str], options: ReportOptions
) -> str:
    """Render a self-contained HTML report for ``source`` and bibliography ``keys``.

    ``source`` is one result, or every result the ranges may choose from: ``project`` takes
    them all, the other ranges stay in the pipeline of the first one.
    """
    from jinja2 import Environment, StrictUndefined  # noqa: PLC0415

    environment = Environment(
        autoescape=True, undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True
    )
    return environment.from_string(TEMPLATE).render(
        lang=options.language,
        t=TEXT[options.language],
        sections=_sections(source, keys, options),
        data_uri=_data_uri,
    )


def render_preview(
    source: ReportSource | Sequence[ReportSource],
    keys: Sequence[str],
    options: ReportOptions,
    fmt: ReportFormat = "html",
) -> str:
    """HTML showing what a report of file type ``fmt`` will hold; writes nothing to disk."""
    return render_report(source, keys, _text_options(options) if fmt == "txt" else options)


def _one_line(text: str) -> str:
    return " ".join(text.split())


def _md(text: str) -> str:
    """``text`` as literal Markdown: no user value can become HTML, a link or a picture."""
    escaped = re.sub(r"([\\`*_\[\]|~#!$])", r"\\\1", _one_line(text))
    return escaped.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _md_table(block: _Block) -> str:
    width = len(block.headers) or max((len(row) for row in block.rows), default=1)
    rule = ["---:" if index in block.numeric else "---" for index in range(width)]
    lines = [[_md(text) for text in block.headers] or [""] * width, rule]
    lines += [[_md(cell) for cell in row] for row in block.rows]
    return "\n".join(f"| {' | '.join(line)} |" for line in lines)


def _numbered(items: Sequence[str]) -> str:
    return "\n".join(f"{number}. {item}" for number, item in enumerate(items, start=1))


def render_markdown(
    source: ReportSource | Sequence[ReportSource],
    keys: Sequence[str],
    options: ReportOptions,
    folder: str,
) -> tuple[str, dict[str, bytes]]:
    """The Markdown text and its pictures by file name, linked as ``./<folder>/<name>``."""
    if folder in ("", ".", "..") or PurePath(folder).name != folder:
        raise ValueError(f"The picture folder must be a plain folder name, not {folder!r}")
    pictures: dict[str, bytes] = {}
    out = [f"# {_md(TEXT[options.language]['title'])}"]
    for section in _sections(source, keys, options):
        out.append(f"## {_md(section.title)}")
        for block in section.blocks:
            match block.kind:
                case "heading":
                    out.append(f"### {_md(block.text)}")
                case "text":
                    out.append(_md(block.text))
                case "warning":
                    out.append(f"> **{_md(block.text)}**")
                case "table":
                    out.append(_md_table(block))
                case "list":
                    out.append(_numbered([_md(item) for item in block.items]))
                case "code":
                    out.append(f"```\n{block.text.rstrip()}\n```")
                case "picture":
                    name = f"fig_{len(pictures) + 1:02d}.{block.extension}"
                    pictures[name] = block.data
                    out.append(f"![{_md(block.text)}](./{quote(folder)}/{name})")
    return "\n\n".join(out) + "\n", pictures


def _columns(text: str) -> int:
    """The width of ``text`` in a fixed-width font: East Asian wide characters take two cells."""
    wide = sum(unicodedata.east_asian_width(char) in "WF" for char in text)
    return len(text) + wide - sum(unicodedata.combining(char) > 0 for char in text)


def _text_table(block: _Block) -> str:
    lines = [[_one_line(cell) for cell in row] for row in (block.headers, *block.rows) if row]
    widths = [max(map(_columns, column)) for column in zip(*lines, strict=True)]
    if block.headers:
        lines.insert(1, ["-" * width for width in widths])
    out: list[str] = []
    for line in lines:
        cells: list[str] = []
        for index, (cell, width) in enumerate(zip(line, widths, strict=True)):
            space = " " * (width - _columns(cell))
            cells.append(space + cell if index in block.numeric else cell + space)
        out.append("  ".join(cells).rstrip())
    return "\n".join(out)


def _underlined(text: str, char: str) -> str:
    line = _one_line(text)
    return f"{line}\n{char * _columns(line)}"


def render_text(
    source: ReportSource | Sequence[ReportSource], keys: Sequence[str], options: ReportOptions
) -> str:
    """A plain-text report: tables, key numbers and warnings (prose only as ``methods_text``)."""
    out = [_underlined(TEXT[options.language]["title"], "=")]
    for section in _sections(source, keys, _text_options(options)):
        out.append(_underlined(section.title, "-"))
        for block in section.blocks:
            if block.kind == "table":
                out.append(_text_table(block))
            elif block.kind == "list":
                out.append(_numbered([_one_line(item) for item in block.items]))
            elif block.kind == "code":
                out.append(block.text.rstrip())
            else:
                out.append(_one_line(block.text))
    return "\n\n".join(out) + "\n"


def write_report(
    source: ReportSource | Sequence[ReportSource],
    keys: Sequence[str],
    options: ReportOptions,
    fmt: ReportFormat,
    out_path: Path,
) -> None:
    """Write a report atomically; Markdown pictures go in ``<stem>_assets`` beside the file.

    The pictures are written before the text that links to them. Other files already in that
    folder are left alone.
    """
    if fmt == "html":
        text = render_report(source, keys, options)
    elif fmt == "txt":
        text = render_text(source, keys, options)
    elif fmt == "md":
        folder = out_path.with_name(f"{out_path.stem}_assets")
        text, pictures = render_markdown(source, keys, options, folder.name)
        if pictures and (folder.is_symlink() or folder.is_junction()):
            raise ValueError(f"The picture folder is a link to another place: {folder}")
        for name, data in pictures.items():
            write_atomic(folder / name, data)
    else:
        raise ValueError(f"Unknown report format: {fmt}")
    write_atomic(out_path, text.encode("utf-8"))


def dump_presets(presets: Mapping[str, ReportOptions]) -> str:
    """Named report options as JSON (``{name: options}``) for a profile or project."""
    return _PRESETS.dump_json(_PRESETS.validate_python(dict(presets)), indent=2).decode("utf-8")


def load_presets(text: str) -> dict[str, ReportOptions]:
    """The presets of :func:`dump_presets`; a damaged file raises ``ValidationError``."""
    return _PRESETS.validate_json(text)
