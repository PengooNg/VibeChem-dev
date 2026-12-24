// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/explorationData.ts — pure, typed-array data preparation for exploration
// plots (T6.11a). No DOM or uPlot code lives here, so statistics and layout are tested directly.
import type { DecodedColumn, DecodedTable } from "@/api/client";

export type PlotKind =
  | "scatter"
  | "line"
  | "box_violin"
  | "histogram_kde"
  | "bar"
  | "heatmap"
  | "correlation_spectrum"
  | "correlation_matrix"
  | "pca_scores"
  | "pca_loadings"
  | "pca_biplot"
  | "pca_variance"
  | "dendrogram"
  | "cv_curve"
  | "influence"
  | "model_spectra"
  | "confusion_matrix"
  | "roc_curve"
  | "permutation"
  | "selection_stability";

export const GENERAL_PLOT_KINDS = [
  "scatter",
  "line",
  "box_violin",
  "histogram_kde",
  "bar",
  "heatmap",
] as const satisfies readonly PlotKind[];

export function column(table: DecodedTable, name: string): DecodedColumn | undefined {
  return table.columns.find((candidate) => candidate.name === name);
}

export function numericColumns(table: DecodedTable): Extract<DecodedColumn, { kind: "number" }>[] {
  return table.columns.filter(
    (candidate): candidate is Extract<DecodedColumn, { kind: "number" }> =>
      candidate.kind === "number",
  );
}

/** Low-cardinality columns are useful as groups even when the engine stores labels as numbers. */
export function groupingColumns(table: DecodedTable, maxGroups = 64): DecodedColumn[] {
  return table.columns.filter((candidate) => {
    if (candidate.name === "sample_id") return false;
    const unique = new Set<string>();
    for (let i = 0; i < table.numRows; i++) {
      const value: string | number | boolean | undefined =
        candidate.kind === "number"
          ? candidate.values[i]
          : candidate.kind === "string"
            ? candidate.values[i]
            : candidate.values[i];
      if (
        value === "" ||
        value === undefined ||
        (typeof value === "number" && !Number.isFinite(value))
      )
        continue;
      unique.add(String(value));
      if (unique.size > maxGroups) return false;
    }
    return unique.size > 0;
  });
}

function finite(values: ArrayLike<number>): Float64Array {
  const kept = new Float64Array(values.length);
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i] ?? Number.NaN;
    if (Number.isFinite(value)) {
      kept[count] = value;
      count++;
    }
  }
  return kept.slice(0, count);
}

export function paddedRange(
  values: ArrayLike<number>,
  fraction = 0.05,
  includeZero = false,
): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const value = values[i] ?? Number.NaN;
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (includeZero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const span = max - min;
  const pad = span > 0 ? span * fraction : Math.max(Math.abs(min) * 0.05, 0.5);
  return [min - pad, max + pad];
}

function quantileSorted(sorted: Float64Array, probability: number): number {
  if (sorted.length === 0) return Number.NaN;
  const at = (sorted.length - 1) * probability;
  const lower = Math.floor(at);
  const upper = Math.ceil(at);
  const lo = sorted[lower] ?? Number.NaN;
  const hi = sorted[upper] ?? Number.NaN;
  return lo + (hi - lo) * (at - lower);
}

function meanAndSd(values: Float64Array): { mean: number; sd: number } {
  if (values.length === 0) return { mean: Number.NaN, sd: Number.NaN };
  let mean = 0;
  for (const value of values) mean += value;
  mean /= values.length;
  if (values.length === 1) return { mean, sd: 0 };
  let sum = 0;
  for (const value of values) sum += (value - mean) ** 2;
  return { mean, sd: Math.sqrt(sum / (values.length - 1)) };
}

export interface Kde {
  x: Float64Array;
  y: Float64Array;
  bandwidth: number;
}

