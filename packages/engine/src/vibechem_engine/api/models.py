# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/models.py
"""pydantic models of the API responses, the problem body and the events (DATA_MODEL.md §1–§3).

They describe the API for the OpenAPI export (and the generated renderer types, T4.03b);
they do not check anything at run time. A route declares its model with
``**documented(Model)``: FastAPI puts the model in the export but serialises what the
route returns as before (``response_model=Any``), so a field a model lacks is never
dropped. The API tests validate every real response and event against these models
with unknown fields forbidden (``tests/api/conftest.py``), so a model that drifts from
its route fails a test.

Fields marked *proposed* in DATA_MODEL are modelled as the routes send them today.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from vibechem_engine.api.arrow import ARROW_STREAM
from vibechem_engine.api.schemas import BlockSummary

__all__ = [
    "PROBLEM_JSON",
    "BlockList",
    "CacheCleared",
    "CacheInfo",
    "CancelledRun",
    "DamagedDataset",
    "DatasetInfo",
    "DatasetList",
    "EngineEvent",
    "Health",
    "ImportJobStatus",
    "ImportPreview",
    "LivePreviewResponse",
    "NodeLimitsOut",
    "NodeOutputs",
    "PipelineList",
    "PortTypes",
    "PredictionResult",
    "Problem",
    "ProjectManifest",
    "ReportPreview",
    "ResultSummary",
    "RunList",
    "RunSnapshot",
    "SkippedTemplate",
    "SplitPreview",
    "StartedRun",
    "StatsGroupBox",
    "StatsPreview",
    "SystemInfo",
    "TablePreview",
    "TemplateEntry",
    "TemplateList",
    "UnpackedProject",
    "Validation",
    "arrow",
    "documented",
]

PROBLEM_JSON = "application/problem+json"

type Params = dict[str, JsonValue]
NodeState = Literal["idle", "queued", "running", "done", "stale", "error"]
RunStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
ColumnType = Literal["numerical", "ordinal", "categorical", "text", "datetime"]


def documented(model: type[BaseModel], status: int = 200) -> dict[str, Any]:
    """Route decorator arguments that export ``model`` as the ``status`` response schema
    without validating or filtering the response at run time."""
    return {"response_model": Any, "responses": {status: {"model": model}}}


def arrow() -> dict[str, Any]:
    """Route decorator arguments that export the ``200`` response as an Arrow IPC stream
    (the route returns its own ``Response``)."""
    return {"responses": {200: {"content": {ARROW_STREAM: {}}}}}


class _Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


# §2.2 system


class Health(_Out):
    status: Literal["starting", "ready", "shutting_down"]
    engine_version: str
    api_version: Literal["v1"]
    uptime_s: int


class NativeKernels(_Out):
    available: bool
    version: str | None
    fallback_active: list[str]


class SystemInfo(_Out):
    engine_version: str
    python_version: str
    os: str
    arch: str
    cpu_cores_logical: int
    cpu_cores_physical: int
    memory_total_bytes: int
    memory_available_bytes: int
    native_kernels: NativeKernels
    block_count: int


# §2.3 blocks and port types


class BlockList(_Out):
    blocks: list[BlockSummary]


class PortTypeInfo(_Out):
    name: str
    description_key: str
    shape_icon: str


class Compatibility(_Out):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    from_: Annotated[str, Field(alias="from")]
    to: str
    rule: str


class PortTypes(_Out):
    port_types: list[PortTypeInfo]
    compatibility: list[Compatibility]


# §2.4 projects


class ProjectManifest(_Out):
    project_id: str
    name: str
    path: str
    format_version: int
    created_at: str
    updated_at: str
    datasets: list[str]
    pipelines: list[str]


class UnpackedProject(_Out):
    path: str


# §2.5 imports and datasets


class SuggestedSpectralColumns(_Out):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    from_: Annotated[str, Field(alias="from")]
    to: str
    count: int
    axis_unit: str


class SuggestedRoles(_Out):
    sample_id: str | None
    group_id: str | None
    y: list[str]
    class_label: str | None
    metadata: list[str]
    spectral_columns: SuggestedSpectralColumns | None


class CodedWarning(_Out):
    code: str
    params: Params


class ColumnStat(_Out):
    """One column of the import. ``pct_missing`` is 0 to 100; ``duplicate_count`` counts the
    values that occur more than once; ``min`` and ``max`` are for numbers only."""

    name: str
    inferred_type: Literal["number", "category", "text", "boolean", "date"]
    n_missing: int
    pct_missing: float
    n_unique: int
    min: float | None
    max: float | None
    duplicate_count: int
    problems: list[str]


class ImportPreview(_Out):
    import_id: str
    detected_format: str
    n_rows: int
    n_columns: int
    columns: list[str]
    preview_rows: list[list[str]]
    suggested_roles: SuggestedRoles
    warnings: list[CodedWarning]
    needs_interpolation: bool
    sheets: list[str]
    sheet: str | None
    encoding: str | None
    delimiter: str | None
    decimal: Literal[".", ","] | None
    orientation: Literal["rows", "columns"]
    orientation_reason: str | None
    title_rows: list[str]
    column_stats: list[ColumnStat]


class ImportJobStatus(_Out):
    import_id: str
    status: Literal["reading", "done", "failed", "cancelled"]
    done: int
    total: int
    elapsed_s: float
    preview: ImportPreview | None = None
    error: dict[str, Any] | None = None  # the problem body, as in ``ExportStatus``


class DatasetAxis(_Out):
    unit: str
    min: float
    max: float
    step: float


class DatasetOutput(_Out):
    port_id: str
    name: str
    n_variables: int
    axis: DatasetAxis


class SourceFile(_Out):
    path: str
    sha256: str


class DatasetInfo(_Out):
    dataset_id: str
    name: str
    n_samples: int
    n_variables: int
    axis: DatasetAxis
    signal_unit: str
    y_columns: list[str]
    class_columns: list[str]
    metadata_columns: list[str]
    factor_columns: list[str]
    info_columns: list[str]
    column_types: dict[str, ColumnType] = Field(default_factory=dict[str, ColumnType])
    outputs: list[DatasetOutput]
    has_groups: bool
    n_groups: int
    source_files: list[SourceFile]
    result_key: str
    created_at: str


class MergeReport(_Out):
    matched: int
    unmatched_dataset: list[str]
    unmatched_table: list[str]
    leading_zero_matches: int = 0
    columns: list[str]


class MergedDataset(DatasetInfo):
    merge: MergeReport


class DamagedDataset(_Out):
    dataset_id: str
    name: str


class DatasetList(_Out):
    datasets: list[DatasetInfo]
    damaged: list[DamagedDataset]


# §2.6 pipelines (the pipeline document itself is formats.PipelineFile)


class PipelineEntry(_Out):
    pipeline_id: str
    name: str
    revision: int
    updated_at: str


class PipelineList(_Out):
    pipelines: list[PipelineEntry]


class Issue(_Out):
    severity: Literal["error", "warning"]
    code: str
    node_id: str | None
    port_id: str | None
    message_key: str
    params: Params


class TemplateEntry(_Out):
    template_id: str
    kind: Literal["builtin", "user"]
    title_key: str | None
    name: str | None
    description_key: str | None
    task: Literal["regression", "classification", "exploration"] | None
    n_nodes: int


class SkippedTemplate(_Out):
    file: str
    reason: str


class TemplateList(_Out):
    templates: list[TemplateEntry]
    warnings: list[SkippedTemplate]


class NodeLimitsOut(_Out):
    """What a node would compute and why it waits for Run (``estimates.NodeLimits``); a limit
    is ``None`` where none applies."""

    fits: int | None
    values: float | None
    fits_limit: float | None
    values_limit: float | None
    memory_bytes: int | None
    free_memory: int
    wait_reason: Literal["fits", "values", "memory", "unknown"] | None


class Validation(_Out):
    valid: bool
    issues: list[Issue]
    leakage_safe: bool
    stale_nodes: list[str]
    est_s: dict[str, float | None]
    limits: dict[str, NodeLimitsOut] = Field(default_factory=dict[str, NodeLimitsOut])


# §4.2 result summaries (``content``), one per port type as ``results.summary`` builds them


class Producer(_Out):
    block_id: str
    block_version: str
    params: Params


class ProjectionSummary(_Out):
    n_components: int
    axis_unit: str
    explained_variance_ratio: list[float | None]
    eigenvalues: list[float | None]
    t2_limit_calibration: float | None = None
    t2_limit_new: float | None = None
    q_limit: float | None = None


class ModelSpectraSummary(_Out):
    axis_unit: str
    n_components: int
    y_columns: list[str]
    has_coefficients: bool
    has_vip: bool
    has_loadings: bool


class StateSummary(_Out):
    """``Model`` and ``Transform``."""

    producer: Producer
    projection: ProjectionSummary | None = None
    model_spectra: ModelSpectraSummary | None = None


class SummaryAxis(_Out):
    unit: str
    min: float
    max: float


class SpectraSummary(_Out):
    shape: list[int]
    axis: SummaryAxis
    signal_unit: str
    y_columns: list[str]
    has_classes: bool
    has_groups: bool
    has_spatial: bool


class FoldsSummary(_Out):
    scheme: str
    n_folds: int
    n_repeats: int
    n_samples: int
    groups_respected: bool


class ConfusionSummary(_Out):
    classes: list[str]
    matrix: list[list[int]]


class CvCurveSummary(_Out):
    lv: list[int]
    rmsecv: list[float | None]
    rmsecv_fold_se: list[float | None] | None = None
    n_lv: int | None = None
    n_lv_global_min: int | None = None
    lv_rule: str | None = None


class OuterFoldChoice(_Out):
    fold: int
    repeat: int
    candidate: int
    chain: str
    n_lv: int
    inner_rmsecv: float | None = None


class PermutationSummary(_Out):
    score_name: str
    n_permutations: int
    n_lv: int
    correlations: list[float | None]
    scores_train: list[float | None]
    scores_cv: list[float | None]
    intercept_train: float | None = None
    slope_train: float | None = None
    intercept_cv: float | None = None
    slope_cv: float | None = None
    p_value: float | None = None
    p_value_train: float | None = None


class SelectionFoldEntry(_Out):
    node_id: str
    block_id: str
    fold: int
    repeat: int
    selected: list[float]


class ResultsSummary(_Out):
    kind: str
    metrics: dict[str, float | None]
    y_unit: str | None
    leakage_safe: bool
    per_column: dict[str, dict[str, float | None]] | None = None
    confusion: ConfusionSummary | None = None
    cv_curve: CvCurveSummary | None = None
    outer: list[OuterFoldChoice] | None = None
    permutation: PermutationSummary | None = None
    selections: list[SelectionFoldEntry] | None = None
    models: list[dict[str, Any]] | None = None


class TableColumn(_Out):
    name: str
    dtype: Literal["float64", "int64", "bool", "string"]
    unit: str | None


class TableSummary(_Out):
    shape: list[int]
    columns: list[TableColumn]


class FigureAxisLabel(_Out):
    """``text`` as it is, else the translation of ``key``."""

    text: str | None
    key: str | None
    unit: str | None


class FigureSubplots(_Out):
    rows: int
    cols: int
    titles: list[str]


class FigureSummary(_Out):
    """What a plot block drew, without its points."""

    kind: str
    title: str
    n_series: int
    subplots: FigureSubplots
    axis_labels: dict[str, FigureAxisLabel]
    n_selected: int
    warnings: list[CodedWarning]


class FigureData(BaseModel):
    """Full serialised ``FigureSpec`` returned by ``GET …/results/{result_key}/figure``."""

    model_config = ConfigDict(extra="allow")
    kind: str
    title: str


type Summary = (
    StateSummary | SpectraSummary | FoldsSummary | ResultsSummary | TableSummary | FigureSummary
)


class NodeOutput(_Out):
    port_id: str
    port_type: str
    result_key: str
    summary: Summary


class NodeOutputs(_Out):
    node_id: str
    state: NodeState
    outputs: list[NodeOutput]


# §2.7 runs


class StartedRun(_Out):
    run_id: str
    status: Literal["queued"]
    planned_tasks: int
    cached_tasks: None
    first_seq: int


class RunProgress(_Out):
    done_tasks: int
    total_tasks: int
    eta_s: float | None


class NodeProgress(_Out):
    done: int
    total: int


class NodeStateData(_Out):
    """``node.state`` data; ``code``, ``message_key``, ``params`` only for a coded error."""

    node_id: str
    state: NodeState
    code: str | None = None
    message_key: str | None = None
    params: Params | None = None


class RunNode(NodeStateData):
    progress: NodeProgress | None = None


class RunSnapshot(_Out):
    run_id: str
    pipeline_id: str
    revision: int
    status: RunStatus
    started_at: str | None
    finished_at: str | None
    seed: int
    cores_used: int
    progress: RunProgress
    nodes: list[RunNode]
    last_seq: int | None


class RunList(_Out):
    runs: list[RunSnapshot]


class CancelledRun(_Out):
    status: Literal["cancelling", "succeeded", "failed", "cancelled"]


# §2.8 results, §2.11 cache


class ResultProducer(_Out):
    node_id: str
    block_id: str
    block_version: str


class ResultSummary(_Out):
    result_key: str
    port_type: str
    producer: ResultProducer
    created_at: str
    size_bytes: int
    content: Summary


class SplitPreview(_Out):
    """Rows of each part; ``train_ids`` and ``test_ids`` name the first 50 of each."""

    n_train: int
    n_test: int
    n_total: int
    groups_respected: bool
    train_ids: list[str]
    test_ids: list[str]


class StatsGroupBox(_Out):
    """Box plot of one group; ``values`` holds at most 100 of its ``n`` values."""

    label: str
    n: int
    min: float
    q1: float
    median: float
    q3: float
    max: float
    mean: float
    values: list[float]


class StatsPreview(_Out):
    """``summary`` holds the test, its target and its p-value, no translatable words."""

    summary: str
    groups: list[StatsGroupBox]
    metrics: dict[str, float | None]


class TablePreview(_Out):
    """The first 20 rows of a table, as text."""

    columns: list[str]
    rows: list[list[str]]


class LivePreviewResponse(_Out):
    """``POST …/nodes/{node_id}/preview``. ``n_shown_rows`` of ``n_total_rows`` input rows
    are drawn (spectra) or counted (split, statistics); ``sample_ids`` names the rows of
    ``before``. ``after_axis`` is set only when the block changed the axis."""

    kind: Literal["spectra_before_after", "split", "stats", "table"]
    n_total_rows: int
    n_shown_rows: int
    elapsed_ms: float
    axis: list[float] | None = None
    axis_unit: str | None = None
    after_axis: list[float] | None = None
    before: list[list[float | None]] | None = None
    after: list[list[float | None]] | None = None
    sample_ids: list[str] = Field(default_factory=list[str])
    split_counts: SplitPreview | None = None
    stats: StatsPreview | None = None
    table: TablePreview | None = None
    warnings: list[CodedWarning] = Field(default_factory=list[CodedWarning])


class CacheInfo(_Out):
    size_bytes: int
    cap_bytes: int
    entries: int


class CacheCleared(_Out):
    freed_bytes: int


# §1 error body


class Problem(_Out):
    """Every error response (``application/problem+json``)."""

    type: str
    title: str
    status: int
    code: str
    message_key: str
    params: Params
    trace_id: str | None = None
    issues: list[Issue] | None = None  # RUN_PIPELINE_INVALID: the validate issues


# §3 events: the envelope with ``type`` and its ``data``


class _Event(_Out):
    seq: int
    ts: str
    project_id: str | None
    run_id: str | None


class RunStartedData(_Out):
    pipeline_id: str
    revision: int
    planned_tasks: int
    cached_tasks: None


class RunStarted(_Event):
    type: Literal["run.started"]
    data: RunStartedData


class NodeStateEvent(_Event):
    type: Literal["node.state"]
    data: NodeStateData


class NodeProgressData(_Out):
    node_id: str
    done: int
    total: int
    eta_s: float | None


class NodeProgressEvent(_Event):
    type: Literal["node.progress"]
    data: NodeProgressData


class RunProgressEvent(_Event):
    type: Literal["run.progress"]
    data: RunProgress


class RunFinishedData(_Out):
    status: Literal["succeeded", "failed", "cancelled"]
    duration_s: float
    failed_nodes: list[str]
    cached_tasks: int | None


class RunFinished(_Event):
    type: Literal["run.finished"]
    data: RunFinishedData


class LogData(_Out):
    level: Literal["debug", "info", "warning", "error"]
    message: str
    node_id: str | None = None
    block_id: str | None = None
    trace_id: str | None = None
    code: str | None = None
    message_key: str | None = None
    params: Params | None = None


class LogEvent(_Event):
    type: Literal["log"]
    data: LogData


class NativeFallbackData(_Out):
    block_id: str
    kernel: str
    reason: Literal["worker_crashed"]


class NativeFallback(_Event):
    type: Literal["native.fallback"]
    data: NativeFallbackData


class ExportStatus(_Out):
    export_id: str
    status: Literal["queued", "running", "succeeded", "failed"]
    output_path: str
    error: dict[str, Any] | None = None
    preflight: dict[str, Any] | None = None


class ReportPreview(_Out):
    """The HTML of ``POST …/exports/preview``; nothing is written to disk."""

    html: str


class PredictionModel(_Out):
    name: str
    vibechem_version: str
    trained_at: str


class PredictionApplicability(_Out):
    n_samples: int
    n_outside_t2: int
    n_outside_q: int
    axis_check: Literal["ok"]
    y_range_warning: bool


class PredictionResult(_Out):
    prediction_id: str
    status: Literal["succeeded"]
    model: PredictionModel
    result_key: str
    applicability: PredictionApplicability
    y_units: list[str] = []  # one per ``y_pred_`` column (R150 d); empty: the package has none
    warnings: list[CodedWarning]


class ExportFinishedData(_Out):
    export_id: str
    status: Literal["succeeded", "failed"]
    output_path: str | None = None


class ExportFinished(_Event):
    type: Literal["export.finished"]
    data: ExportFinishedData


class MemoryThrottledData(_Out):
    old_workers: int
    new_workers: int


class MemoryThrottled(_Event):
    type: Literal["memory.throttled"]
    data: MemoryThrottledData


class GpuUsage(_Out):
    name: str
    util_percent: float
    mem_used_bytes: int
    mem_total_bytes: int


class SystemUsageData(_Out):
    cpu_percent: float
    cores_used: int
    cores_total: int
    ram_used_bytes: int
    ram_total_bytes: int
    gpus: list[GpuUsage]


class SystemUsageEvent(_Event):
    type: Literal["system.usage"]
    data: SystemUsageData


type EngineEvent = Annotated[
    RunStarted
    | NodeStateEvent
    | NodeProgressEvent
    | RunProgressEvent
    | RunFinished
    | LogEvent
    | NativeFallback
    | MemoryThrottled
    | ExportFinished
    | SystemUsageEvent,
    Field(discriminator="type"),
]
"""One ``/events`` message from the engine (the events it sends today)."""
