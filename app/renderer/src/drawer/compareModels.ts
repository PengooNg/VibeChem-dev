// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/compareModels.ts — the Compare models view of the Right drawer
// (plan_phase7.md §9): which models were tested on the same folds, and their numbers.
//
// A Validation block sends one finished row per model (`summary.models`, `comparison` of
// runners/validation.py): those are shown as they are. For `validate.cv`, and for results stored
// before that list existed, the row is made from the summary and the predictions.
import { useQueries } from "@tanstack/react-query";
import type { Edge } from "@xyflow/react";
import type { TFunction } from "i18next";

import {
  decodeArrowTable,
  getEngineConnection,
  request,
  requestArrow,
  type Schemas,
} from "@/api/client";
import { chainedEdges, type ChosenStep, type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { csvCell } from "@/ui/csv";

/** Below this p-value a model counts as clearly worse than the best one. */
export const CLEAR_P = 0.05;
/** More models than this and no test set: the best one may be best by luck. */
export const MANY_MODELS = 5;
export const REPEATS = 10;
/** `DEFAULT_TESTS` of validation.py. */
const DEFAULT_TESTS = '[{"id":"t1","type":"kfold","params":{"k":5}}]';
const VALIDATION = "validate.validation";
const CV = "validate.cv";

export type TaskType = "regression" | "classification";

export interface FoldError {
  fold: number;
  repeat: number;
  n: number;
  rmse?: Readonly<Record<string, number>>;
  error_rate?: number;
}

export type PredictionColumns = Readonly<Record<string, ArrayLike<unknown>>>;

export interface TestEntry {
  type: string;
  metrics: Readonly<Record<string, number | null>>;
  fold_errors?: readonly FoldError[];
  predictions?: PredictionColumns | null;
  details?: Readonly<Record<string, unknown>>;
}

export interface ModelEntry {
  node_id: string;
  status: "succeeded" | "failed" | "pending";
  n_lv?: number | null;
  tests: readonly TestEntry[];
}

export interface ModelRow {
  key: string;
  /** The block a click on the row shows. */
  nodeId: string;
  validationNodeId: string;
  name: string;
  upstreamSteps: readonly string[];
  taskType: TaskType;
  /** The Y columns, joined; `""` when not known. */
  yColumn: string;
  yUnit: string | null;
  /** Error of each fold (RMSE, or share of wrong classes): lower is better. */
  foldErrors: readonly number[];
  /** The same, pooled over the folds of each repeat. */
  repeatErrors: readonly number[];
  /** RMSECV, or CV accuracy. */
  mainError: number | null;
  /** Holm-adjusted van der Voet p-value against the best model; `null` for the best row. */
  pValue: number | null;
  rmsep: number | null;
  r2: number | null;
  nComponents: number | null;
  bias: number | null;
  slope: number | null;
  rpd: number | null;
  permP: number | null;
  runtimeS: number | null;
  hasTestSet: boolean;
  /** Measured against predicted, for the overlay plot; one Y column only. */
  points: readonly { x: number; y: number; label: string }[];
}

export interface ValidationGroup {
  id: string;
  /** The label of the Validation block whose models these are (or of the first one sharing its folds). */
  name?: string;
  rows: ModelRow[];
}

const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const yColumnsOf = (columns: PredictionColumns) =>
  Object.keys(columns)
    .filter((name) => name.startsWith("y_true_"))
    .map((name) => name.slice("y_true_".length));

/** RMSE per Y column, or the error rate, of each fold (as `_prediction_entry` of validation.py). */
export function foldErrorsOf(columns: PredictionColumns): FoldError[] {
  const { fold, repeat, class_true: truth, class_pred: predicted } = columns;
  if (fold === undefined || repeat === undefined) return [];
  const rows = new Map<string, number[]>();
  for (let i = 0; i < fold.length; i++) {
    const key = `${String(repeat[i])}/${String(fold[i])}`;
    const list = rows.get(key);
    if (list === undefined) rows.set(key, [i]);
    else list.push(i);
  }
  const names = yColumnsOf(columns);
  return [...rows.values()].map((list): FoldError => {
    const first = list[0] ?? 0;
    const error = { fold: Number(fold[first]), repeat: Number(repeat[first]), n: list.length };
    if (truth !== undefined && predicted !== undefined) {
      const wrong = list.filter((i) => truth[i] !== predicted[i]).length;
      return { ...error, error_rate: wrong / list.length };
    }
    const rmse = names.map((y) => {
      const sum = list.reduce((total, i) => {
        const residual = Number(columns[`y_pred_${y}`]?.[i]) - Number(columns[`y_true_${y}`]?.[i]);
        return total + residual ** 2;
      }, 0);
      return [y, Math.sqrt(sum / list.length)] as const;
    });
    return { ...error, rmse: Object.fromEntries(rmse) };
  });
}

/** One error per fold: the error rate, or the RMSE over all Y columns. */
function foldError(error: FoldError): number {
  if (error.error_rate !== undefined) return error.error_rate;
  const values = Object.values(error.rmse ?? {});
  return Math.sqrt(values.reduce((sum, v) => sum + v ** 2, 0) / values.length);
}

function repeatErrorsOf(errors: readonly FoldError[]): number[] {
  const repeats = new Map<number, { sum: number; n: number }>();
  for (const error of errors) {
    const rate = error.error_rate !== undefined;
    const total = repeats.get(error.repeat) ?? { sum: 0, n: 0 };
    total.sum += error.n * (rate ? foldError(error) : foldError(error) ** 2);
    total.n += error.n;
    repeats.set(error.repeat, total);
  }
  const rate = errors[0]?.error_rate !== undefined;
  return [...repeats.values()].map(({ sum, n }) => (rate ? sum / n : Math.sqrt(sum / n)));
}

const pointsOf = (
  measured: ArrayLike<unknown>,
  predicted: ArrayLike<unknown>,
  ids: ArrayLike<unknown> | undefined,
) =>
  Array.from({ length: measured.length }, (_, i) => ({
    x: Number(measured[i]),
    y: Number(predicted[i]),
    label: String(ids?.[i] ?? i + 1),
  }));

export interface RowInfo {
  key: string;
  nodeId: string;
  validationNodeId: string;
  name: string;
  upstreamSteps: readonly string[];
  yUnit?: string | null;
  /** A test-set block is wired to the model, run or not. */
  hasTestSet?: boolean;
}

/** One table row of a model; the first test that is no test set and no permutation is its CV. */
export function modelRow(entry: ModelEntry, info: RowInfo): ModelRow {
  const cv = entry.tests.find((t) => t.type !== "test_set" && t.type !== "permutation");
  const testSet = entry.tests.find((t) => t.type === "test_set");
  const permutation = entry.tests.find((t) => t.type === "permutation");
  const columns = cv?.predictions ?? {};
  const names = yColumnsOf(columns);
  const metrics = cv?.metrics ?? {};
  const classes =
    columns["class_true"] !== undefined ||
    "accuracy_cv" in metrics ||
    (testSet !== undefined && "accuracy_p" in testSet.metrics);
  const errors = cv?.fold_errors ?? foldErrorsOf(columns);
  const y = names.length === 1 && !classes ? names[0] : undefined;
  const measured = y === undefined ? undefined : columns[`y_true_${y}`];
  const predicted = y === undefined ? undefined : columns[`y_pred_${y}`];
  return {
    key: info.key,
    nodeId: info.nodeId,
    validationNodeId: info.validationNodeId,
    name: info.name,
    upstreamSteps: info.upstreamSteps,
    taskType: classes ? "classification" : "regression",
    yColumn: names.join(", "),
    yUnit: info.yUnit ?? null,
    foldErrors: errors.map(foldError),
    repeatErrors: repeatErrorsOf(errors),
    mainError: number(classes ? metrics["accuracy_cv"] : metrics["rmsecv"]),
    pValue: null,
    rmsep: number(testSet?.metrics["rmsep"]),
    r2: number(metrics["r2cv"]),
    nComponents: number(entry.n_lv ?? metrics["n_lv"]),
    bias: number(metrics["bias_cv"]),
    slope: number(metrics["slope_cv"]),
    rpd: number(metrics["rpd_cv"]),
    permP: number(permutation?.details?.["p_value"]),
    runtimeS: null, // the engine reports no time per model
    hasTestSet: info.hasTestSet === true || testSet !== undefined,
    points:
      measured === undefined || predicted === undefined
        ? []
        : pointsOf(measured, predicted, columns["sample_id"]),
  };
}

/** One row of `summary.models`, as `comparison` of runners/validation.py makes it. */
export interface ComparisonEntry {
  node_id: string;
  status: "succeeded" | "failed";
  task_type: TaskType | null;
  y_columns: readonly string[];
  /** The steps before the model, with the values that won. */
  upstream_steps: readonly ChosenStep[];
  /** How many combinations these steps were chosen from. */
  n_combinations: number;
  fold_errors: readonly FoldError[];
  rmsecv: number | null;
  accuracy: number | null;
  p_value: number | null;
  is_best: boolean;
  rmsep: number | null;
  r2: number | null;
  n_components: number | null;
  bias: number | null;
  slope: number | null;
  rpd: number | null;
  perm_p: number | null;
  runtime_s: number | null;
}

/** The models a Validation block compared; `null` for any other result. */
export function comparisonOf(summary: object | undefined): readonly ComparisonEntry[] | null {
  const models = (summary as Partial<ResultsSummary> | undefined)?.models;
  return models == null ? null : (models as unknown as ComparisonEntry[]);
}

/** The engine's row of one model; its `predictions` only draw the overlay plot. */
export function comparedRow(
  entry: ComparisonEntry,
  info: RowInfo,
  predictions?: PredictionColumns,
): ModelRow {
  const classes = entry.task_type === "classification";
  const [y, ...others] = entry.y_columns;
  const measured = others.length > 0 ? undefined : predictions?.[`y_true_${y ?? ""}`];
  const predicted = predictions?.[`y_pred_${y ?? ""}`];
  return {
    key: info.key,
    nodeId: info.nodeId,
    validationNodeId: info.validationNodeId,
    name: info.name,
    upstreamSteps: info.upstreamSteps,
    taskType: classes ? "classification" : "regression",
    yColumn: entry.y_columns.join(", "),
    yUnit: info.yUnit ?? null,
    foldErrors: entry.fold_errors.map(foldError),
    repeatErrors: repeatErrorsOf(entry.fold_errors),
    mainError: number(classes ? entry.accuracy : entry.rmsecv),
    pValue: number(entry.p_value),
    rmsep: number(entry.rmsep),
    r2: number(entry.r2),
    nComponents: number(entry.n_components),
    bias: number(entry.bias),
    slope: number(entry.slope),
    rpd: number(entry.rpd),
    permP: number(entry.perm_p),
    runtimeS: number(entry.runtime_s),
    hasTestSet: info.hasTestSet === true || entry.rmsep !== null,
    points:
      measured === undefined || predicted === undefined
        ? []
        : pointsOf(measured, predicted, predictions?.["sample_id"]),
  };
}

// ---- The graph ------------------------------------------------------------------------

export interface ModelSource {
  /** Models of one group were tested on the same folds. */
  groupId: string;
  validationNodeId: string;
  modelNodeId: string;
  /** The model's output port. */
  modelHandle: string;
  testSetNodeId?: string | undefined;
  permutationNodeId?: string | undefined;
}

export interface CompareSource {
  nodeId: string;
  yColumn: string;
  /** Source node of each input, in the order the engine numbers them (`model_1` …). */
  inputs: string[];
}

/** The edge that leaves the model itself, past blocks that only hand their model on. */
function modelEdge(
  byId: ReadonlyMap<string, PipelineNode>,
  edges: readonly Edge[],
  edge: Edge,
): Edge {
  let current = edge;
  const seen = new Set<string>();
  while (!seen.has(current.source)) {
    seen.add(current.source);
    const block = byId.get(current.source)?.data.blockId;
    if (block !== CV && block !== VALIDATION) break;
    const next = edges.find((e) => e.target === current.source && e.targetHandle === "model");
    if (next === undefined) break;
    current = next;
  }
  return current;
}

export function findSources(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
): { models: ModelSource[]; compares: CompareSource[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const into = (id: string, port: string) =>
    edges.filter((e) => e.target === id && e.targetHandle === port);
  const tested = (blockId: string, modelNodeId: string) =>
    nodes.find(
      (n) =>
        n.data.blockId === blockId &&
        into(n.id, "model").some((e) => modelEdge(byId, edges, e).source === modelNodeId),
    )?.id;
  const models: ModelSource[] = [];
  const compares: CompareSource[] = [];
  for (const node of nodes) {
    const { blockId, params } = node.data;
    if (blockId === "validate.compare") {
      const column = params?.["y_column"];
      compares.push({
        nodeId: node.id,
        yColumn: typeof column === "string" ? column : "",
        inputs: into(node.id, "results").map((e) => e.source),
      });
    }
    if (blockId !== CV && blockId !== VALIDATION) continue;
    const folds = blockId === CV ? into(node.id, "folds")[0] : undefined;
    for (const wire of into(node.id, "model")) {
      const edge = modelEdge(byId, edges, wire);
      const testSetNodeId = tested("validate.test_set", edge.source);
      const permutationNodeId = tested("validate.permutation", edge.source);
      models.push({
        // Two CV blocks on one Folds block use the very same folds.
        groupId:
          folds === undefined ? node.id : `folds:${folds.source}:${folds.sourceHandle ?? ""}`,
        validationNodeId: node.id,
        modelNodeId: edge.source,
        modelHandle: edge.sourceHandle ?? "model",
        ...(testSetNodeId === undefined ? {} : { testSetNodeId }),
        ...(permutationNodeId === undefined ? {} : { permutationNodeId }),
      });
    }
  }
  return { models, compares };
}

/** The blocks before a model, first one first, without the dataset. */
export function upstreamIds(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  nodeId: string,
): string[] {
  const chain: string[] = [];
  const seen = new Set([nodeId]);
  let at = nodeId;
  for (;;) {
    const edge = edges.find((e) => e.target === at && e.targetHandle !== "folds");
    if (edge === undefined || seen.has(edge.source)) return chain;
    at = edge.source;
    seen.add(at);
    const node = nodes.find((n) => n.id === at);
    if (node === undefined) return chain;
    if (!node.data.blockId.startsWith("data.dataset")) chain.unshift(at);
  }
}

// ---- Ranking --------------------------------------------------------------------------

export function bestRow(rows: readonly ModelRow[]): ModelRow | undefined {
  let best: ModelRow | undefined;
  for (const row of rows) {
    if (row.mainError === null) continue;
    const better =
      best?.mainError == null ||
      (row.taskType === "regression"
        ? row.mainError < best.mainError
        : row.mainError > best.mainError);
    if (better) best = row;
  }
  return best;
}

export interface PairP {
  /** Source node ids of the two compared results. */
  a: string;
  b: string;
  yColumn: string;
  p: number;
  /** Mean squared error of `a` minus that of `b`, as tested: below 0, `a` is better. */
  diff: number | null;
}

/** The pairs of a `validate.compare` table, under the node ids of its inputs. */
export function comparePairs(compare: CompareSource, table: PredictionColumns): PairP[] {
  const { model_a: a, model_b: b, voet_p_adj: p, mean_sq_err_diff: diff } = table;
  if (a === undefined || b === undefined || p === undefined) return [];
  const source = (name: unknown) => compare.inputs[Number(String(name).slice("model_".length)) - 1];
  return Array.from({ length: p.length }, (_, i) => i).flatMap((i) => {
    const [from, to, value] = [source(a[i]), source(b[i]), number(p[i])];
    return from === undefined || to === undefined || value === null
      ? []
      : [{ a: from, b: to, yColumn: compare.yColumn, p: value, diff: number(diff?.[i]) }];
  });
}

/**
 * Each row's p-value against the best row, where a Model comparison block tested the pair; else the
 * one the row has from its Validation block. A test that points the other way gives 1, as in the
 * engine: the best row has the lowest RMSECV over all rows, but the test compares replicates.
 */
export function applyPValues(rows: readonly ModelRow[], pairs: readonly PairP[]): ModelRow[] {
  const best = bestRow(rows);
  return rows.map((row) => {
    if (best === undefined || row === best) return { ...row, pValue: null };
    const found = pairs.find(
      (pair) =>
        // The block compares one Y column; several of them share one RMSECV here.
        !row.yColumn.includes(", ") &&
        (pair.yColumn === "" || pair.yColumn === row.yColumn) &&
        ((pair.a === best.validationNodeId && pair.b === row.validationNodeId) ||
          (pair.b === best.validationNodeId && pair.a === row.validationNodeId)),
    );
    if (found === undefined) return row;
    const diff = found.diff ?? 0;
    const against = found.a === best.validationNodeId ? diff > 0 : diff < 0;
    return { ...row, pValue: against ? 1 : found.p };
  });
}

/** One sentence on whether the best model is really better; `null` with nothing to compare. */
export function computeComparisonVerdict(rows: readonly ModelRow[], t: TFunction): string | null {
  const best = bestRow(rows);
  if (best === undefined) return null;
  const others = rows.filter((row) => row !== best && row.mainError !== null);
  if (others.length === 0) return null;
  const unclear = others.filter((row) => row.pValue !== null && row.pValue >= CLEAR_P);
  if (others.some((row) => row.pValue === null)) {
    return t("right_drawer.compare.verdict.untested", {
      name: best.name,
    });
  }
  if (unclear.length === others.length) {
    return t("right_drawer.compare.verdict.none", { name: best.name });
  }
  if (unclear.length === 0) {
    return t("right_drawer.compare.verdict.best", { name: best.name });
  }
  return t("right_drawer.compare.verdict.some", {
    name: best.name,
    others: unclear.map((row) => row.name).join(", "),
  });
}

export type ColumnId =
  | "name"
  | "mainError"
  | "pValue"
  | "rmsep"
  | "r2"
  | "nComponents"
  | "bias"
  | "slope"
  | "rpd"
  | "permP"
  | "runtimeS";

export const EXTRA_COLUMNS = [
  "rmsep",
  "r2",
  "nComponents",
  "bias",
  "slope",
  "rpd",
  "permP",
  "runtimeS",
] as const satisfies readonly ColumnId[];

/** Rows in the order of one column; a missing value stays last in both directions. */
export function sortRows(
  rows: readonly ModelRow[],
  column: ColumnId,
  descending: boolean,
): ModelRow[] {
  return [...rows].sort((a, b) => {
    const [x, y] = [a[column], b[column]];
    // The best row has no p-value against itself, so it sorts with the missing ones.
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    const order = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return descending ? -order : order;
  });
}

/** Decimals that give the largest value of a column four significant figures. */
export function columnDecimals(column: ColumnId, values: readonly (number | null)[]): number {
  if (column === "nComponents") return 0;
  if (column === "pValue" || column === "permP") return 3;
  const largest = Math.max(0, ...values.map((v) => Math.abs(v ?? 0)));
  if (largest === 0) return 3;
  return Math.min(6, Math.max(0, 3 - Math.floor(Math.log10(largest))));
}

export const fixed = (value: number | null, decimals: number): string =>
  value === null ? "" : value.toFixed(decimals);

export function toCsv(rows: readonly (readonly string[])[]): string {
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

// ---- Repeats --------------------------------------------------------------------------

/** The `tests` parameter with its first k-fold test repeated; `null` without one. */
export function repeatedTests(tests: unknown): string | null {
  let list: unknown;
  try {
    list = JSON.parse(typeof tests === "string" ? tests : DEFAULT_TESTS);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  type Test = { type?: string; params?: Record<string, unknown> };
  const all = list as Test[];
  const at = all.findIndex((test) => test.type === "kfold" || test.type === "repeated_kfold");
  const test = all[at];
  if (test === undefined) return null;
  const { k, seed } = test.params ?? {};
  const params = {
    ...(k === undefined ? {} : { k }),
    ...(seed === undefined ? {} : { seed }),
    repeats: REPEATS,
  };
  return JSON.stringify(all.with(at, { ...test, type: "repeated_kfold", params }));
}

export interface ParamChange {
  nodeId: string;
  paramId: string;
  value: unknown;
  /** When the block itself changes type (k-fold -> repeated k-fold). */
  blockId?: string;
  /** Parameters of the replacement block. */
  params?: Readonly<Record<string, unknown>>;
}

/** The parameter or block change that repeats a group's folds; `null` when its blocks cannot. */
export function repeatChange(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  validationNodeId: string,
): ParamChange | null {
  const node = nodes.find((n) => n.id === validationNodeId);
  if (node?.data.blockId === VALIDATION) {
    const own = node.data.tests; // they win over the older parameter
    const value = repeatedTests(own == null ? node.data.params?.["tests"] : JSON.stringify(own));
    return value === null ? null : { nodeId: node.id, paramId: "tests", value };
  }
  const folds = edges.find((e) => e.target === validationNodeId && e.targetHandle === "folds");
  const source = nodes.find((n) => n.id === folds?.source);
  if (source?.data.blockId === "validate.repeated_kfold") {
    return { nodeId: source.id, paramId: "repeats", value: REPEATS };
  }
  if (source?.data.blockId === "validate.kfold") {
    const old = source.data.params ?? {};
    return {
      nodeId: source.id,
      paramId: "repeats",
      value: REPEATS,
      blockId: "validate.repeated_kfold",
      params: {
        ...(old["k"] === undefined ? {} : { k: old["k"] }),
        ...(old["seed"] === undefined ? {} : { seed: old["seed"] }),
        repeats: REPEATS,
      },
    };
  }
  return null;
}

// ---- Live data ------------------------------------------------------------------------

type ResultsSummary = Schemas["ResultsSummary"];
type NodeOutput = Schemas["NodeOutput"];

export async function resultColumns(
  projectId: string,
  resultKey: string,
): Promise<PredictionColumns> {
  const bytes = await requestArrow(
    await getEngineConnection(),
    "get",
    "/api/v1/projects/{project_id}/results/{result_key}/data",
    { path: { project_id: projectId, result_key: resultKey } },
  );
  return Object.fromEntries(decodeArrowTable(bytes).columns.map((c) => [c.name, c.values]));
}

export interface Comparisons {
  groups: ValidationGroup[];
  loading: boolean;
  error: Error | null;
  /** Some numbers may be those of an earlier run. */
  outdated: boolean;
  /** A Validation block with several models: the engine sends the numbers of one of them. */
  partial: boolean;
}

/** Every model wired to a validation block of the canvas, with what its run has stored. */
export function useValidationComparisons(t: TFunction): Comparisons {
  const nodes = usePipeline((s) => s.nodes);
  const wires = usePipeline((s) => s.edges);
  const execGroups = usePipeline((s) => s.execGroups);
  // Through a group the way to a model is the chain of its blocks.
  const edges = chainedEdges(wires, execGroups);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const projectId = useProject((s) => s.project?.project_id);
  const staleNodes = useProject((s) => s.checked?.staleNodes);
  const runs = useRun((s) => s.nodes);
  const running = useRun((s) => s.hud.kind === "running");
  const { models, compares } = findSources(nodes, edges);

  const wanted = [
    ...new Set([
      ...models.flatMap((m) => [m.validationNodeId, m.testSetNodeId, m.permutationNodeId]),
      ...compares.map((c) => c.nodeId),
    ]),
  ].filter((id) => id !== undefined);
  // The same query as `useNodeOutputs`, one per block.
  const outputs = useQueries({
    queries: wanted.map((nodeId) => ({
      queryKey: ["outputs", projectId, pipelineId, nodeId],
      enabled: runs[nodeId]?.stored === true && projectId !== undefined && pipelineId !== undefined,
      queryFn: async () =>
        request(
          await getEngineConnection(),
          "get",
          "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
          { path: { project_id: projectId ?? "", pipeline_id: pipelineId ?? "", node_id: nodeId } },
        ),
    })),
  });
  const outputOf = (nodeId: string | undefined, port: string): NodeOutput | undefined =>
    nodeId === undefined
      ? undefined
      : outputs[wanted.indexOf(nodeId)]?.data?.outputs.find((o) => o.port_id === port);

  const keys = [
    ...new Set([
      ...models.map((m) => outputOf(m.validationNodeId, "results")?.result_key),
      ...compares.map((c) => outputOf(c.nodeId, "table")?.result_key),
    ]),
  ].filter((key) => key !== undefined);
  const data = useQueries({
    queries: keys.map((key) => ({
      queryKey: ["result-data", projectId, key],
      enabled: projectId !== undefined,
      staleTime: Infinity,
      queryFn: () => resultColumns(projectId ?? "", key),
    })),
  });
  const columnsOf = (key: string | undefined) =>
    key === undefined ? undefined : data[keys.indexOf(key)]?.data;

  const summaryOf = (nodeId: string | undefined) => {
    const summary = outputOf(nodeId, "results")?.summary;
    return summary !== undefined && "metrics" in summary ? summary : undefined;
  };
  const nameOf = (nodeId: string) => {
    const node = nodes.find((n) => n.id === nodeId);
    if (node === undefined) return nodeId;
    const { label, blockId } = node.data;
    return label ?? t(`blocks.${blockId}.title`, { defaultValue: blockId });
  };

  const testsOf = (source: ModelSource, summary: ResultsSummary): TestEntry[] => {
    const predictions = columnsOf(outputOf(source.validationNodeId, "results")?.result_key);
    const testSet = summaryOf(source.testSetNodeId);
    const permutation = summaryOf(source.permutationNodeId);
    // A Validation block shows its first test, which need not be a cross-validation.
    const kind = ["test_set", "permutation"].includes(summary.kind) ? summary.kind : "kfold";
    return [
      { type: kind, metrics: summary.metrics, predictions: predictions ?? null },
      ...(testSet === undefined ? [] : [{ type: "test_set", metrics: testSet.metrics }]),
      ...(permutation === undefined
        ? []
        : [
            {
              type: "permutation",
              metrics: permutation.metrics,
              details: { p_value: permutation.permutation?.p_value },
            },
          ]),
    ];
  };

  const rows: (ModelRow & { groupId: string })[] = [];
  let partial = false;
  const infoOf = (source: ModelSource): RowInfo => ({
    key: `${source.validationNodeId}/${source.modelNodeId}`,
    nodeId: source.modelNodeId,
    validationNodeId: source.validationNodeId,
    name: nameOf(source.modelNodeId),
    upstreamSteps: upstreamIds(nodes, edges, source.modelNodeId).map(nameOf),
    yUnit: summaryOf(source.validationNodeId)?.y_unit,
    hasTestSet: source.testSetNodeId !== undefined,
  });
  const add = (source: ModelSource, entry: ModelEntry, info: Partial<RowInfo> = {}) => {
    const row = modelRow(entry, { ...infoOf(source), ...info });
    rows.push({ ...row, groupId: source.groupId });
  };
  for (const source of models) {
    const compared = comparisonOf(summaryOf(source.validationNodeId));
    const own = compared?.find((entry) => entry.node_id === source.modelNodeId);
    if (own?.status === "succeeded") {
      // The block stores the predictions of its first model that passed, and of its first test.
      const first = compared?.find((entry) => entry.status === "succeeded") === own;
      const isCv = summaryOf(source.validationNodeId)?.kind !== "test_set";
      const key = outputOf(source.validationNodeId, "results")?.result_key;
      const info = infoOf(source);
      // A search says which steps won; else the steps are those on the canvas.
      const steps =
        own.n_combinations > 1 ? own.upstream_steps.map((s) => nameOf(s.node_id)) : null;
      const row = comparedRow(
        own,
        { ...info, upstreamSteps: steps ?? info.upstreamSteps },
        first && isCv ? columnsOf(key) : undefined,
      );
      rows.push({ ...row, groupId: source.groupId });
      continue;
    }
    if (compared !== null) {
      // This model failed, or was wired in after the run.
      add(source, { node_id: source.modelNodeId, status: "pending", tests: [] });
      continue;
    }
    const siblings = models.filter((m) => m.validationNodeId === source.validationNodeId);
    const summary = summaryOf(source.validationNodeId);
    const several = siblings.length > 1;
    if (several && summary !== undefined && siblings[0] === source) {
      // The block shows its first model that passed, and does not say which one that is.
      partial = true;
      add(
        source,
        // No model's test set or permutation: the numbers may be another model's.
        {
          node_id: "",
          status: "succeeded",
          tests: testsOf(
            { ...source, testSetNodeId: undefined, permutationNodeId: undefined },
            summary,
          ),
        },
        {
          key: `${source.validationNodeId}/shown`,
          nodeId: source.validationNodeId,
          name: t("right_drawer.compare.first_passed", {
            defaultValue: "First model that ran",
          }),
          upstreamSteps: [],
          hasTestSet: false,
        },
      );
    }
    add(source, {
      node_id: source.modelNodeId,
      status: several || summary === undefined ? "pending" : "succeeded",
      tests: several || summary === undefined ? [] : testsOf(source, summary),
    });
  }

  // Two models of one block type need their own names.
  const names = new Map<string, number>();
  const named = rows.map((row) => {
    const count = (names.get(row.name) ?? 0) + 1;
    names.set(row.name, count);
    return count === 1 ? row : { ...row, name: `${row.name} (${String(count)})` };
  });
  const pairs = compares.flatMap((compare) =>
    comparePairs(compare, columnsOf(outputOf(compare.nodeId, "table")?.result_key) ?? {}),
  );
  const groups = [...new Set(named.map((row) => row.groupId))].map((id): ValidationGroup => {
    const own = named.filter((row) => row.groupId === id);
    // A model with no numbers yet goes in the table of the models that have them.
    const known = own.find((row) => row.mainError !== null);
    const filled = own.map((row) =>
      known === undefined || row.mainError !== null
        ? row
        : { ...row, taskType: known.taskType, yColumn: known.yColumn, yUnit: known.yUnit },
    );
    const tables = [...new Set(filled.map((row) => `${row.taskType}|${row.yColumn}`))];
    const names = [
      ...new Set(own.map((row) => row.validationNodeId).filter((id) => id !== "")),
    ].map(nameOf);
    return {
      id,
      ...(names.length > 0 ? { name: names.join(" / ") } : {}),
      rows: tables.flatMap((table) =>
        applyPValues(
          filled.filter((row) => `${row.taskType}|${row.yColumn}` === table),
          pairs,
        ),
      ),
    };
  });

  return {
    groups,
    loading: outputs.some((q) => q.isLoading) || data.some((q) => q.isLoading),
    error: [...outputs, ...data].find((q) => q.error !== null)?.error ?? null,
    outdated:
      running ||
      wanted.some(
        (id) =>
          runs[id]?.stored === true && (runs[id].state !== "done" || staleNodes?.includes(id)),
      ),
    partial,
  };
}