/** Gaussian KDE with Silverman's robust normal-reference bandwidth. */
export function gaussianKde(
  input: ArrayLike<number>,
  gridSize = 80,
  explicitRange?: readonly [number, number],
): Kde {
  const values = finite(input);
  if (values.length === 0) {
    return { x: new Float64Array(), y: new Float64Array(), bandwidth: 0 };
  }
  const sorted = values.slice().sort();
  const { mean, sd } = meanAndSd(values);
  const min = sorted[0] ?? mean;
  const max = sorted[sorted.length - 1] ?? mean;
  const range = max - min;
  const iqr = quantileSorted(sorted, 0.75) - quantileSorted(sorted, 0.25);
  const robust = iqr > 0 ? iqr / 1.34 : Infinity;
  const spread = Math.min(sd > 0 ? sd : Infinity, robust);
  let bandwidth = 0.9 * spread * values.length ** -0.2;
  if (!Number.isFinite(bandwidth) || bandwidth <= 0) {
    bandwidth = Math.max(range / 20, Math.abs(mean) * 0.05, 0.001);
  }
  const xMin = explicitRange?.[0] ?? min - 3 * bandwidth;
  const xMax = explicitRange?.[1] ?? max + 3 * bandwidth;
  const size = Math.max(2, Math.round(gridSize));
  const x = new Float64Array(size);
  const y = new Float64Array(size);
  const step = (xMax - xMin) / (size - 1) || 1;
  const norm = 1 / (values.length * bandwidth * Math.sqrt(2 * Math.PI));
  for (let j = 0; j < size; j++) {
    const at = xMin + j * step;
    x[j] = at;
    let density = 0;
    for (let i = 0; i < values.length; i++) {
      const z = (at - (values[i] ?? mean)) / bandwidth;
      density += Math.exp(-0.5 * z * z);
    }
    y[j] = density * norm;
  }
  return { x, y, bandwidth };
}

export interface BoxGroup {
  label: string;
  count: number;
  q1: number;
  median: number;
  q3: number;
  lower: number;
  upper: number;
  outliers: Float64Array;
  violin: Kde;
  /** The interval of the median; the box narrows to a waist between its ends. */
  notch?: readonly [number, number];
}

export function boxViolin(
  groups: readonly { label: string; values: ArrayLike<number> }[],
): BoxGroup[] {
  return groups.map(({ label, values: input }) => {
    const values = finite(input);
    const sorted = values.slice().sort();
    const q1 = quantileSorted(sorted, 0.25);
    const median = quantileSorted(sorted, 0.5);
    const q3 = quantileSorted(sorted, 0.75);
    const iqr = q3 - q1;
    const loFence = q1 - 1.5 * iqr;
    const hiFence = q3 + 1.5 * iqr;
    let lower = Infinity;
    let upper = -Infinity;
    const outliers: number[] = [];
    for (const value of values) {
      if (value < loFence || value > hiFence) outliers.push(value);
      else {
        lower = Math.min(lower, value);
        upper = Math.max(upper, value);
      }
    }
    return {
      label,
      count: values.length,
      q1,
      median,
      q3,
      lower: Number.isFinite(lower) ? lower : q1,
      upper: Number.isFinite(upper) ? upper : q3,
      outliers: Float64Array.from(outliers),
      violin: gaussianKde(values, 80),
    };
  });
}

export interface HistogramKde {
  edges: Float64Array;
  counts: Float64Array;
  density: Float64Array;
  centres: Float64Array;
  kde: Kde;
}

/** Freedman–Diaconis bin count (5–60), with histogram area normalised to one like the KDE. */
export function histogramKde(input: ArrayLike<number>): HistogramKde {
  const values = finite(input);
  if (values.length === 0) {
    const edges = Float64Array.from([0, 0.2, 0.4, 0.6, 0.8, 1]);
    return {
      edges,
      counts: new Float64Array(5),
      density: new Float64Array(5),
      centres: Float64Array.from([0.1, 0.3, 0.5, 0.7, 0.9]),
      kde: gaussianKde(values, 160),
    };
  }
  const sorted = values.slice().sort();
  let min = sorted[0] ?? 0;
  let max = sorted[sorted.length - 1] ?? 1;
  if (min === max) {
    const pad = Math.max(Math.abs(min) * 0.05, 0.5);
    min -= pad;
    max += pad;
  }
  const range = max - min;
  const iqr = quantileSorted(sorted, 0.75) - quantileSorted(sorted, 0.25);
  const width = iqr > 0 ? 2 * iqr * values.length ** (-1 / 3) : range / Math.sqrt(values.length);
  const bins = Math.min(60, Math.max(5, Math.ceil(range / (width > 0 ? width : range))));
  const edges = new Float64Array(bins + 1);
  const counts = new Float64Array(bins);
  const density = new Float64Array(bins);
  const centres = new Float64Array(bins);
  for (let i = 0; i <= bins; i++) edges[i] = min + (range * i) / bins;
  for (const value of values) {
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(((value - min) / range) * bins)));
    counts[bin] = (counts[bin] ?? 0) + 1;
  }
  for (let i = 0; i < bins; i++) {
    centres[i] = ((edges[i] ?? 0) + (edges[i + 1] ?? 0)) / 2;
    density[i] = (counts[i] ?? 0) / (values.length * (range / bins));
  }
  return { edges, counts, density, centres, kde: gaussianKde(values, 160, [min, max]) };
}

