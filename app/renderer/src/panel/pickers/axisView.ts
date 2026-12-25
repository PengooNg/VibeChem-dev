// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/axisView.ts — where values lie on the small spectrum, and which
// positions and ranges of it matter. Pure.
import type { Range } from "@/panel/paramUi";
import type { SpectrumGuide } from "@/panel/spectraPath";
import { defaultInvertX, formatValue, unitSymbol } from "@/plots/units";

/** Where values lie on the strip. */
export interface AxisView {
  from: number;
  to: number;
  span: number;
  inverted: boolean;
  /** Symbol of the unit, e.g. `cm⁻¹`; empty when there is none. */
  unit: string;
  clamp: (value: number) => number;
  /** Distance from the left edge, 0–100. */
  percent: (value: number) => number;
  /** The value under a pointer. */
  at: (clientX: number, box: Pick<DOMRect, "left" | "width">) => number;
  text: (value: number) => string;
}

/** `null` when there is nothing to pick on: no data, or one point. */
export function axisView(spectrum: SpectrumGuide | null): AxisView | null {
  const ends = spectrum === null ? [] : [spectrum.axis[0], spectrum.axis.at(-1)];
  const [a, b] = ends;
  if (spectrum === null || a === undefined || b === undefined || a === b) return null;
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const span = to - from;
  const inverted = defaultInvertX(spectrum.unit);
  const unit = unitSymbol(spectrum.unit);
  const clamp = (value: number) => Math.min(to, Math.max(from, value));
  return {
    from,
    to,
    span,
    inverted,
    unit,
    clamp,
    percent: (value) => {
      const share = (clamp(value) - from) / span;
      return (inverted ? 1 - share : share) * 100;
    },
    at: (clientX, box) => {
      const share = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
      return from + (inverted ? 1 - share : share) * span;
    },
    text: (value) => `${formatValue(value)} ${unit}`.trim(),
  };
}

/** The position of the strongest band; the middle of the axis while no signal is known. */
export function strongestBand({ axis, signal }: SpectrumGuide): number | null {
  const ends = [axis[0], axis.at(-1)];
  let best: number | null = null;
  let top = -Infinity;
  signal.forEach((v, i) => {
    const at = axis[i];
    if (v !== null && v > top && at !== undefined) [top, best] = [v, at];
  });
  if (best !== null) return best;
  return ends[0] === undefined || ends[1] === undefined ? null : (ends[0] + ends[1]) / 2;
}

/** The measured point nearest to `value`; the value itself while only the ends are known. */
export function nearestPoint({ axis, signal }: SpectrumGuide, value: number): number {
  if (signal.length === 0) return value;
  return axis.reduce((near, at) => (Math.abs(at - value) < Math.abs(near - value) ? at : near));
}

/** The first two regions that share a part, counted from 1. */
export function overlapping(ranges: readonly Range[]): [number, number] | null {
  for (let b = 1; b < ranges.length; b++) {
    for (let a = 0; a < b; a++) {
      const [one, two] = [ranges[a], ranges[b]];
      if (one === undefined || two === undefined) continue;
      if (Math.max(one[0], two[0]) < Math.min(one[1], two[1])) return [a + 1, b + 1];
    }
  }
  return null;
}
