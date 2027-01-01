// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/spectraStats.ts — pure maths and data helpers of the spectra viewer (T6.11b):
// group mean ± SD, peak detection, the variable columns of a `view=table` preview, their colour maps
// and the compact `rows` string of a selection. No React, no uPlot, no DOM.
import type { DecodedColumn, DecodedTable } from "@/api/client";

import { closestIndex, indexRange, valueRange } from "./lineTrace";
import {
  categoricalColour,
  continuousColour,
  defaultPaletteForKind,
  type PaletteName,
} from "./palette";

/** A numeric column with at most this many distinct finite values is categorical (UI_GUIDE §2.4: ≤ 8 classes). */
export const MAX_CATEGORIES = 8;

/** Column-wise mean and sample SD (`ddof = 1`). */
export interface MeanSd {
  mean: Float64Array;
  sd: Float64Array;
}

/** The mean ± SD of one group of spectra. */
export interface GroupMeanSd extends MeanSd {
  /** The group label; `""` for the mean over every spectrum. */
  key: string;
  /** The 0-based indices (into the spectra given) that make up the group. */
  lines: number[];
}

/**
 * Mean and sample SD of every x point over `lines`: non-finite values are left out, a point with
 * one value has `sd = 0` and a point with none stays `NaN`.
 */
export function meanSd(lines: readonly ArrayLike<number>[]): MeanSd {
  const points = lines[0]?.length ?? 0;
  const mean = new Float64Array(points).fill(Number.NaN);
  const sd = new Float64Array(points).fill(Number.NaN);
  for (let i = 0; i < points; i++) {
    let n = 0;
    let sum = 0;
    for (const line of lines) {
      const value = line[i];
      if (value === undefined || !Number.isFinite(value)) continue;
      n += 1;
      sum += value;
    }
    if (n === 0) continue;
    const average = sum / n;
    let squares = 0;
    for (const line of lines) {
      const value = line[i];
      if (value === undefined || !Number.isFinite(value)) continue;
      squares += (value - average) ** 2;
    }
    mean[i] = average;
    sd[i] = n > 1 ? Math.sqrt(squares / (n - 1)) : 0;
  }
  return { mean, sd };
}

/**
 * One mean ± SD per group, in the order the groups first appear. `groups[i]` is the group of
 * `lines[i]`; a spectrum without a group is left out. Without `groups` this is the single mean ± SD
 * over every spectrum.
 */
export function groupMeanSd(
  lines: readonly ArrayLike<number>[],
  groups?: readonly (string | undefined)[],
): GroupMeanSd[] {
  if (groups === undefined) {
    return [{ key: "", lines: lines.map((_, i) => i), ...meanSd(lines) }];
  }
  const order: string[] = [];
  const members = new Map<string, number[]>();
  lines.forEach((_, i) => {
    const key = groups[i];
    if (key === undefined) return;
    const known = members.get(key);
    if (known === undefined) {
      members.set(key, [i]);
      order.push(key);
    } else {
      known.push(i);
    }
  });
  return order.map((key) => {
    const which = members.get(key) ?? [];
    return {
      key,
      lines: which,
      ...meanSd(which.map((i) => lines[i] ?? new Float64Array(0))),
    };
  });
}

/** The mean of at most `most` evenly spaced spectra: enough for a small overview. */
export function overviewLine(lines: readonly ArrayLike<number>[], most = 100): Float64Array {
  const step = Math.max(1, Math.ceil(lines.length / most));
  return meanSd(lines.filter((_, i) => i % step === 0)).mean;
}