export interface XYPoint {
  row: number;
  sampleId: string;
  x: number;
  y: number;
  colour?: number;
  /** Value the point's area stands for; `NaN` when it is missing. */
  size?: number;
  t2?: number;
  q?: number;
}

export interface XYSeries {
  x: Float64Array;
  y: Float64Array;
  points: XYPoint[];
  xRange: [number, number];
  yRange: [number, number];
  colour?: {
    kind: "category" | "continuous";
    name: string;
    categories?: string[];
    min?: number;
    max?: number;
  };
}

function cellText(column: DecodedColumn | undefined, row: number): string {
  if (column === undefined) return String(row + 1);
  if (column.kind === "number") return String(column.values[row] ?? row + 1);
  return String(column.values[row] ?? "");
}

/** Build uPlot-aligned XY arrays, dropping non-finite pairs and sorting by x then y. */
export function buildXYSeries(
  table: DecodedTable,
  xName: string,
  yName: string,
  colourName?: string | null,
): XYSeries {
  const xColumn = column(table, xName);
  const yColumn = column(table, yName);
  const colourColumn = colourName == null ? undefined : column(table, colourName);
  const idColumn = column(table, "sample_id");
  const t2Column = column(table, "t2");
  const qColumn = column(table, "q");
  const categories =
    colourColumn !== undefined && colourColumn.kind !== "number"
      ? Array.from(
          new Set(
            Array.from({ length: table.numRows }, (_, row) => cellText(colourColumn, row)).filter(
              (value) => value !== "",
            ),
          ),
        ).sort()
      : undefined;
  const points: XYPoint[] = [];
  if (xColumn?.kind === "number" && yColumn?.kind === "number") {
    for (let row = 0; row < table.numRows; row++) {
      const x = xColumn.values[row] ?? Number.NaN;
      const y = yColumn.values[row] ?? Number.NaN;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let colour: number | undefined;
      if (colourColumn?.kind === "number") {
        colour = colourColumn.values[row];
        if (!Number.isFinite(colour)) colour = undefined;
      } else if (colourColumn !== undefined && categories !== undefined) {
        const index = categories.indexOf(cellText(colourColumn, row));
        colour = index < 0 ? undefined : index;
      }
      const t2 = t2Column?.kind === "number" ? t2Column.values[row] : undefined;
      const q = qColumn?.kind === "number" ? qColumn.values[row] : undefined;
      points.push({
        row,
        sampleId: cellText(idColumn, row),
        x,
        y,
        ...(colour === undefined ? {} : { colour }),
        ...(t2 === undefined || !Number.isFinite(t2) ? {} : { t2 }),
        ...(q === undefined || !Number.isFinite(q) ? {} : { q }),
      });
    }
  }
  points.sort((a, b) => a.x - b.x || a.y - b.y || a.row - b.row);
  const x = Float64Array.from(points, (point) => point.x);
  const y = Float64Array.from(points, (point) => point.y);
  let colourMin = Infinity;
  let colourMax = -Infinity;
  if (colourColumn?.kind === "number") {
    for (const point of points) {
      if (point.colour === undefined) continue;
      colourMin = Math.min(colourMin, point.colour);
      colourMax = Math.max(colourMax, point.colour);
    }
  }
  return {
    x,
    y,
    points,
    xRange: paddedRange(x),
    yRange: paddedRange(y),
    ...(colourColumn === undefined || colourName == null
      ? {}
      : {
          colour:
            colourColumn.kind === "number"
              ? {
                  kind: "continuous" as const,
                  name: colourName,
                  min: Number.isFinite(colourMin) ? colourMin : 0,
                  max: Number.isFinite(colourMax) ? colourMax : 1,
                }
              : { kind: "category" as const, name: colourName, categories: categories ?? [] },
        }),
  };
}

/** One order of the groups for every plot, so a group keeps its place and its colour. */
export const byLabel = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true });

export interface GroupBar {
  label: string;
  mean: number;
  sd: number;
  count: number;
}

