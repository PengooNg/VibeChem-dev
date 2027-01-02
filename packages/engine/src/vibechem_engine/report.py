# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/report.py
"""Analysis reports as HTML, Markdown and plain text (T6.14a, Stage 8.3).

:func:`reference_keys` collects the bibliography keys of exactly the blocks a pipeline
node's results depend on (including blocks implied by ``SearchOption`` parameters and the
grid search inside nested CV). :class:`ReportOptions` picks the range, form and contents;
:func:`_sections` turns it and the :class:`ReportSource` items into sections of blocks (the
result first, the record of the run last), which :func:`render_report` (one HTML file with inline CSS and base64 pictures),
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
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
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
from vibechem_core.blocks.validate.validation import (
    FOLD_BLOCKS,
    ValidationTest,
    dump_tests,
    parse_tests,
)
from vibechem_core.data import Results
from vibechem_core.errors import ParamError, VibeChemWarning
from vibechem_core.registry import Registry
from vibechem_engine import references
from vibechem_engine.figures import (
    FigureSpec,
    axis_unit_label,
    can_draw,
    render_figure,
    write_atomic,
)
from vibechem_engine.graph.groups import WHEN_KEY, when_key
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.report_text import TEMPLATE, TEXT

__all__ = [
    "ReportDataset",
    "ReportFormat",
    "ReportNodeSummary",
    "ReportOptions",
    "ReportRun",
    "ReportSource",
    "ReportStep",
    "dump_presets",
    "load_presets",
    "reference_keys",
    "render_empty_preview",
    "render_markdown",
    "render_preview",
    "render_report",
    "render_text",
    "report_step",
    "write_report",
]


SVG_MAX_POINTS = 5000
MAX_PREDICTION_ROWS = 200
MAX_PREDICTION_COLUMNS = 24
TABLE_COLUMNS = 6  # beside the first ones: a wider table is split to fit an A4 page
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
    labels: dict[str, str] = Field(default_factory=dict[str, str])  # i18n key -> text of the app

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
    """One pipeline step; ``label`` is the user's own name for the block, or ``""``."""

    node_id: str
    label: str
    block_id: str
    version: str
    params: Mapping[str, Any]
    tried: Mapping[str, Any] = field(default_factory=dict[str, Any])  # ``try`` of the node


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
class ReportNodeSummary:
    """What a finished node without ``Results`` gave, for its report."""

    block_id: str
    n_samples: int | None = None
    n_variables: int | None = None
    axis_unit: str | None = None
    axis_min: float | None = None
    axis_max: float | None = None
    signal_unit: str | None = None
    split_counts: tuple[tuple[str, int], ...] = ()
    n_folds: int | None = None
    n_repeats: int | None = None
    n_components: int | None = None
    explained_variance_ratio: tuple[float, ...] = ()
    y_columns: tuple[str, ...] = ()  # that a model predicts
    classes: tuple[str, ...] = ()
    table_columns: Mapping[str, Any] | None = None
    plot_panels: tuple[Mapping[str, Any], ...] = ()
    plot_kind: Literal["spectra", "scores", "coefficients", "figure", ""] = ""
    figure_missing: bool = False  # a plot of a kind that reports do not draw


@dataclass(frozen=True)
class ReportSource:
    """Everything :func:`render_report` needs to describe one node's results."""

    project_name: str
    pipeline_id: str
    pipeline_name: str
    revision: int
    node_id: str
    node_label: str
    results: Results | None
    steps: Sequence[ReportStep]
    datasets: Sequence[ReportDataset]
    run: ReportRun
    versions: Mapping[str, str]
    generated_at: str
    warnings: Sequence[str | Warning] = ()  # of the run, about these results
    canvas_png: bytes | None = None  # picture of this pipeline's canvas
    node_summary: ReportNodeSummary | None = None


# Papers about one method of a block: cited only when that method ran or was tried.
_PAPERS_OF: dict[str, tuple[str, dict[str, tuple[str, ...]]]] = {
    "explore.hierarchical": ("linkage", {"ward1963hierarchical": ("ward",)}),
    "explore.kmeans": ("init", {"arthur2007kmeanspp": ("k-means++",)}),
    "model.pls": ("algorithm", {"dejong1993simpls": ("simpls",)}),
    "model.simca": (
        "acceptance",
        {
            "pomerantsev2008ddsimca": ("dd_simca",),
            "kucheryavskiy2024ddsimca": ("dd_simca",),
            "jackson1979q": ("classic",),
            "tracy1992t2": ("classic",),
        },
    ),
    "preprocess.baseline": (
        "method",
        {
            "eilers2005asls": ("als",),
            "zhang2010airpls": ("airpls",),
            "ryan1988snip": ("snip",),
            "morhac2008snip": ("snip",),
        },
    ),
    "preprocess.convert": ("conversion", {"kubelka1931": ("reflectance_to_kubelka_munk",)}),
    "preprocess.despike": (
        "method",
        {"whitaker2018despike": ("whitaker_hayes",), "cocalopez2024spike": ("coca_lopez",)},
    ),
}


def _in_use(tried: Mapping[str, Any], name: str, value: Any) -> list[Any]:
    """The values that setting ``name`` had: those tried, or else ``value``."""
    listed = tried.get(name)
    return cast("list[Any]", listed) if isinstance(listed, list) else [value]


def _papers(block_id: str, used: Mapping[str, Sequence[Any]], registry: Registry) -> list[str]:
    """The references of a block, without those of methods that are not in ``used`` (every
    value of each setting that ran)."""
    param, only_for = _PAPERS_OF.get(block_id, ("", {}))
    values = used.get(param, ())
    return [
        key
        for key in registry.meta(block_id).references
        if key not in only_for or any(value in only_for[key] for value in values)
    ]


def _test_blocks(test: ValidationTest) -> list[tuple[str, Mapping[str, Any]]]:
    """The blocks, with their settings, that a test of a Validation block runs."""
    found: list[tuple[str, Mapping[str, Any]]] = []
    if test.type in FOLD_BLOCKS:
        found.append((FOLD_BLOCKS[test.type].block_id, test.params))
    elif test.type == "test_set":
        found.append((test.split.block_id, test.split.params))
    elif test.type == "permutation":
        found.append(("validate.permutation", {}))
        found += _test_blocks(test.folds)
    if test.inner is not None:
        found += _test_blocks(test.inner)
    return found


def _implied_blocks(block_id: str, parsed: Any) -> list[tuple[str, Mapping[str, Any]]]:
    """The blocks, with their settings, that the parameters of a block name."""
    found: list[tuple[str, Mapping[str, Any]]] = []
    if block_id == "validate.nested_cv":
        found.append(("validate.grid_search", {}))
    if block_id == "validate.validation":
        for test in parse_tests(parsed.tests):
            found += _test_blocks(test)
    for item in dataclasses.fields(parsed):
        value = getattr(parsed, item.name)
        options = [value]
        if isinstance(value, SearchSpace):
            options = [option for slot in value.slots for option in slot]
        found += [(o.block_id, o.params) for o in options if isinstance(o, SearchOption)]
    return found