/** The indices of the spectra that pass through a box given in data values (x ascends). */
export function linesInBox(
  x: ArrayLike<number>,
  lines: readonly ArrayLike<number>[],
  box: { x: readonly [number, number]; y: readonly [number, number] },
): number[] {
  let [first, last] = indexRange(x, box.x[0], box.x[1]);
  // A box between two points of the axis reads the nearest one.
  if (first > last) first = last = closestIndex(x, (box.x[0] + box.x[1]) / 2);
  const [low, high] = box.y;
  const found: number[] = [];
  lines.forEach((line, index) => {
    let before = Number.NaN;
    for (let i = first; i <= last; i++) {
      const value = line[i] ?? Number.NaN;
      // Inside, or from one side of the box to the other between two points.
      if (
        (value >= low && value <= high) ||
        (before < low && value > high) ||
        (before > high && value < low)
      ) {
        found.push(index);
        return;
      }
      before = value;
    }
  });
  return found;
}

/** A local maximum of a spectrum. */
export interface Peak {
  /** Index into the x and y arrays. */
  index: number;
  x: number;
  y: number;
}

/**
 * The local maxima `y[i] > y[i-1] && y[i] >= y[i+1]` inside `min … max` (x units), highest first
 * where `minSpacing` (x units) forces a distance between two labels: a peak is kept only when no
 * higher kept peak lies closer than that. The result is sorted by x.
 */
export function findPeaks(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  options: { min?: number; max?: number; minSpacing?: number } = {},
): Peak[] {
  const { min = -Infinity, max = Infinity, minSpacing = 0 } = options;
  const found: Peak[] = [];
  for (let i = 1; i < y.length - 1; i++) {
    const value = y[i];
    const before = y[i - 1];
    const after = y[i + 1];
    const at = x[i];
    if (value === undefined || before === undefined || after === undefined || at === undefined) {
      continue;
    }
    if (!Number.isFinite(value) || !Number.isFinite(before) || !Number.isFinite(after)) continue;
    if (at < min || at > max) continue;
    if (value > before && value >= after) found.push({ index: i, x: at, y: value });
  }
  if (minSpacing <= 0) return found;
  const kept: Peak[] = [];
  for (const peak of [...found].sort((a, b) => b.y - a.y)) {
    if (kept.every((other) => Math.abs(other.x - peak.x) >= minSpacing)) kept.push(peak);
  }
  return kept.sort((a, b) => a.x - b.x);
}

/** One variable (non-spectral) column of a `view=table` preview. */
export interface VariableColumn {
  name: string;
  kind: "categorical" | "continuous";
  /** One value per table row; `undefined` where the value is missing. */
  values: (number | string | undefined)[];
  /** Categorical: the labels in the order they first appear. Continuous: empty. */
  categories: string[];
  /** The finite range of a numeric column (`NaN` for strings, booleans and empty columns). */
  min: number;
  max: number;
}

/** Columns that name a row, not a variable. */
const ROW_COLUMNS = new Set(["sample_id", "row_index"]);

/**
 * The engine names one column per axis point by that value as a float (`"1100.0"`), so a column
 * whose name parses as a finite number is a spectral axis point, not a variable.
 */
function isAxisColumn(name: string): boolean {
  const text = name.trim();
  return text !== "" && Number.isFinite(Number(text));
}

function toVariable(column: DecodedColumn): VariableColumn {
  if (column.kind === "number") {
    const values = Array.from(column.values, (value) =>
      Number.isFinite(value) ? value : undefined,
    );
    const finite = values.filter((value): value is number => value !== undefined);
    // Not `Math.min(...finite)`: a long column has more values than a call takes arguments.
    const [min, max] = valueRange([finite]) ?? [Number.NaN, Number.NaN];
    if (new Set(finite).size <= MAX_CATEGORIES) {
      const categories: string[] = [];
      for (const value of finite) {
        const label = String(value);
        if (!categories.includes(label)) categories.push(label);
      }
      return { name: column.name, kind: "categorical", values, categories, min, max };
    }
    return { name: column.name, kind: "continuous", values, categories: [], min, max };
  }
  // Strings and booleans are categories; an empty string is a missing value.
  const values = column.values.map((value) => {
    const label = String(value);
    return label === "" ? undefined : label;
  });
  const categories: string[] = [];
  for (const value of values) {
    if (value !== undefined && !categories.includes(value)) categories.push(value);
  }
  return {
    name: column.name,
    kind: "categorical",
    values,
    categories,
    min: Number.NaN,
    max: Number.NaN,
  };
}