export function meanSdByGroup(
  table: DecodedTable,
  groupName: string | null,
  valueName: string | null,
): GroupBar[] {
  const groupColumn = groupName === null ? undefined : column(table, groupName);
  const valueColumn = valueName === null ? undefined : column(table, valueName);
  const groups = new Map<string, number[]>();
  for (let row = 0; row < table.numRows; row++) {
    const label = groupColumn === undefined ? "all" : cellText(groupColumn, row);
    const value = valueColumn?.kind === "number" ? valueColumn.values[row] : 1;
    if (value === undefined || !Number.isFinite(value)) continue;
    const group = groups.get(label) ?? [];
    group.push(value);
    groups.set(label, group);
  }
  return Array.from(groups, ([label, values]) => {
    const typed = Float64Array.from(values);
    const { mean, sd } = meanAndSd(typed);
    return {
      label,
      mean: valueColumn === undefined ? values.length : mean,
      sd,
      count: values.length,
    };
  }).sort((a, b) => byLabel(a.label, b.label));
}

export interface BiplotVector {
  label: string;
  x: number;
  y: number;
}

/** Top-K loadings by vector norm, scaled with one factor so vector directions stay interpretable. */
export function scaleBiplot(
  scoresX: ArrayLike<number>,
  scoresY: ArrayLike<number>,
  loadingsX: ArrayLike<number>,
  loadingsY: ArrayLike<number>,
  labels: readonly string[],
  topK = 12,
): { vectors: BiplotVector[]; scale: number } {
  const maxAbs = (values: ArrayLike<number>) => {
    let max = 0;
    for (let i = 0; i < values.length; i++) {
      const value = Math.abs(values[i] ?? Number.NaN);
      if (Number.isFinite(value)) max = Math.max(max, value);
    }
    return max;
  };
  const candidates = labels
    .map((label, index) => ({
      label,
      x: loadingsX[index] ?? Number.NaN,
      y: loadingsY[index] ?? Number.NaN,
    }))
    .filter((vector) => Number.isFinite(vector.x) && Number.isFinite(vector.y))
    .map((vector) => ({ ...vector, norm: Math.hypot(vector.x, vector.y) }))
    .sort((a, b) => b.norm - a.norm)
    .slice(0, topK);
  if (candidates.length === 0) return { vectors: [], scale: 1 };
  const scoreMaxX = Math.max(maxAbs(scoresX), Number.EPSILON);
  const scoreMaxY = Math.max(maxAbs(scoresY), Number.EPSILON);
  const loadingMaxX = Math.max(maxAbs(candidates.map((vector) => vector.x)), Number.EPSILON);
  const loadingMaxY = Math.max(maxAbs(candidates.map((vector) => vector.y)), Number.EPSILON);
  const scale = Math.min((0.8 * scoreMaxX) / loadingMaxX, (0.8 * scoreMaxY) / loadingMaxY);
  return {
    vectors: candidates.map(({ label, x, y }) => ({ label, x: x * scale, y: y * scale })),
    scale,
  };
}

export interface DendrogramMerge {
  mergeId: number;
  left: number;
  right: number;
  distance: number;
  rangeStart: number;
  rangeEnd: number;
}

export interface DendrogramLeaf {
  sampleId: string;
  cluster: string;
  leafOrder: number;
  x: number;
}

export interface DendrogramNode {
  id: number;
  x: number;
  distance: number;
  size: number;
  cluster: string | null;
}

export interface DendrogramSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mergeId: number;
  cluster: string | null;
}

export function dendrogramGeometry(
  merges: readonly DendrogramMerge[],
  clusterRows: readonly { sampleId: string; cluster: string; leafOrder: number }[],
): {
  leaves: DendrogramLeaf[];
  nodes: Map<number, DendrogramNode>;
  segments: DendrogramSegment[];
  maxDistance: number;
} {
  const ordered = clusterRows
    .map((row, index) => ({ ...row, index }))
    .sort((a, b) => a.leafOrder - b.leafOrder || a.index - b.index);
  const leaves = ordered.map((row, x) => ({ ...row, x }));
  const leafByOriginalRow = new Map<number, DendrogramLeaf>();
  for (const leaf of leaves) leafByOriginalRow.set(leaf.index, leaf);
  const mergeById = new Map(merges.map((merge) => [merge.mergeId, merge]));
  const nodes = new Map<number, DendrogramNode>();
  const segments: DendrogramSegment[] = [];
  const visiting = new Set<number>();

  const layout = (id: number): DendrogramNode => {
    const cached = nodes.get(id);
    if (cached !== undefined) return cached;
    const leaf = leafByOriginalRow.get(id);
    if (leaf !== undefined) {
      const node = { id, x: leaf.x, distance: 0, size: 1, cluster: leaf.cluster };
      nodes.set(id, node);
      return node;
    }
    const merge = mergeById.get(id);
    if (merge === undefined || visiting.has(id)) {
      const fallback = { id, x: id, distance: 0, size: 1, cluster: null };
      nodes.set(id, fallback);
      return fallback;
    }
    visiting.add(id);
    const left = layout(merge.left);
    const right = layout(merge.right);
    visiting.delete(id);
    const cluster = left.cluster !== null && left.cluster === right.cluster ? left.cluster : null;
    const node = {
      id,
      x: (left.x + right.x) / 2,
      distance: merge.distance,
      size: left.size + right.size,
      cluster,
    };
    nodes.set(id, node);
    segments.push(
      {
        x1: left.x,
        y1: left.distance,
        x2: left.x,
        y2: merge.distance,
        mergeId: id,
        cluster: left.cluster,
      },
      {
        x1: right.x,
        y1: right.distance,
        x2: right.x,
        y2: merge.distance,
        mergeId: id,
        cluster: right.cluster,
      },
      {
        x1: left.x,
        y1: merge.distance,
        x2: right.x,
        y2: merge.distance,
        mergeId: id,
        cluster,
      },
    );
    return node;
  };

  for (const merge of merges) layout(merge.mergeId);
  for (const leaf of leaves) layout(leaf.index);
  return {
    leaves,
    nodes,
    segments,
    maxDistance: merges.reduce((max, merge) => Math.max(max, merge.distance), 0),
  };
}