def _step_references(step: ReportStep, registry: Registry) -> list[str]:
    """Reference keys of a step and of the blocks its parameters imply (may repeat)."""
    if step.block_id == DATASET_BLOCK or step.block_id not in registry:
        return []
    meta = registry.meta(step.block_id)
    used: dict[str, Sequence[Any]] = {
        name: _in_use(step.tried, name, step.params.get(name, spec.default))
        for name, spec in meta.params
    }
    keys = _papers(step.block_id, used, registry)
    try:
        params_type = registry.get(step.block_id).params_type
        implied = _implied_blocks(step.block_id, parse_params(params_type, dict(step.params)))
    except ParamError:  # settings of another version of the block
        return keys
    for block_id, params in implied:
        if block_id in registry:
            defaults = {name: spec.default for name, spec in registry.meta(block_id).params}
            values = {name: [value] for name, value in {**defaults, **params}.items()}
            keys += _papers(block_id, values, registry)
    if step.block_id == "validate.validation":
        permuted = "validate.permutation" in dict(implied)
        nested = '"inner"' in str(step.params.get("tests", ""))
        unused = {"phipson2010permutation": permuted, "varma2006bias": nested}
        keys = [key for key in keys if unused.get(key, True)]
    return keys


def report_step(node: Mapping[str, Any], version: str = "") -> ReportStep:
    """A node of a pipeline document as a step of a report; the tests of a Validation node
    are one of its settings."""
    params = dict(cast("Mapping[str, Any]", node.get("params") or {}))
    if node.get("tests") is not None:
        params["tests"] = dump_tests(node["tests"])
    return ReportStep(
        node_id=str(node["node_id"]),
        label=str(node.get("label") or ""),
        block_id=str(node.get("block_id", "")),
        version=version,
        params=params,
        tried=cast("Mapping[str, Any]", node.get("try") or {}),
    )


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
        keys += _step_references(report_step(by_id[nid]), registry)
    return list(dict.fromkeys(keys))


def _number(value: object, options: ReportOptions) -> str:
    """``value`` in the report's number format; the localized "n/a" when it is not finite.

    Without a ``number_format`` it is 8 significant digits with no trailing zeros. A chosen
    format keeps trailing zeros: they say how precise the number is. Significant figures never
    round the whole part of a number (``1234.5`` with 3 figures is ``1234``).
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
        text = _figures(number, options.precision)
    return text.replace(".", options.decimal_sign)


def _figures(number: float, precision: int) -> str:
    power = int(f"{number:.{precision - 1}e}".partition("e")[2])  # after rounding
    if number != 0 and not -4 <= power < 15:
        return f"{number:.{precision - 1}e}"
    return f"{number:.{max(0, precision - 1 - power)}f}"


def _brief(value: object, options: ReportOptions) -> str:
    """A number of the summary table: 3 figures unless a format is chosen."""
    if options.number_format is None:
        options = options.model_copy(update={"number_format": "sigfigs", "precision": 3})
    return _number(value, options)


def _cell(value: object, options: ReportOptions) -> str:
    if isinstance(value, (bool, np.bool_)):
        return TEXT[options.language]["yes" if value else "no"]
    if isinstance(value, (float, np.floating)):
        return _number(cast("Any", value), options)
    return str(value)


_MONTHS = (
    "January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December",
)  # fmt: skip


def _date(moment: str, language: str) -> str:
    """The day of an ISO time, in this computer's time zone and in words."""
    day = datetime.fromisoformat(moment).astimezone()
    if language in ("ja", "zh"):
        return f"{day.year}年{day.month}月{day.day}日"
    if language == "vi":
        return f"ngày {day.day} tháng {day.month} năm {day.year}"
    return f"{day.day} {_MONTHS[day.month - 1]} {day.year}"  # strftime would follow the locale


# Names that are the same in every language.
_METRICS = {
    "rmsec": "RMSEC", "rmsecv": "RMSECV", "rmsep": "RMSEP", "r2c": "R²", "r2cv": "R²", "r2p": "R²",
    "sec": "SEC", "secv": "SECV", "sep": "SEP", "press": "PRESS", "rss_c": "RSS", "rss_p": "RSS",
}  # fmt: skip
_COLUMNS = {"t2": "T²", "q": "Q", "dmodx": "DModX"}
_COLUMN_KINDS = {
    "y_true_": "col_measured",
    "y_pred_": "col_predicted",
    "score_": "col_score",
    "member_": "col_member",
}
# What the reader wants to know first.
_HEADLINE = (
    "rmsecv", "r2cv", "rpd_cv", "rmsep", "r2p", "rpd_p",
    "accuracy_cv", "sensitivity_cv", "specificity_cv",
    "accuracy_p", "sensitivity_p", "specificity_p", "p_value",
)  # fmt: skip
_IN_Y_UNITS = re.compile(r"rmse(c|cv|p)|se(c|cv|p)|bias_(c|cv|p)")


def _plain(name: str) -> str:
    return name.rpartition(".")[2].replace("_", " ")


