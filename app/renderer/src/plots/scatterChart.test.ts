// SPDX-License-Identifier: GPL-3.0-or-later
// Pure scatter-series preparation and 2D nearest-point lookup (T6.00b).
import { describe, expect, it } from "vitest";

import { buildScatterSeries, nearestPointIndex } from "./scatterData";

const COL = {
  name: "octane",
  measured: Float64Array.from([90.0, 84.0, 88.0, Number.NaN]),
  predicted: Float64Array.from([89.5, 85.0, 88.2, 87.0]),
  residual: Float64Array.from([-0.5, 1.0, 0.2, Number.NaN]),
};

describe("buildScatterSeries", () => {
  it("sorts pred_vs_meas by measured value, drops non-finite points, and shares x/y range for the 1:1 line", () => {
    const s = buildScatterSeries("pred_vs_meas", ["s0", "s1", "s2", "s3"], [0, 0, 0, 0], COL);
    expect(s.points.map((p) => p.sampleId)).toEqual(["s1", "s2", "s0"]);
    expect(Array.from(s.x)).toEqual([84.0, 88.0, 90.0]);
    expect(Array.from(s.y)).toEqual([85.0, 88.2, 89.5]);
    expect(s.xRange).toEqual(s.yRange);
    expect(s.xRange[0]).toBeLessThan(84.0);
    expect(s.xRange[1]).toBeGreaterThan(90.0);
    expect(s.hasRepeats).toBe(false);
  });

  it("sorts residuals by predicted value and keeps 0 inside yRange even when all residuals share a sign", () => {
    const positiveOnly = {
      name: "octane",
      measured: Float64Array.from([10.0, 12.0]),
      predicted: Float64Array.from([13.0, 11.0]),
      residual: Float64Array.from([3.0, 2.0]),
    };
    const s = buildScatterSeries("residuals", ["a", "b"], [0, 1], positiveOnly);
    expect(s.points.map((p) => p.sampleId)).toEqual(["b", "a"]);
    expect(s.yRange[0]).toBeLessThan(0);
    expect(s.yRange[1]).toBeGreaterThan(3.0);
    expect(s.hasRepeats).toBe(true);
  });

  it("handles empty or constant inputs without NaN ranges", () => {
    const empty = buildScatterSeries("pred_vs_meas", [], [], {
      name: "y",
      measured: Float64Array.from([]),
      predicted: Float64Array.from([]),
      residual: Float64Array.from([]),
    });
    expect(empty.points).toHaveLength(0);
    expect(empty.xRange).toEqual([0, 1]);

    const constant = buildScatterSeries("residuals", ["a", "b"], [0, 0], {
      name: "y",
      measured: Float64Array.from([5.0, 5.0]),
      predicted: Float64Array.from([5.0, 5.0]),
      residual: Float64Array.from([0.0, 0.0]),
    });
    expect(constant.xRange[0]).toBeLessThan(5.0);
    expect(constant.xRange[1]).toBeGreaterThan(5.0);
    expect(constant.yRange[0]).toBeLessThan(0);
    expect(constant.yRange[1]).toBeGreaterThan(0);
  });
});

describe("nearestPointIndex", () => {
  it("picks the nearest point in 2D pixel space even when x values coincide", () => {
    const x = Float64Array.from([50, 50, 100]);
    const y = Float64Array.from([20, 80, 50]);
    const id = (v: number) => v;
    expect(nearestPointIndex(x, y, id, id, 52, 78, 24)).toBe(1);
    expect(nearestPointIndex(x, y, id, id, 48, 22, 24)).toBe(0);
    expect(nearestPointIndex(x, y, id, id, 200, 200, 24)).toBe(-1);
  });
});