/** The variable columns of a table preview: everything but the row columns and the spectral axis. */
export function variableColumns(table: DecodedTable): VariableColumn[] {
  return table.columns
    .filter((column) => !ROW_COLUMNS.has(column.name) && !isAxisColumn(column.name))
    .map(toVariable);
}

/** What a table preview says about the rows of a result. */
export interface RowMeta {
  /** The result row of each table row (the `row_index` column, or its position). */
  rows: number[];
  /** `sample_id` of each table row, when the table has that column. */
  sampleIds: string[] | undefined;
  variables: VariableColumn[];
}

/** Read the row columns and the variables of a `view=table` preview. */
export function rowMeta(table: DecodedTable): RowMeta {
  const rowIndex = table.columns.find((column) => column.name === "row_index");
  const sampleIds = table.columns.find((column) => column.name === "sample_id");
  return {
    rows:
      rowIndex?.kind === "number"
        ? Array.from(rowIndex.values, (value) => (Number.isFinite(value) ? value : -1))
        : Array.from({ length: table.numRows }, (_, i) => i),
    sampleIds: sampleIds?.kind === "string" ? [...sampleIds.values] : undefined,
    variables: variableColumns(table),
  };
}

/** The table position of each result row; a row the table does not hold is absent. */
export function rowLookup(meta: RowMeta): Map<number, number> {
  const lookup = new Map<number, number>();
  meta.rows.forEach((row, at) => {
    if (row >= 0 && !lookup.has(row)) lookup.set(row, at);
  });
  return lookup;
}

/** One entry of a categorical legend: never colour alone (UI_GUIDE §0 C6). */
export interface ColourLegendEntry {
  label: string;
  colour: string;
}

/** The colour of every table row for one variable, and what its legend shows. */
export interface ColourMap {
  kind: "categorical" | "continuous";
  /** The colour of each table row; `undefined` where the value is missing. */
  colours: (string | undefined)[];
  /** Categorical: label and colour in the order the labels first appear. Continuous: empty. */
  legend: ColourLegendEntry[];
  /** Continuous: the finite range of the ramp. Categorical: `NaN`. */
  min: number;
  max: number;
}

/** Colours of a variable column: ≤ 8 classes categorical, more continuous (respects chosen palette). */
export function colourMap(column: VariableColumn, palette?: PaletteName): ColourMap {
  const chosen = palette ?? defaultPaletteForKind(column.kind);
  if (column.kind === "categorical") {
    const legend = column.categories.map((label, index) => ({
      label,
      colour: categoricalColour(index, chosen, column.categories.length),
    }));
    const colours = column.values.map((value) => {
      if (value === undefined) return undefined;
      return legend[column.categories.indexOf(String(value))]?.colour;
    });
    return { kind: "categorical", colours, legend, min: Number.NaN, max: Number.NaN };
  }
  const colours = column.values.map((value) =>
    typeof value === "number" ? continuousColour(value, column.min, column.max, chosen) : undefined,
  );
  return { kind: "continuous", colours, legend: [], min: column.min, max: column.max };
}

/**
 * The `rows` query string of a selection (DATA_MODEL.md §2.8): sorted, each row once, runs of
 * neighbours as `first-last` — `"0,3,10-19"`.
 */
export function compactRows(rows: Iterable<number>): string {
  const sorted = [...new Set(rows)]
    .filter((row) => Number.isInteger(row) && row >= 0)
    .sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let last = i;
    while (last + 1 < sorted.length && sorted[last + 1] === (sorted[last] ?? 0) + 1) last += 1;
    const first = sorted[i] ?? 0;
    parts.push(i === last ? String(first) : `${String(first)}-${String(sorted[last] ?? first)}`);
    i = last + 1;
  }
  return parts.join(",");
}