class _Names:
    """Blocks, settings, metrics and warnings in the words of the app (``options.labels``).

    Without a label the id is written as words, so a report asked for without the app still reads.
    """

    def __init__(self, options: ReportOptions) -> None:
        self.options = options
        self.t = TEXT[options.language]
        self.registry = default_registry()

    def label(self, key: str, default: str) -> str:
        return self.options.labels.get(key) or default

    def block(self, block_id: str) -> str:
        return self.label(f"blocks.{block_id}.title", _plain(block_id))

    def step(self, step: ReportStep) -> str:
        return step.label or self.block(step.block_id)

    def metric(self, name: str) -> str:
        known = _METRICS.get(name, _plain(name))
        base, _, group = name.rpartition("_")
        if group in ("c", "p"):  # the app names the cross-validated metric only
            known = self.label(f"metrics.names.{base}_cv", known)
        return self.label(f"metrics.names.{name}", known)

    def column(self, name: str) -> str:
        """The heading of a column of the predictions."""
        if name in _COLUMNS:
            return _COLUMNS[name]
        if f"col_{name}" in self.t:
            return self.t[f"col_{name}"]
        for prefix, key in _COLUMN_KINDS.items():
            if name.startswith(prefix):
                rest = name.removeprefix(prefix)
                return self.t[key].format(column=rest, name=rest)
        return _plain(name)

    def settings(
        self,
        block_id: str,
        params: Mapping[str, Any],
        *,
        changed: bool,
        tried: Mapping[str, Any] | None = None,
    ) -> list[tuple[str, str]]:
        """Settings and values of a block: all, or only those that are changed and in use. A
        setting in ``tried`` has all the values that were compared, in place of its own."""
        key = f"blocks.{block_id}.params."
        as_stored = [
            (self.label(key + k, _plain(k)), self._value("", v)) for k, v in params.items()
        ]
        if block_id not in self.registry:
            return as_stored
        try:
            block = self.registry.get(block_id)
            parsed = cast("Any", parse_params(block.params_type, dict(params)))
        except ParamError:  # settings of another version of the block: a report still names them
            return as_stored
        tried = tried or {}
        scoped = cast("Mapping[str, Mapping[str, Mapping[str, Any]]]", tried.get(WHEN_KEY, {}))
        found: list[tuple[str, str]] = []
        for name, spec in self.registry.meta(block_id).params:
            value, title = getattr(parsed, name), self.label(key + name, _plain(name))
            options = f"{key}{name}.options."
            rule = spec.visible_if
            # the values of the setting above this one that make it count
            above = [] if rule is None else _in_use(tried, rule[0], getattr(parsed, rule[0]))
            above = [v for v in above if rule is not None and v in rule[1]]
            own = [
                (v, values[name])
                for v in above
                if rule is not None
                and name in (values := scoped.get(rule[0], {}).get(when_key(v), {}))
            ]
            for v, values in own:
                method = self._value(f"{key}{cast('Any', rule)[0]}.options.", v)
                found.append((f"{title} ({method})", self._tried(options, values)))
            if own and len(own) == len(above):
                continue
            if name in tried:
                if above or rule is None:
                    found.append((title, self._tried(options, tried[name])))
                continue
            if changed and ((rule is not None and not above) or value == spec.default):
                continue
            if block_id == "validate.validation" and name == "tests":
                text = "; ".join(self.test(test) for test in parse_tests(value))
            else:
                text = self._value(options, value)
            found.append((title, text))
        return found

    def _tried(self, options: str, values: object) -> str:
        """The values of a ``try`` entry, a list or a range."""
        if isinstance(values, Mapping):
            ends = {"step": 1, **cast("Mapping[str, Any]", values)}
            text = self.t["tried_range"].format(
                start=ends.get("from"), stop=ends.get("to"), step=ends["step"]
            )
        else:
            text = ", ".join(self._value(options, v) for v in cast("Sequence[Any]", values))
        return self.t["tried"].format(values=text)

    def used(self, block_id: str, params: Mapping[str, Any]) -> str:
        """A block with its changed settings, in one line."""
        settings = "; ".join(f"{k}: {v}" for k, v in self.settings(block_id, params, changed=True))
        return f"{self.block(block_id)} ({settings})" if settings else self.block(block_id)

    def test(self, test: ValidationTest) -> str:
        """One test of a Validation block."""
        if test.type in FOLD_BLOCKS:
            text = self.used(FOLD_BLOCKS[test.type].block_id, test.params)
        elif test.type == "from_column":
            text = self.t["from_column"].format(column=test.params.get("column", ""))
        elif test.type == "test_set":
            split = self.used(test.split.block_id, test.split.params)
            text = f"{self.t['check_test_set']} ({split})"
        else:
            text = f"{self.t['check_permutation']} ({self.test(test.folds)})"
        if test.inner is None:
            return text
        return f"{text}, {self.t['inside'].format(name=self.test(test.inner))}"

    def chain(self, chain: str) -> str:
        """The preprocessing that an inner search chose (``chain_label`` JSON)."""
        try:
            steps = cast("list[dict[str, Any]]", json.loads(chain))
            names = [self.used(step["block_id"], step["params"]) for step in steps]
        except (ValueError, TypeError, KeyError):  # not a chain of this version
            return chain
        return ", ".join(names) or self.t["no_preprocessing"]

    def warning(self, warning: str | Warning) -> str:
        if not isinstance(warning, VibeChemWarning):
            return str(warning)
        text = self.options.labels.get(warning.message_key)
        if text is None:
            values = ", ".join(f"{_plain(k)}: {v}" for k, v in warning.params.items())
            text = _plain(warning.message_key).capitalize()
            return f"{text} ({values})" if values else text

        def fill(match: re.Match[str]) -> str:
            value = warning.params.get(match[1], "")
            if isinstance(value, float):
                return _brief(value, self.options)
            return self.label(f"metrics.names.{value}", str(value))

        return re.sub(r"\{\{\s*(\w+)[^}]*\}\}", fill, text)

    def _value(self, key: str, value: object) -> str:
        """The exact value of a setting: a rounded one would not reproduce the run."""
        if isinstance(value, SearchOption):
            return self.used(value.block_id, value.params)
        if isinstance(value, SearchSpace):
            slots = [
                self.t["or"].join(
                    self.t["no_step"] if option is None else self._value("", option)
                    for option in slot
                )
                for slot in value.slots
            ]
            if len(slots) == 1:
                return slots[0]
            return " ".join(f"{number}. {slot}" for number, slot in enumerate(slots, start=1))
        if isinstance(value, bool):
            return self.t["yes" if value else "no"]
        if value is None or value == "":
            return self.t["not_set"]
        if isinstance(value, (tuple, list)):  # ranges of the axis
            return ", ".join(
                "–".join(str(end) for end in cast("Sequence[Any]", item))
                if isinstance(item, (tuple, list))
                else str(item)
                for item in cast("Sequence[Any]", value)
            )
        text = str(value).removesuffix(".0") if isinstance(value, float) else str(value)
        return self.label(f"{key}{value}", text)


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


@dataclass(frozen=True)
class _Part:
    """One result of the report; ``source.steps`` holds only the blocks of the chosen range."""

    source: ReportSource
    with_results: bool
    name: str
    models: Mapping[str, ReportStep]  # every model block before the result, by node id


@dataclass(frozen=True)
class _Report:
    title: str
    byline: str
    sections: Sequence[_Section]


def _y_columns(results: Results) -> list[str]:
    """The Y columns with measured and predicted values."""
    found = results.predictions or {}
    names = [name.removeprefix("y_true_") for name in found if name.startswith("y_true_")]
    return [name for name in names if f"y_pred_{name}" in found]


# What a chart does not show, beside the texts of report_text.py
_PLOT_NOTES = {
    "en": {
        "left_out": "No chart for {columns}: there are no pairs of measured and predicted numbers.",
        "first": "The chart shows the first {shown} of {total} Y columns.",
    },
    "ja": {
        "left_out": "{columns} のグラフはありません。実測値と予測値の数値の組がないためです。",
        "first": "グラフは {total} 個の Y 列のうち最初の {shown} 個を示します。",
    },
    "vi": {
        "left_out": "Không có biểu đồ cho {columns}: không có cặp giá trị đo và giá trị dự đoán nào.",
        "first": "Biểu đồ cho thấy {shown} cột Y đầu tiên trong tổng số {total} cột.",
    },
    "zh": {
        "left_out": "{columns} 没有图表：没有成对的实测值和预测值。",  # noqa: RUF001
        "first": "图表仅显示 {total} 个 Y 列中的前 {shown} 个。",
    },
}
MAX_PLOTS = 4


