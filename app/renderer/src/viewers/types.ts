// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/types.ts — what the shared result viewers draw (plan_phase7.md §9): one data
// shape per kind of result, free of engine types, so the drawer, the Block panel (live preview) and
// the pop-out windows feed the same viewers.
import type { FigureData } from "./figure";

export interface NumberItem {
  id: string;
  label: string;
  /** `null` = cannot be computed. */
  value: number | string | null;
  unit?: string;
  /** It answers the question of the user, so it is shown first and large. */
  lead?: boolean;
}

export interface NumberSet {
  items: readonly NumberItem[];
  /** What the leading numbers mean, in one plain sentence. */
  note?: string | undefined;
}

export interface NumbersData extends NumberSet {
  /** The same numbers per part of the result (e.g. per Y column); the user picks one. */
  variants?: readonly ({ label: string } & NumberSet)[];
  /** The numbers may not be those of the pipeline as it is now. */
  stale?: boolean;
}

export type TableCell = number | string | boolean | null;

export interface TableColumnData {
  id: string;
  label: string;
  unit?: string;
  /** Draw a small histogram of its numbers in the header. */
  histogram?: boolean;
}

export interface TableData {
  columns: readonly TableColumnData[];
  rows: readonly (readonly TableCell[])[];
  /** Rows of the whole result, when `rows` holds only the first ones. */
  totalRows?: number;
}

export interface SpectraPreviewData {
  x: ArrayLike<number>;
  /** The result: one line per spectrum. */
  after: readonly ArrayLike<number>[];
  /** The same spectra before the step (same order as `after`). */
  before?: readonly ArrayLike<number>[];
  /** Axis of `before`, when the step changed the axis (cut, interpolate). */
  beforeX?: ArrayLike<number>;
  /** `after` holds other samples than `before` (averaged, selected): no line has a counterpart. */
  unpaired?: boolean;
  /** ±1 SD around `after[0]`, which is then the mean of `count` spectra. */
  band?: { lo: ArrayLike<number>; hi: ArrayLike<number>; count: number };
  /** Axis unit as the engine names it (`nm`, `cm-1`, `um`, `index`). */
  xUnit: string;
  yLabel: string;
  yUnit?: string;
  sampleIds?: readonly string[];
}

interface PlotLabels {
  title?: string;
  xLabel: string;
  yLabel: string;
}

export interface PlotPoint {
  x: number;
  y: number;
  label?: string;
  group?: string;
}

/** The numbers of a box when `values` is only a part of the data. */
export interface BoxSummary {
  n: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
}

export type PlotSeriesData = PlotLabels &
  (
    | {
        plot: "box";
        groups: readonly { label: string; values: ArrayLike<number>; summary?: BoxSummary }[];
      }
    | { plot: "histogram"; values: ArrayLike<number> }
    | { plot: "bar"; bars: readonly { label: string; value: number }[] }
    | {
        plot: "scatter";
        points: readonly PlotPoint[];
        /** `identity` = the 1:1 line on equal axes; `zero` = the y = 0 line. */
        reference?: "identity" | "zero";
      }
  );

export interface TextData {
  tone: "info" | "good" | "warning" | "error";
  /** The finding in one plain sentence. */
  verdict: string;
  details?: readonly string[];
}

export type ViewerPayload =
  | { kind: "figure"; data: FigureData }
  | { kind: "numbers"; data: NumbersData }
  | { kind: "table"; data: TableData }
  | { kind: "spectra"; data: SpectraPreviewData }
  | { kind: "plot"; data: PlotSeriesData }
  | { kind: "text"; data: TextData };
