// SPDX-License-Identifier: GPL-3.0-or-later
// Tracing many lines on one x axis: gaps, reduction to pixel columns, and the lookups (Stage 8.1).
import { describe, expect, it } from "vitest";

import {
  closestIndex,
  indexRange,
  linear,
  type PathSink,
  traceLine,
  tracePlan,
  valueRange,
} from "./lineTrace";

function record() {
  const points: [string, number, number][] = [];
  const sink: PathSink = {
    moveTo: (x, y) => points.push(["M", x, y]),
    lineTo: (x, y) => points.push(["L", x, y]),
  };
  return { points, sink };
}
const same = linear(0, 1, 0, 1);

describe("traceLine", () => {
  it("draws every point when there is room, and breaks at a missing value", () => {
    const { points, sink } = record();
    traceLine(sink, [1, 2, Number.NaN, 4, 5], tracePlan([0, 1, 2, 3, 4], 0, 4, same), same);
    expect(points).toEqual([
      ["M", 0, 1],
      ["L", 1, 2],
      ["M", 3, 4],
      ["L", 4, 5],
    ]);
  });

  it("shows a value between two missing ones as a short dash", () => {
    const { points, sink } = record();
    const y = [1, Number.NaN, 3, Number.NaN];
    traceLine(sink, y, tracePlan([0, 1, 2, 3], 0, 3, same), same);
    expect(points.slice(-2)).toEqual([
      ["M", 0, 3],
      ["L", 4, 3],
    ]);
  });

  it("keeps the lowest and highest value of each pixel column, in their order", () => {
    // 1,000 points on 10 pixels, with one narrow peak and one narrow dip.
    const x = Float32Array.from({ length: 1000 }, (_, i) => i);
    const y = new Float32Array(1000).fill(1);
    y[437] = 9;
    y[452] = -5;
    const { points, sink } = record();
    traceLine(sink, y, tracePlan(x, 0, 999, linear(0, 1000, 0, 10)), same);
    expect(points.length).toBeLessThanOrEqual(20);
    const values = points.map(([, , at]) => at);
    expect(values.indexOf(9)).toBeGreaterThan(0);
    expect(values.indexOf(-5)).toBe(values.indexOf(9) + 1);
    // The peak stays where it is, not at the edge of its column.
    expect(points[values.indexOf(9)]?.[1]).toBeCloseTo(4.37, 5);
  });

  it("starts at any point and works on a reversed axis", () => {
    const { points, sink } = record();
    traceLine(sink, [1, 2, 3, 4], tracePlan([10, 20, 30, 40], 1, 2, linear(10, 40, 30, 0)), same);
    expect(points).toEqual([
      ["M", 20, 2],
      ["L", 10, 3],
    ]);
  });
});

describe("lookups on an ascending axis", () => {
  const x = [1, 2, 4, 8];
  it("finds the closest point", () => {
    expect([0, 2.9, 3.1, 100].map((at) => closestIndex(x, at))).toEqual([0, 1, 2, 3]);
    expect(closestIndex([], 1)).toBe(-1);
  });

  it("finds the points inside a range", () => {
    expect(indexRange(x, 1.5, 5)).toEqual([1, 2]);
    expect(indexRange(x, 0, 100)).toEqual([0, 3]);
    const [first, last] = indexRange(x, 5, 6);
    expect(first).toBeGreaterThan(last);
    expect(indexRange([], 0, 1)).toEqual([0, -1]);
  });

  it("finds the range of the values, without missing ones", () => {
    expect(valueRange([[1, Number.NaN, 5], [-2]])).toEqual([-2, 5]);
    expect(valueRange([[1, 2, 5]], 0, 1)).toEqual([1, 2]);
    expect(valueRange([[Number.NaN]])).toBeNull();
  });
});