def _plot(results: Results, options: ReportOptions, model: str) -> list[_Block]:
    """Predicted against measured values of the first ``MAX_PLOTS`` Y columns that have them,
    and a note about the columns that are not drawn (R144)."""
    t = TEXT[options.language]
    predictions = results.predictions or {}
    unit = f" ({results.y_unit})" if results.y_unit else ""
    # A computer without a Japanese or Chinese font labels the axes in English, not in boxes
    axes = t if can_draw(t["col_measured"] + t["col_predicted"]) else TEXT["en"]
    panels: list[dict[str, object]] = []
    left_out: list[str] = []
    n_points = n_drawable = 0
    for name in _y_columns(results):
        try:
            truth = np.asarray(predictions[f"y_true_{name}"], dtype=np.float64)
            pred = np.asarray(predictions[f"y_pred_{name}"], dtype=np.float64)
        except (TypeError, ValueError):
            left_out.append(name)
            continue
        if truth.shape != pred.shape or truth.ndim != 1:
            left_out.append(name)
            continue
        finite = np.isfinite(truth) & np.isfinite(pred)
        if not bool(finite.any()):
            left_out.append(name)
            continue
        n_drawable += 1
        if n_drawable > MAX_PLOTS:
            continue
        n_points += int(finite.sum())
        panels.append(
            {
                "kind": "scatter",
                "series": [{"x": truth[finite].tolist(), "y": pred[finite].tolist()}],
                "x_label": axes["col_measured"].format(column=name) + unit,
                "y_label": axes["col_predicted"].format(column=name) + unit,
            }
        )
    notes: list[_Block] = []
    texts = _PLOT_NOTES[options.language]
    if n_drawable > MAX_PLOTS:
        notes.append(_Block("text", texts["first"].format(shown=MAX_PLOTS, total=n_drawable)))
    if left_out:
        notes.append(_Block("text", texts["left_out"].format(columns=", ".join(left_out))))
    if not panels:
        return notes

    several = len(panels) > 1
    spec = FigureSpec.model_validate(
        {
            "template": "double" if several else "single",
            "panel_labels": several,
            "font_pt": 8.0,
            "panels": panels,
        }
    )
    # An SVG holds one element per point: past SVG_MAX_POINTS the file would be megabytes
    fmt = "svg" if n_points <= SVG_MAX_POINTS else "png"
    data, _ = render_figure(spec, fmt, equal_line=True)
    caption = t["plot_caption_model"].format(model=model) if model else t["plot_caption"]
    return [_Block("picture", caption, data=data, extension=fmt), *notes]


def _n_folds(results: Results) -> int:
    outer = results.details.get("outer")
    if isinstance(outer, (list, tuple)):
        return len(cast("Sequence[Any]", outer))
    if results.predictions and "fold" in results.predictions:
        return int(np.unique(results.predictions["fold"]).size)
    return 0


def _methods_paragraph(source: ReportSource, options: ReportOptions, *, with_results: bool) -> str:
    t = TEXT[options.language]
    names = _Names(options)
    datasets_text = ", ".join(dataset.name for dataset in source.datasets)
    total_samples = sum(dataset.n_samples for dataset in source.datasets)
    sentences = [t["methods_data"].format(datasets=datasets_text, n_samples=total_samples)]

    steps_parts: list[str] = []
    for step in source.steps:
        cite_text = ""
        if step.block_id in names.registry:
            cited = dict.fromkeys(_step_references(step, names.registry))
            cites = [references.cite(ref) for ref in references.get(list(cited))]
            cite_text = "; ".join(cites)
        label = names.step(step)
        steps_parts.append(f"{label} ({cite_text})" if cite_text else label)
    if steps_parts:
        key = "methods_selected_steps" if options.selects_blocks else "methods_steps"
        sentences.append(t[key].format(steps="; ".join(steps_parts)))

    if with_results and source.results is not None:
        text = t[f"methods_validation_{source.results.kind}"]
        sentences.append(text.format(n_folds=_n_folds(source.results)))

    version = source.versions.get("vibechem-engine") or source.versions.get("vibechem-core", "")
    if options.include_seed and options.include_versions:
        sentences.append(
            t["methods_seed_version"].format(seed=source.run.seed, version=version),
        )
    elif options.include_seed:
        sentences.append(t["methods_seed"].format(seed=source.run.seed))
    elif options.include_versions:
        sentences.append(t["methods_version"].format(version=version))
    return ("" if options.language in ("ja", "zh") else " ").join(sentences)


def _numbered_names(names: Sequence[str]) -> list[str]:
    """``names`` with a number after each one that is there more than once."""
    seen: dict[str, int] = {}
    out: list[str] = []
    for name in names:
        seen[name] = seen.get(name, 0) + 1
        out.append(f"{name} {seen[name]}" if names.count(name) > 1 else name)
    return out


def _part(source: ReportSource, *, with_results: bool, options: ReportOptions) -> _Part:
    names = _Names(options)
    own = next((step for step in source.steps if step.node_id == source.node_id), None)
    name = source.node_label or (source.node_id if own is None else names.step(own))
    models = {step.node_id: step for step in source.steps if step.block_id.startswith("model.")}
    if others := [names.step(step) for key, step in models.items() if key != source.node_id]:
        name = f"{name} ({', '.join(others)})"
    return _Part(source, with_results, name, models)


def _in_scope(sources: Sequence[ReportSource], options: ReportOptions) -> list[_Part]:
    """The results of the chosen range; of chosen blocks, some only lend their steps."""
    if not sources:
        raise ValueError("A report needs at least one result")
    if options.scope == "project":
        return [_part(source, with_results=True, options=options) for source in sources]
    pipeline = [source for source in sources if source.pipeline_id == sources[0].pipeline_id]
    if not options.selects_blocks:
        return [_part(source, with_results=True, options=options) for source in pipeline]

    single = options.scope == "single_block"
    wanted = {options.node_id or ""} if single else set(options.node_ids)
    missing = set(wanted)
    parts: list[_Part] = []
    # Selected results first, so a block upstream of several results is listed only once.
    for source in sorted(pipeline, key=lambda item: item.node_id not in wanted):
        with_results = source.node_id in wanted
        nodes = {source.node_id, *(item.node_id for item in (*source.steps, *source.datasets))}
        found = nodes & (wanted if with_results else missing)
        if found:
            steps = tuple(step for step in source.steps if step.node_id in found)
            part = _part(source, with_results=with_results, options=options)
            parts.append(replace(part, source=replace(source, steps=steps)))
            missing -= found
    if missing:
        raise ValueError(f"Blocks not part of these results: {', '.join(sorted(missing))}")
    return parts


def _chunks[T](items: Sequence[T], size: int) -> list[Sequence[T]]:
    return [items[start : start + size] for start in range(0, len(items), size)]


@dataclass(frozen=True)
class _Tested:
    """One tested model: its metrics, by Y column when there are several."""

    model: str
    has_lv: bool
    metrics: Mapping[str, float] | None  # None: the model failed
    per_column: Mapping[str, Mapping[str, float]]
    n_lv: float | None

    def shown(self) -> dict[str, float]:
        """The metrics without the latent variables of a model that has none."""
        return {k: v for k, v in (self.metrics or {}).items() if k != "n_lv" or self.has_lv}


def _tested(part: _Part, names: _Names) -> list[list[_Tested]]:
    """The tested models, per test. Only a Validation block has several tests or models."""
    results = part.source.results
    assert results is not None
    entries = cast("list[dict[str, Any]]", results.details.get("models") or [])
    if not entries or "tests" not in results.details:  # one test of one model
        step = list(part.models.values())[-1] if part.models else None
        return [
            [
                _Tested(
                    names.step(step) if step else "",
                    step is not None and _has_lv(step.block_id, names),
                    results.metrics,
                    results.details.get("per_column") or {},
                    results.metrics.get("n_lv"),
                )
            ]
        ]
    labels = _numbered_names(
        [
            names.step(part.models[entry["node_id"]])
            if entry["node_id"] in part.models
            else names.block(str(entry["block_id"]))
            for entry in entries
        ]
    )
    out: list[list[_Tested]] = []
    for index in range(len(cast("list[Any]", results.details["tests"]))):
        tested: list[_Tested] = []
        for label, entry in zip(labels, entries, strict=True):
            test = entry["tests"][index] if entry["status"] == "succeeded" else None
            tested.append(
                _Tested(
                    label,
                    _has_lv(str(entry["block_id"]), names),
                    None if test is None else test["metrics"],
                    {} if test is None else test["details"].get("per_column") or {},
                    entry.get("n_lv"),
                )
            )
        out.append(tested)
    return out


