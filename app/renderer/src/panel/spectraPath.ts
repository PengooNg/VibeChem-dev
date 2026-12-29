// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/spectraPath.ts — SVG path data for a few spectra (small previews only; the
// full viewer is plots/SpectraViewer.tsx).

export type Signal = readonly (number | null)[];
export interface Extent {
  min: number;
  max: number;
}

/** The spectrum positions are picked on: the axis, and one signal value per point when known. */
export interface SpectrumGuide {
  axis: readonly number[];
  signal: Signal;
  unit: string;
  /** Drawn from fewer points than the data have: nothing can be counted on it. */
  thinned?: boolean;
}

/** Lowest and highest finite value, or `null` when there is none. */
export function extentOf(rows: readonly Signal[]): Extent | null {
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    for (const v of row) {
      if (v === null || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return min <= max ? { min, max } : null;
}

/**
 * One path with a line per row over `axis`, filling `box`; a missing value breaks the line.
 * `inverted` draws the high end of the axis on the left.
 */
export function linePath(
  axis: readonly number[],
  rows: readonly Signal[],
  box: { width: number; height: number },
  inverted: boolean,
  y: Extent | null = extentOf(rows),
): string {
  const x = extentOf([axis]);
  if (x === null || y === null) return "";
  const xSpan = x.max - x.min || 1;
  const ySpan = y.max - y.min || 1;
  const parts: string[] = [];
  for (const row of rows) {
    let pen = "M";
    axis.forEach((at, i) => {
      const v = row[i];
      if (v === null || v === undefined || !Number.isFinite(v)) {
        pen = "M";
        return;
      }
      const share = (at - x.min) / xSpan;
      const px = (inverted ? 1 - share : share) * box.width;
      const py = box.height - ((v - y.min) / ySpan) * box.height;
      parts.push(`${pen}${px.toFixed(1)} ${py.toFixed(1)}`);
      pen = "L";
    });
  }
  return parts.join("");
}

/** At most `limit` rows, evenly spread over all of them. */
export function sampleRows<T>(rows: readonly T[], limit: number): readonly T[] {
  if (rows.length <= limit) return rows;
  return Array.from({ length: limit }, (_, i) => rows[Math.floor((i * rows.length) / limit)] as T);
}
