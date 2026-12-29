// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/geometry.ts — the drawing box of the SVG viewers and paths inside it.

export const WIDTH = 1000;
export const HEIGHT = 500;

export type Range = readonly [number, number];

/** `value` as a share of `range`, 0–1 inside it; the middle of an empty range. */
const share = (value: number, [min, max]: Range) =>
  max === min ? 0.5 : (value - min) / (max - min);

export const toX = (value: number, range: Range, inverted = false) =>
  (inverted ? 1 - share(value, range) : share(value, range)) * WIDTH;
export const toY = (value: number, range: Range) => (1 - share(value, range)) * HEIGHT;

/** The finite extent of several lines; `null` when nothing is finite. */
export function extent(lines: readonly ArrayLike<number>[]): Range | null {
  let min = Infinity;
  let max = -Infinity;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const value = line[i] ?? Number.NaN;
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return min <= max ? [min, max] : null;
}

/** One SVG path through the points; a missing value breaks the line. */
export function linePath(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  xRange: Range,
  yRange: Range,
  inverted: boolean,
): string {
  let path = "";
  let pen = "M";
  let run = 0;
  /** A value between two missing ones has no line: a short dash shows it. */
  const end = () => {
    if (run === 1) path += "m-3 0h6";
    run = 0;
  };
  for (let i = 0; i < x.length; i++) {
    const [xi, yi] = [x[i] ?? Number.NaN, y[i] ?? Number.NaN];
    if (!Number.isFinite(xi) || !Number.isFinite(yi)) {
      pen = "M";
      end();
      continue;
    }
    run += 1;
    path += `${pen}${toX(xi, xRange, inverted).toFixed(1)} ${toY(yi, yRange).toFixed(1)}`;
    pen = "L";
  }
  end();
  return path;
}

/** Index of the finite value closest to `target`, or -1. */
export function nearest(values: ArrayLike<number>, target: number): number {
  let best = -1;
  let distance = Infinity;
  for (let i = 0; i < values.length; i++) {
    const away = Math.abs((values[i] ?? Number.NaN) - target);
    if (away < distance) {
      distance = away;
      best = i;
    }
  }
  return best;
}