def _has_lv(block_id: str, names: _Names) -> bool:
    known = block_id in names.registry
    return known and any(k == "n_components" for k, _ in names.registry.meta(block_id).params)


def _headline(metrics: Mapping[str, float]) -> list[str]:
    return [name for name in _HEADLINE if name in metrics] or list(metrics)[:6]


def _predicted(results: Results, options: ReportOptions) -> str:
    """The Y columns with their unit, or the classes."""
    predictions = results.predictions or {}
    if "class_true" in predictions:
        classes = [str(name) for name in np.unique(np.asarray(predictions["class_true"]))]
        shown = ", ".join(classes[:8]) + (" …" if len(classes) > 8 else "")
        return TEXT[options.language]["classes"].format(names=shown)
    text = ", ".join(_y_columns(results))
    return f"{text} ({results.y_unit})" if text and results.y_unit else text


def _chosen(results: Results, models: Sequence[str], names: _Names) -> list[tuple[str, str]]:
    """The steps that a Validation block chose for each model, when it had to choose."""
    entries = cast("list[dict[str, Any]]", results.details.get("models") or [])
    compared = cast("list[dict[str, Any]]", results.details.get("comparison") or [])
    title = names.t["label_chosen"]
    return [
        (
            title if len(entries) == 1 else f"{title}, {model}",
            " → ".join(names.used(s["block_id"], s["params"]) for s in entry["steps"]),
        )
        for entry, row, model in zip(entries, compared, models, strict=False)
        if entry.get("steps") and row.get("n_combinations", 1) > 1
    ]


def _summary(part: _Part, options: ReportOptions) -> list[_Block]:
    """What was predicted, on which samples, how it was checked and how well it went."""
    t = TEXT[options.language]
    names = _Names(options)
    source, results = part.source, part.source.results
    assert results is not None
    tested = _tested(part, names)[0]
    first = tested[0]
    alone = len(tested) == 1
    rows: list[tuple[str, str]] = []
    if predicted := _predicted(results, options):
        rows.append((t["label_predicted"], predicted))
    if alone and first.model:
        rows.append((t["label_model"], first.model))
        if first.has_lv and first.n_lv is not None:
            rows.append((names.metric("n_lv"), str(int(first.n_lv))))
    if "best_chain" in results.details:
        rows.append((t["header_chain"], names.chain(str(results.details["best_chain"]))))
    rows += _chosen(results, [item.model for item in tested], names)
    datasets = ", ".join(dataset.name for dataset in source.datasets)
    total = sum(dataset.n_samples for dataset in source.datasets)
    rows_seen = (results.predictions or {}).get("row_index")
    n = total if rows_seen is None else int(np.unique(rows_seen).size)
    text = t["samples_all" if n == total else "samples_part"]
    rows.append((t["label_samples"], text.format(n=n, total=total, datasets=datasets)))
    if f"check_{results.kind}" in t:
        text = t[f"check_{results.kind}"].format(n_folds=_n_folds(results))
        rows.append((t["label_checked"], text))

    def shown(name: str, value: object) -> str:
        unit = results.y_unit if results.y_unit and _IN_Y_UNITS.fullmatch(name) else ""
        return f"{_brief(value, options)} {unit}".rstrip()

    if alone and not first.per_column:
        metrics = first.shown()
        rows += [
            (names.metric(name), shown(name, metrics[name]))
            for name in _headline(metrics)
            if name != "n_lv"
        ]
        return [_Block("table", rows=rows)]

    # Several models or Y columns: one line each
    by_column = any(item.per_column for item in tested)
    lines: list[tuple[_Tested, str, Mapping[str, float] | None]] = []
    for item in tested:
        if item.metrics is None or not item.per_column:
            lines.append((item, "", item.metrics))
        else:
            lines += [(item, column, values) for column, values in item.per_column.items()]
    metrics = next((v for _, _, v in lines if v is not None), dict[str, float]())
    wanted = [name for name in _headline(metrics) if name != "n_lv"][:3]
    with_lv = any(item.has_lv for item in tested) and not alone
    headers = [
        *([] if alone else [t["header_model"]]),
        *([t["header_column"]] if by_column else []),
        *([names.metric("n_lv")] if with_lv else []),
        *(names.metric(name) for name in wanted),
    ]
    table: list[list[str]] = []
    for item, column, values in lines:
        row = [*([] if alone else [item.model]), *([column] if by_column else [])]
        if with_lv:
            row.append(str(int(item.n_lv)) if item.has_lv and item.n_lv is not None else "")
        if values is None:
            row += [t["failed"], *[""] * (len(wanted) - 1)]
        else:
            row += [shown(name, values.get(name)) for name in wanted]
        table.append(row)
    text_columns = (not alone) + by_column
    numeric = frozenset(range(text_columns, len(headers)))
    return [
        _Block("table", rows=rows),
        _Block("table", headers=headers, rows=table, numeric=numeric),
    ]


def _leak(source: ReportSource, options: ReportOptions) -> list[_Block]:
    """A data leak is always told (Quan): it makes the numbers wrong."""
    if source.results is None or source.results.leakage_safe:
        return []
    return [_Block("warning", TEXT[options.language]["leakage_warning"])]


def _warnings(source: ReportSource, options: ReportOptions) -> list[_Block]:
    if not source.warnings or not options.include_warnings:
        return []
    names = _Names(options)
    texts = list(dict.fromkeys(names.warning(item) for item in source.warnings))
    title = TEXT[options.language]["section_warnings"]
    return [_Block("heading", title), *(_Block("text", text) for text in texts)]