export interface MatrixData {
  values: Float64Array;
  rows: number;
  cols: number;
}

/** Average rectangular source bins; work is O(source cells + output cells). */
export function downsampleMatrix(
  input: ArrayLike<number>,
  rows: number,
  cols: number,
  maxRows = 200,
  maxCols = 200,
): MatrixData {
  const outRows = Math.min(rows, maxRows);
  const outCols = Math.min(cols, maxCols);
  if (outRows <= 0 || outCols <= 0) return { values: new Float64Array(), rows: 0, cols: 0 };
  const sums = new Float64Array(outRows * outCols);
  const counts = new Uint32Array(outRows * outCols);
  for (let row = 0; row < rows; row++) {
    const outRow = Math.min(outRows - 1, Math.floor((row * outRows) / rows));
    for (let col = 0; col < cols; col++) {
      const value = input[row * cols + col] ?? Number.NaN;
      if (!Number.isFinite(value)) continue;
      const outCol = Math.min(outCols - 1, Math.floor((col * outCols) / cols));
      const at = outRow * outCols + outCol;
      sums[at] = (sums[at] ?? 0) + value;
      counts[at] = (counts[at] ?? 0) + 1;
    }
  }
  for (let i = 0; i < sums.length; i++) sums[i] = (sums[i] ?? 0) / Math.max(1, counts[i] ?? 0);
  return { values: sums, rows: outRows, cols: outCols };
}

export interface TableMatrix extends MatrixData {
  rowLabels: string[];
  colLabels: string[];
  sourceRows: number;
  sourceCols: number;
  min: number;
  max: number;
}

/** Numeric table columns × rows as a heat-map matrix, capped at 200 cells on each axis. */
export function tableMatrix(table: DecodedTable, maxRows = 200, maxCols = 200): TableMatrix {
  const numeric = numericColumns(table);
  const sourceRows = table.numRows;
  const sourceCols = numeric.length;
  const raw = new Float64Array(sourceRows * sourceCols);
  let min = Infinity;
  let max = -Infinity;
  for (let row = 0; row < sourceRows; row++) {
    for (let col = 0; col < sourceCols; col++) {
      const value = numeric[col]?.values[row] ?? Number.NaN;
      raw[row * sourceCols + col] = value;
      if (Number.isFinite(value)) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  const sampled = downsampleMatrix(raw, sourceRows, sourceCols, maxRows, maxCols);
  const labelColumn =
    column(table, "sample_id") ?? table.columns.find((col) => col.kind === "string");
  const sourceRowLabels = Array.from({ length: sourceRows }, (_, row) =>
    cellText(labelColumn, row),
  );
  const pickLabels = (labels: readonly string[], count: number) =>
    Array.from({ length: Math.min(labels.length, count) }, (_, index) => {
      const at = Math.min(labels.length - 1, Math.floor(((index + 0.5) * labels.length) / count));
      return labels[at] ?? String(index + 1);
    });
  return {
    ...sampled,
    rowLabels: pickLabels(sourceRowLabels, sampled.rows),
    colLabels: pickLabels(
      numeric.map((col) => col.name),
      sampled.cols,
    ),
    sourceRows,
    sourceCols,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 1,
  };
}
