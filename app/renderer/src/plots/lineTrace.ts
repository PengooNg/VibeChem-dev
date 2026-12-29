// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/lineTrace.ts — fast line drawing for plots with thousands of spectra on one x
// axis: the x pixels are computed once for all lines, and points that share a pixel column are reduced
// to their lowest and highest value, so no peak is lost. No uPlot and no DOM.

/** What a line is traced into: a `Path2D`, a canvas context or a test double. */
export interface PathSink {
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
}

/** `pixel = value * scale + offset`. */
export interface Linear {
  scale: number;
  offset: number;
}

/** Linear map that puts `from` at pixel `fromPx` and `to` at pixel `toPx`. */
export function linear(from: number, to: number, fromPx: number, toPx: number): Linear {
  const scale = to === from ? 0 : (toPx - fromPx) / (to - from);
  return { scale, offset: fromPx - from * scale };
}

/** The x side of a drawing, shared by every line on the same x values. */
export interface TracePlan {
  /** Index of the first point drawn. */
  first: number;
  /** Pixel of each drawn point. */
  px: Float32Array;
  /** Start of each column in `px` and the end of the last one; without it every point is drawn. */
  columns: Uint32Array | undefined;
}

/** Plan the points `first … last` (inclusive) of `x` in columns of `columnWidth` pixels. */
export function tracePlan(
  x: ArrayLike<number>,
  first: number,
  last: number,
  toX: Linear,
  columnWidth = 1,
): TracePlan {
  const count = Math.max(0, last - first + 1);
  const px = new Float32Array(count);
  const starts = new Uint32Array(count + 1);
  let columns = 0;
  let column = Number.NaN;
  for (let i = 0; i < count; i++) {
    const at = (x[first + i] ?? Number.NaN) * toX.scale + toX.offset;
    px[i] = at;
    const next = Math.floor(at / columnWidth);
    if (next !== column) {
      starts[columns] = i;
      columns += 1;
      column = next;
    }
  }
  starts[columns] = count;
  // Two points per column are drawn, so fewer than that is not worth reducing.
  return {
    first,
    px,
    columns: columns * 2 < count ? starts.subarray(0, columns + 1) : undefined,
  };
}

/** Half the dash that shows a value between two missing ones, in canvas pixels. */
const LONE = 2;

/** Trace one line; it breaks at a missing value. */
export function traceLine(
  sink: PathSink,
  y: ArrayLike<number>,
  { first, px, columns }: TracePlan,
  toY: Linear,
): void {
  const { scale, offset } = toY;
  let pen = false;
  let run = 0;
  let last: [number, number] = [0, 0];
  const point = (i: number, value: number): void => {
    last = [px[i] ?? 0, value * scale + offset];
    if (pen) sink.lineTo(...last);
    else sink.moveTo(...last);
    pen = true;
    run += 1;
  };
  const lift = (): void => {
    if (run === 1) {
      sink.moveTo(last[0] - LONE, last[1]);
      sink.lineTo(last[0] + LONE, last[1]);
    }
    pen = false;
    run = 0;
  };
  if (columns === undefined) {
    for (let i = 0; i < px.length; i++) {
      const value = y[first + i];
      if (value === undefined || !Number.isFinite(value)) lift();
      else point(i, value);
    }
    lift();
    return;
  }
  for (let c = 0; c + 1 < columns.length; c++) {
    const end = columns[c + 1] ?? 0;
    let lowAt = -1;
    let highAt = -1;
    let low = Infinity;
    let high = -Infinity;
    for (let i = columns[c] ?? 0; i < end; i++) {
      const value = y[first + i];
      if (value === undefined || !Number.isFinite(value)) continue;
      if (value < low) {
        low = value;
        lowAt = i;
      }
      if (value > high) {
        high = value;
        highAt = i;
      }
    }
    if (lowAt < 0) lift();
    else if (lowAt === highAt) point(lowAt, low);
    else if (lowAt < highAt) {
      point(lowAt, low);
      point(highAt, high);
    } else {
      point(highAt, high);
      point(lowAt, low);
    }
  }
  lift();
}

/** Index of the value of ascending `x` that is closest to `value`; −1 when `x` is empty. */
export function closestIndex(x: ArrayLike<number>, value: number): number {
  let low = 0;
  let high = x.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((x[middle] ?? 0) <= value) low = middle;
    else high = middle;
  }
  if (high < 0) return -1;
  return Math.abs((x[high] ?? 0) - value) < Math.abs((x[low] ?? 0) - value) ? high : low;
}

/** The first and last index of ascending `x` inside `min … max`; `first > last` when none is. */
export function indexRange(x: ArrayLike<number>, min: number, max: number): [number, number] {
  let first = closestIndex(x, min);
  let last = closestIndex(x, max);
  if (first < 0) return [0, -1];
  if ((x[first] ?? 0) < min) first += 1;
  if ((x[last] ?? 0) > max) last -= 1;
  return [first, last];
}

/** The lowest and highest finite value of `lines` from index `first` to `last`, or `null`. */
export function valueRange(
  lines: readonly ArrayLike<number>[],
  first = 0,
  last = Infinity,
): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const line of lines) {
    const end = Math.min(last, line.length - 1);
    for (let i = first; i <= end; i++) {
      const value = line[i] ?? Number.NaN;
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return min <= max ? [min, max] : null;
}