def _node_summary_blocks(part: _Part, options: ReportOptions) -> list[_Block]:
    """Key-value summary table for a finished non-``Results`` node."""
    t = TEXT[options.language]
    names = _Names(options)
    source = part.source
    summary = source.node_summary
    if summary is None:
        return []
    rows: list[tuple[str, str]] = [(t["header_step"], names.block(summary.block_id))]
    datasets = ", ".join(dataset.name for dataset in source.datasets)
    total = sum(dataset.n_samples for dataset in source.datasets)
    if summary.n_samples is not None:
        if datasets:
            key = "samples_all" if summary.n_samples == total else "samples_part"
            rows.append(
                (
                    t["label_samples"],
                    t[key].format(n=summary.n_samples, total=total, datasets=datasets),
                )
            )
        else:
            rows.append((t["label_samples"], str(summary.n_samples)))
    if summary.split_counts:
        counts = dict(summary.split_counts)
        if set(counts) == {"train", "test"}:
            text = t["split_counts"].format(**counts)
        else:  # the named outputs of a dataset
            text = ", ".join(f"{name}: {count}" for name, count in counts.items())
        rows.append((t["label_parts"], text))
    if summary.n_variables is not None:
        rows.append((t["label_variables"], str(summary.n_variables)))
    if summary.axis_min is not None and summary.axis_max is not None:
        unit = "" if summary.axis_unit in (None, "index") else axis_unit_label(summary.axis_unit)
        if summary.axis_unit == "2theta":
            unit = "° 2θ"  # "10 – 80 2θ (°)" would read as one number too many
        rows.append(
            (
                t["label_axis"],
                f"{_number(summary.axis_min, options)} – {_number(summary.axis_max, options)} {unit}".rstrip(),
            )
        )
    if summary.signal_unit:
        rows.append((t["label_signal"], summary.signal_unit))
    if summary.n_components is not None and _has_lv(summary.block_id, names):
        rows.append((t["label_components"], str(summary.n_components)))
    if summary.explained_variance_ratio:
        cumulative = sum(summary.explained_variance_ratio) * 100.0
        rows.append((t["label_cumulative_variance"], f"{_brief(cumulative, options)} %"))
    if summary.y_columns:
        rows.append((t["label_predicted"], ", ".join(summary.y_columns)))
    elif summary.classes:
        shown = ", ".join(summary.classes[:8]) + (" …" if len(summary.classes) > 8 else "")
        rows.append((t["label_predicted"], t["classes"].format(names=shown)))
    if summary.n_folds is not None:
        rows.append((t["label_folds"], str(summary.n_folds)))
        if summary.n_repeats is not None and summary.n_repeats > 1:
            rows.append((t["col_repeat"], str(summary.n_repeats)))
    blocks = [_Block("table", rows=rows)]
    if summary.figure_missing:
        blocks.append(_Block("text", t["figure_missing"]))
    return blocks


def _node_plot(part: _Part, options: ReportOptions) -> list[_Block]:
    """Optional preview plot for a non-``Results`` node (spectra, PC scores, coefficients)."""
    summary = part.source.node_summary
    if summary is None or not summary.plot_panels:
        return []
    t = TEXT[options.language]
    panels = [dict(panel) for panel in summary.plot_panels[:MAX_PLOTS]]
    if summary.plot_kind == "coefficients":
        label = t["axis_coefficient"]
        panels[0]["y_label"] = label if can_draw(label) else TEXT["en"]["axis_coefficient"]
    n_points = sum(
        len(series.get("x", ()))
        for panel in panels
        for series in cast("Sequence[Mapping[str, Any]]", panel.get("series", ()))
    )
    if n_points == 0:
        return []
    several = len(panels) > 1
    spec = FigureSpec.model_validate(
        {
            "template": "double" if several else "single",
            "panel_labels": several,
            "font_pt": 8.0,
            "panels": panels,
        }
    )
    fmt: Literal["svg", "png"] = "svg" if n_points <= SVG_MAX_POINTS else "png"
    data, _ = render_figure(spec, fmt)
    caption_key = f"plot_caption_{summary.plot_kind or 'spectra'}"
    caption = t.get(caption_key, t["plot_caption_spectra"]).format(step=part.name)
    return [_Block("picture", caption, data=data, extension=fmt)]


def _node_metrics(part: _Part, options: ReportOptions) -> _Section | None:
    """Component variance table for projection nodes such as ``explore.pca``."""
    summary = part.source.node_summary
    if summary is None or not summary.explained_variance_ratio:
        return None
    t = TEXT[options.language]
    running = 0.0
    rows: list[list[str]] = []
    for index, ratio in enumerate(summary.explained_variance_ratio, start=1):
        pct = ratio * 100.0
        running += pct
        rows.append(
            [
                f"PC {index}",
                f"{_number(pct, options)} %",
                f"{_number(running, options)} %",
            ]
        )
    table = _Block(
        "table",
        headers=(
            t["header_component"],
            t["label_variance_explained"],
            t["label_cumulative_variance"],
        ),
        rows=rows,
        numeric=frozenset({1, 2}),
    )
    return _Section("metrics", t["section_metrics"], [table])


def _node_table(columns: Mapping[str, Any], options: ReportOptions) -> list[_Block]:
    """Table preview for a finished non-``Results`` node (scores, predictions, etc.)."""
    if not columns:
        return []
    names = _Names(options)
    t = names.t
    first = [name for name in ("sample_id", "row_index") if name in columns][:1]
    skipped = {*first, "row_index", "sample_id"}
    others = [name for name in columns if name not in skipped]
    total = min(len(col) for col in columns.values())
    if total == 0:
        return []
    shown = min(MAX_PREDICTION_ROWS, total)
    blocks: list[_Block] = [_Block("heading", t["section_output_table"])]
    if shown < total:
        blocks.append(_Block("text", t["showing_rows"].format(shown=shown, total=total)))
    if len(others) > MAX_PREDICTION_COLUMNS:
        text = t["showing_columns"]
        blocks.append(_Block("text", text.format(shown=MAX_PREDICTION_COLUMNS, total=len(others))))
    for group in _chunks(others[:MAX_PREDICTION_COLUMNS], TABLE_COLUMNS) or [[]]:
        cols = [*first, *group]
        numeric = frozenset(
            index
            for index, col in enumerate(cols)
            if np.issubdtype(np.asarray(columns[col]).dtype, np.number)
        )
        rows = [[_cell(columns[col][row_idx], options) for col in cols] for row_idx in range(shown)]
        headers = [t["col_sample"] if c == "sample_id" else names.column(c) for c in cols]
        blocks.append(_Block("table", headers=headers, rows=rows, numeric=numeric))
    return blocks


def _results(part: _Part, options: ReportOptions) -> _Section:
    source = part.source
    if source.results is None:
        blocks = _node_summary_blocks(part, options)
        if options.include_plots:
            blocks += _node_plot(part, options)
        blocks += _warnings(source, options)
        return _Section("results", TEXT[options.language]["section_results"], blocks)
    blocks = [*_leak(source, options), *_summary(part, options)]
    if options.include_plots:
        tested = _tested(part, _Names(options))[0]
        blocks += _plot(source.results, options, tested[0].model if len(tested) > 1 else "")
    blocks += _warnings(source, options)
    return _Section("results", TEXT[options.language]["section_results"], blocks)


def _data(parts: Sequence[_Part], options: ReportOptions) -> _Section:
    t = TEXT[options.language]
    datasets = {item.result_key: item for part in parts for item in part.source.datasets}
    table = _Block(
        "table",
        headers=(t["header_dataset"], t["header_samples"]),
        rows=[(item.name, str(item.n_samples)) for item in datasets.values()],
        numeric=frozenset({1}),
    )
    return _Section("data", t["section_data"], [table])


def _unique_steps(parts: Sequence[_Part]) -> list[ReportStep]:
    return list({step.node_id: step for part in parts for step in part.source.steps}.values())


