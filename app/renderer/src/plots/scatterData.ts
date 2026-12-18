// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/scatterData.ts — pure scatter-plot data preparation and 2D nearest-point
// lookup (T6.00b). Kept separate from `scatterChart.ts` so unit tests run without uPlot/canvas.
import type { Predictions } from "@/api/client";

export type ScatterKind = "pred_vs_meas" | "residuals";

/** One cross-validated prediction point mapped into plot coordinates. */
export interface ScatterPoint {
  index: number;
  sampleId: string;
  repeat: number;
  measured: number;
  predicted: number;
  residual: number;
  x: number;
  y: number;
}

export interface ScatterSeries {
  x: Float64Array;
  y: Float64Array;
  points: ScatterPoint[];
  xRange: [number, number];
  yRange: [number, number];
  hasRepeats: boolean;
}

const HIT_RADIUS_PX = 24;

function paddedRange(min: number, max: number, frac: number): [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const span = max - min;
  const pad = span > 0 ? span * frac : Math.max(Math.abs(min) * 0.1, 1);
  return [min - pad, max + pad];
}

/**
 * Sort finite points by ascending x (uPlot aligned-series requirement) and compute padded
 * axis ranges. For `pred_vs_meas` both axes share one range so the 1:1 line runs corner-to-corner;
 * for `residuals` the y range always includes 0 so the zero-error line is visible.
 */
export function buildScatterSeries(
  kind: ScatterKind,
  sampleIds: readonly string[],
  repeats: readonly number[],
  column: Predictions["columns"][number],
): ScatterSeries {
  const raw: ScatterPoint[] = [];
  const n = Math.min(
    sampleIds.length,
    repeats.length,
    column.measured.length,
    column.predicted.length,
    column.residual.length,
  );
  let firstRepeat: number | undefined;
  let hasRepeats = false;
  for (let i = 0; i < n; i++) {
    const measured = column.measured[i] ?? Number.NaN;
    const predicted = column.predicted[i] ?? Number.NaN;
    const residual = column.residual[i] ?? Number.NaN;
    const x = kind === "pred_vs_meas" ? measured : predicted;
    const y = kind === "pred_vs_meas" ? predicted : residual;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const repeat = repeats[i] ?? 0;
    if (firstRepeat === undefined) firstRepeat = repeat;
    else if (repeat !== firstRepeat) hasRepeats = true;
    raw.push({
      index: i,
      sampleId: sampleIds[i] ?? String(i),
      repeat,
      measured,
      predicted,
      residual,
      x,
      y,
    });
  }
  raw.sort((a, b) => a.x - b.x || a.y - b.y);
  const x = new Float64Array(raw.length);
  const y = new Float64Array(raw.length);
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    const pt = raw[i];
    if (pt === undefined) continue;
    x[i] = pt.x;
    y[i] = pt.y;
    if (pt.x < xMin) xMin = pt.x;
    if (pt.x > xMax) xMax = pt.x;
    if (pt.y < yMin) yMin = pt.y;
    if (pt.y > yMax) yMax = pt.y;
  }
  if (raw.length === 0) {
    return { x, y, points: raw, xRange: [0, 1], yRange: [0, 1], hasRepeats: false };
  }
  if (kind === "pred_vs_meas") {
    const shared = paddedRange(Math.min(xMin, yMin), Math.max(xMax, yMax), 0.06);
    return { x, y, points: raw, xRange: shared, yRange: shared, hasRepeats };
  }
  return {
    x,
    y,
    points: raw,
    xRange: paddedRange(xMin, xMax, 0.06),
    yRange: paddedRange(Math.min(0, yMin), Math.max(0, yMax), 0.1),
    hasRepeats,
  };
}

/** Find the index in `x`/`y` closest to `(cursorLeft, cursorTop)` within `maxDistPx`, or -1. */
export function nearestPointIndex(
  x: Float64Array,
  y: Float64Array,
  xToPx: (v: number) => number,
  yToPx: (v: number) => number,
  cursorLeft: number,
  cursorTop: number,
  maxDistPx = HIT_RADIUS_PX,
): number {
  let best = -1;
  let bestSq = maxDistPx * maxDistPx;
  for (let i = 0; i < x.length; i++) {
    const xv = x[i];
    const yv = y[i];
    if (xv === undefined || yv === undefined) continue;
    const dx = xToPx(xv) - cursorLeft;
    const dy = yToPx(yv) - cursorTop;
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestSq) {
      bestSq = distSq;
      best = i;
    }
  }
  return best;
}