def _steps(parts: Sequence[_Part], options: ReportOptions) -> _Section:
    """The blocks of one pipeline, each with the settings that are not the default ones."""
    t = TEXT[options.language]
    names = _Names(options)
    blocks: list[_Block] = []
    if options.include_canvas_image:
        picture = parts[0].source.canvas_png
        if picture is None:
            blocks.append(_Block("text", t["canvas_missing"]))
        elif picture.startswith(PNG_SIGNATURE):
            blocks.append(_Block("picture", t["canvas_alt"], data=picture))
        else:
            raise ValueError("The picture of the canvas is not a PNG image")
    if options.form == "full":
        rows: list[tuple[str, ...]] = []
        for number, step in enumerate(_unique_steps(parts), start=1):
            name = f"{number}. {names.step(step)}"
            if not options.include_settings:
                rows.append((name,))
                continue
            settings = names.settings(step.block_id, step.params, changed=True, tried=step.tried)
            for index, pair in enumerate(settings or [(t["default_settings"], "")]):
                rows.append((name if index == 0 else "", *pair))
        headers = [t["header_step"], t["header_setting"], t["header_value"]]
        blocks.append(_Block("table", headers=headers[: len(rows[0]) if rows else 3], rows=rows))
    return _Section("steps", t["section_steps"], blocks)


def _metric_tables(
    columns: Sequence[tuple[str, Mapping[str, float]]], options: ReportOptions
) -> list[_Block]:
    """Metrics down, models or Y columns across."""
    t = TEXT[options.language]
    names = _Names(options)
    out: list[_Block] = []
    for group in _chunks(columns, 4):
        metrics = list(dict.fromkeys(name for _, values in group for name in values))
        out.append(
            _Block(
                "table",
                headers=[t["header_metric"], *(title or t["header_value"] for title, _ in group)],
                rows=[
                    [names.metric(m), *(_metric(m, values, options) for _, values in group)]
                    for m in metrics
                ],
                numeric=frozenset(range(1, len(group) + 1)),
            )
        )
    return out


def _metric(name: str, values: Mapping[str, float], options: ReportOptions) -> str:
    if name not in values:
        return ""
    value = values[name]
    if name.startswith("n_") and math.isfinite(value):  # a count
        return str(round(value))
    return _number(value, options)


def _metrics(part: _Part, options: ReportOptions) -> _Section | None:
    if part.source.results is None:
        return _node_metrics(part, options)
    names = _Names(options)
    results = part.source.results
    tests = _tested(part, names)
    blocks: list[_Block] = []
    for index, tested in enumerate(tests):
        if len(tests) > 1:
            test = parse_tests(results.details["tests"])[index]
            blocks.append(_Block("heading", names.test(test)))
        alone = len(tested) == 1
        shown = [("" if alone else item.model, item.shown()) for item in tested if item.shown()]
        blocks += _metric_tables(shown, options)
        for item in tested:
            if item.per_column:
                if not alone:
                    blocks.append(_Block("heading", item.model))
                blocks += _metric_tables(list(item.per_column.items()), options)
    if not any(block.kind == "table" for block in blocks):
        return None
    return _Section("metrics", names.t["section_metrics"], blocks)


def _outer_folds(source: ReportSource, options: ReportOptions) -> list[_Block]:
    """What the inner search of a nested cross-validation chose in each outer fold."""
    if source.results is None:
        return []
    outer = source.results.details.get("outer")
    if not outer or not isinstance(outer, list):
        return []
    names = _Names(options)
    t = names.t
    entries = cast("list[Mapping[str, Any]]", outer)
    repeated = any(entry.get("repeat", 0) for entry in entries)
    rows = [
        [
            str(entry["fold"] + 1),
            *([str(entry["repeat"] + 1)] if repeated else []),
            names.chain(str(entry.get("chain", ""))),
            str(entry.get("n_lv", "")),
            _number(entry.get("inner_rmsecv"), options),
        ]
        for entry in entries
    ]
    headers = [
        t["col_fold"],
        *([t["col_repeat"]] if repeated else []),
        t["header_chain"],
        t["col_n_lv"],
        t["header_inner_error"],
    ]
    width = len(headers)
    numeric = frozenset({width - 2, width - 1})
    return [
        _Block("heading", t["section_outer_folds"]),
        _Block("table", headers=headers, rows=rows, numeric=numeric),
    ]


def _predictions(part: _Part, options: ReportOptions) -> list[_Block]:
    if part.source.results is None:
        return []
    predictions = part.source.results.predictions
    if not predictions:
        return []
    names = _Names(options)
    t = names.t
    first = ["sample_id" if "sample_id" in predictions else "row_index", "fold"]
    if "repeat" in predictions and np.unique(predictions["repeat"]).size > 1:
        first.append("repeat")
    first = [name for name in first if name in predictions]
    skipped = {*first, "row_index", "sample_id", "repeat"}
    if "outer" in part.source.results.details:
        skipped.add("n_lv")  # the table of the outer folds has it
    others = [name for name in predictions if name not in skipped]
    total = min(len(column) for column in predictions.values())
    shown = min(MAX_PREDICTION_ROWS, total)

    def cell(name: str, index: int) -> str:
        value = predictions[name][index]
        if name in ("fold", "repeat"):
            return str(int(value) + 1)  # as the app counts them
        return _cell(value, options)

    title = t["section_predictions"]
    tested = _tested(part, names)[0]
    if len(tested) > 1:
        title = f"{title}: {tested[0].model}"
    blocks = [_Block("heading", title)]
    if shown < total:
        blocks.append(_Block("text", t["showing_rows"].format(shown=shown, total=total)))
    if len(others) > MAX_PREDICTION_COLUMNS:
        text = t["showing_columns"]
        blocks.append(_Block("text", text.format(shown=MAX_PREDICTION_COLUMNS, total=len(others))))
    for group in _chunks(others[:MAX_PREDICTION_COLUMNS], TABLE_COLUMNS) or [[]]:
        columns = [*first, *group]
        numeric = frozenset(
            index
            for index, column in enumerate(columns)
            if column not in ("fold", "repeat")
            and np.issubdtype(np.asarray(predictions[column]).dtype, np.number)
        )
        rows = [[cell(column, index) for column in columns] for index in range(shown)]
        headers = [t["col_sample"] if c == "sample_id" else names.column(c) for c in columns]
        blocks.append(_Block("table", headers=headers, rows=rows, numeric=numeric))
    return blocks


def _repeat(parts: Sequence[_Part], options: ReportOptions) -> _Section:
    """The exact record of one run: nothing here is rounded or left out."""
    t = TEXT[options.language]
    names = _Names(options)
    source, run = parts[0].source, parts[0].source.run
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
    rows += [
        (t["label_project"], source.project_name),
        (t["label_pipeline"], source.pipeline_name),
        (t["label_pipeline_id"], source.pipeline_id),
        (t["label_revision"], str(source.revision)),
        *(
            (t["label_result"], f"{part.name} ({part.source.node_id})")
            for part in parts
            if part.with_results
        ),
        (t["label_run_id"], run.run_id),
    ]
    if options.include_seed:
        rows.append((t["label_seed"], str(run.seed)))
    rows += [
        (t["label_started"], run.started_at or ""),
        (t["label_finished"], run.finished_at or ""),
        (t["label_cores"], str(run.cores_used)),
        (t["label_generated"], source.generated_at),
    ]
    datasets = {item.result_key: item for part in parts for item in part.source.datasets}
    blocks = [
        _Block("table", rows=rows),
        _Block(
            "table",
            headers=(t["header_dataset"], t["header_data_hash"]),
            rows=[(item.name, item.result_key) for item in datasets.values()],
        ),
    ]
    steps = _unique_steps(parts)
    if options.include_settings and options.form == "full" and steps:
        headers = [t["header_step"], t["header_version"], t["all_settings"]]
        lines = [
            [
                names.step(step),
                f"{step.block_id} {step.version}",
                "; ".join(
                    f"{name}: {value}"
                    for name, value in names.settings(
                        step.block_id, step.params, changed=False, tried=step.tried
                    )
                ),
            ]
            for step in steps
        ]
        if not options.include_versions:
            for line in (headers, *lines):
                del line[1]
        blocks.append(_Block("table", headers=headers, rows=lines))
    return _Section("repeat", t["section_repeat"], blocks)


_NOTE = re.compile(r",\n\s*note\s*=\s*\{.*\}(?=,?\n)")  # our own remarks in references.bib


def _bibliography(keys: Sequence[str], options: ReportOptions) -> _Section:
    t = TEXT[options.language]
    refs = references.get(keys)
    bibtex = options.bib_format == "bibtex"
    blocks = [
        _Block("list", items=[references.format_reference(ref) for ref in refs]),
        _Block("heading", t["section_bibtex"] if bibtex else t["section_ris"]),
        _Block(
            "code", _NOTE.sub("", references.to_bibtex(refs)) if bibtex else references.to_ris(refs)
        ),
    ]
    return _Section("bibliography", t["section_bibliography"], blocks)


def _titled(sections: Sequence[_Section], names: Sequence[str]) -> list[_Section]:
    """Sections of the same kind told apart by a name, when there are several."""
    if len(sections) < 2:
        return list(sections)
    return [
        replace(section, id=f"{section.id}-{number}", title=f"{section.title}: {name}")
        for number, (section, name) in enumerate(zip(sections, names, strict=True), start=1)
    ]


def _by[K](parts: Sequence[_Part], key: Callable[[ReportSource], K]) -> list[list[_Part]]:
    groups: dict[K, list[_Part]] = {}
    for part in parts:
        groups.setdefault(key(part.source), []).append(part)
    return list(groups.values())


def _sections(
    source: ReportSource | Sequence[ReportSource], keys: Sequence[str], options: ReportOptions
) -> _Report:
    """Everything the chosen range, form and contents put in the report, the result first."""
    sources = [source] if isinstance(source, ReportSource) else list(source)
    parts = _in_scope(sources, options)
    t = TEXT[options.language]
    pipelines = _by(parts, lambda item: item.pipeline_id)
    names = [
        part.name if len(pipelines) == 1 else f"{part.source.pipeline_name}, {part.name}"
        for part in parts
    ]
    parts = [replace(p, name=n) for p, n in zip(parts, _numbered_names(names), strict=True)]
    results = [part for part in parts if part.with_results]
    full = options.form == "full"
    sections: list[_Section] = []

    def add(kind: Callable[[_Part], _Section | None], chosen: Sequence[_Part]) -> None:
        found = [(section, part.name) for part in chosen if (section := kind(part)) is not None]
        sections.extend(_titled([s for s, _ in found], [name for _, name in found]))

    def diagnostics(part: _Part) -> _Section | None:
        if part.source.results is None:
            summary = part.source.node_summary
            blocks = (
                _node_table(summary.table_columns, options)
                if summary is not None and summary.table_columns
                else []
            )
        else:
            blocks = [*_outer_folds(part.source, options), *_predictions(part, options)]
        return _Section("diagnostics", t["section_diagnostics"], blocks) if blocks else None

    def methods(part: _Part) -> _Section:
        text = _methods_paragraph(part.source, options, with_results=part.with_results)
        blocks = [_Block("text", text)]
        if options.form == "methods_text" and part.with_results:
            blocks = [*_leak(part.source, options), *blocks, *_warnings(part.source, options)]
        return _Section("methods", t["section_methods"], blocks)

    if options.form != "methods_text":
        add(lambda part: _results(part, options), results)
        sections.append(_data(parts, options))
        if full or options.include_canvas_image:
            groups = _by(parts, lambda item: item.pipeline_id)
            titles = [group[0].source.pipeline_name for group in groups]
            sections += _titled([_steps(group, options) for group in groups], titles)
    if full:
        add(lambda part: _metrics(part, options), results)
        if options.include_tables:
            add(diagnostics, results)
    if options.form == "methods_text" or (full and options.include_methods_paragraph):
        add(methods, parts)
    if options.include_bibliography and options.form != "summary":
        if options.selects_blocks or len(parts) < len(sources):
            registry = default_registry()
            cited = {
                key
                for part in parts
                for step in part.source.steps
                for key in _step_references(step, registry)
            }
            keys = [key for key in keys if key in cited]
        if keys:
            sections.append(_bibliography(keys, options))
    if options.form != "methods_text":
        groups = _by(parts, lambda item: (item.pipeline_id, item.run.run_id))
        titles = [group[0].source.pipeline_name for group in groups]
        sections += _titled([_repeat(group, options) for group in groups], titles)
    first = parts[0].source
    byline = t["title"].format(date=_date(first.generated_at, options.language))
    return _Report(first.project_name, byline, sections)


def _text_options(options: ReportOptions) -> ReportOptions:
    """The options of a plain-text report: tables and numbers, prose only as ``methods_text``."""
    return options.model_copy(
        update={
            "include_canvas_image": False,
            "include_plots": False,
            "include_methods_paragraph": False,
        }
    )


def _is_long(cell: str) -> bool:
    """A word, such as a hash, that must be cut for the table to fit the page."""
    return max(map(len, cell.split()), default=0) > 20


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
    return _html(_sections(source, keys, options), options)


def _html(report: _Report, options: ReportOptions) -> str:
    from jinja2 import Environment, StrictUndefined  # noqa: PLC0415

    environment = Environment(
        autoescape=True, undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True
    )
    return environment.from_string(TEMPLATE).render(
        lang=options.language,
        title=report.title,
        byline=report.byline,
        sections=report.sections,
        data_uri=_data_uri,
        is_long=_is_long,
    )


def render_preview(
    source: ReportSource | Sequence[ReportSource],
    keys: Sequence[str],
    options: ReportOptions,
    fmt: ReportFormat = "html",
) -> str:
    """HTML showing what a report of file type ``fmt`` will hold; writes nothing to disk."""
    return render_report(source, keys, _text_options(options) if fmt == "txt" else options)


def render_empty_preview(project_name: str, generated_at: str, options: ReportOptions) -> str:
    """The preview of a range without results: the title and what to do to get some."""
    t = TEXT[options.language]
    section = _Section("results", t["section_results"], [_Block("text", t["no_results"])])
    byline = t["title"].format(date=_date(generated_at, options.language))
    return _html(_Report(project_name, byline, [section]), options)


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
    report = _sections(source, keys, options)
    out = [f"# {_md(report.title)}", _md(report.byline)]
    for section in report.sections:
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
    report = _sections(source, keys, _text_options(options))
    out = [_underlined(report.title, "="), report.byline]
    for section in report.sections:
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
