// SPDX-License-Identifier: GPL-3.0-or-later
import { performance } from "node:perf_hooks";

import { describe, expect, it } from "vitest";

import type { DecodedTable } from "@/api/client";

import {
  boxViolin,
  buildXYSeries,
  dendrogramGeometry,
  downsampleMatrix,
  gaussianKde,
  histogramKde,
  meanSdByGroup,
  scaleBiplot,
} from "./explorationData";

const table = (columns: DecodedTable["columns"], numRows: number): DecodedTable => ({
  numRows,
  columns,
});

describe("exploration statistics", () => {
  it("computes quartiles, observed 1.5×IQR whiskers, outliers and a normalised violin", () => {
    const [box] = boxViolin([
      { label: "group A", values: Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]) },
    ]);
    expect(box).toBeDefined();
    expect(box?.q1).toBeCloseTo(3.25, 12);
    expect(box?.median).toBeCloseTo(5.5, 12);
    expect(box?.q3).toBeCloseTo(7.75, 12);
    expect(box?.lower).toBe(1);
    expect(box?.upper).toBe(9);
    expect(Array.from(box?.outliers ?? [])).toEqual([100]);
    expect(box?.violin.y.length).toBe(80);
    const y = box?.violin.y ?? new Float64Array();
    const x = box?.violin.x ?? new Float64Array();
    let area = 0;
    for (let i = 1; i < y.length; i++) {
      area += ((y[i] ?? 0) + (y[i - 1] ?? 0)) * 0.5 * ((x[i] ?? 0) - (x[i - 1] ?? 0));
    }
    expect(area).toBeCloseTo(1, 1);
  });

  it("integrates a Gaussian KDE to one and handles a constant sample", () => {
    const kde = gaussianKde(Float64Array.from([0, 1, 2, 3, 4]), 101);
    expect(kde.bandwidth).toBeGreaterThan(0);
    let area = 0;
    for (let i = 1; i < kde.x.length; i++) {
      area +=
        ((kde.y[i] ?? 0) + (kde.y[i - 1] ?? 0)) * 0.5 * ((kde.x[i] ?? 0) - (kde.x[i - 1] ?? 0));
    }
    expect(area).toBeGreaterThan(0.95);
    expect(area).toBeLessThan(1.05);

    const constant = gaussianKde(Float64Array.from([2, 2, 2]), 21);
    expect(constant.x[0]).toBeLessThan(2);
    expect(constant.x[20]).toBeGreaterThan(2);
    expect(Array.from(constant.y).every(Number.isFinite)).toBe(true);
  });

  it("uses Freedman–Diaconis bins, clamps to five, and density-scales the histogram", () => {
    const histogram = histogramKde(Float64Array.from([0, 1, 2, 3]));
    expect(histogram.counts.length).toBe(5);
    expect(Array.from(histogram.counts)).toEqual([1, 1, 0, 1, 1]);
    expect(histogram.edges[0]).toBe(0);
    expect(histogram.edges[5]).toBe(3);
    let area = 0;
    for (let i = 0; i < histogram.counts.length; i++) {
      area +=
        (histogram.density[i] ?? 0) * ((histogram.edges[i + 1] ?? 0) - (histogram.edges[i] ?? 0));
    }
    expect(area).toBeCloseTo(1, 12);
    expect(histogram.kde.x.length).toBe(160);

    const many = histogramKde(Float64Array.from({ length: 2000 }, (_, i) => i));
    expect(many.counts.length).toBeLessThanOrEqual(60);
    expect(many.counts.length).toBeGreaterThanOrEqual(5);
  });

  it("sorts finite XY pairs, keeps sample IDs and diagnostic fields, and encodes colour", () => {
    const source = table(
      [
        { name: "sample_id", kind: "string", values: ["a", "b", "c", "d"] },
        { name: "x", kind: "number", values: Float64Array.from([3, 1, 2, Number.NaN]) },
        { name: "y", kind: "number", values: Float64Array.from([30, 10, 20, 40]) },
        { name: "t2", kind: "number", values: Float64Array.from([3.3, 1.1, 2.2, 4.4]) },
        { name: "q", kind: "number", values: Float64Array.from([0.3, 0.1, 0.2, 0.4]) },
        { name: "class", kind: "string", values: ["B", "A", "A", "B"] },
      ],
      4,
    );
    const series = buildXYSeries(source, "x", "y", "class");
    expect(Array.from(series.x)).toEqual([1, 2, 3]);
    expect(series.points.map((point) => point.sampleId)).toEqual(["b", "c", "a"]);
    expect(series.points.map((point) => point.t2)).toEqual([1.1, 2.2, 3.3]);
    expect(series.points.map((point) => point.q)).toEqual([0.1, 0.2, 0.3]);
    expect(series.points.map((point) => point.colour)).toEqual([0, 0, 1]);
    expect(series.colour?.categories).toEqual(["A", "B"]);
    expect(series.xRange[0]).toBeLessThan(1);
    expect(series.yRange[1]).toBeGreaterThan(30);
  });

  it("computes category means, sample SD and counts", () => {
    const source = table(
      [
        { name: "group", kind: "string", values: ["a", "a", "b", "b"] },
        { name: "value", kind: "number", values: Float64Array.from([1, 3, 10, 14]) },
      ],
      4,
    );
    const bars = meanSdByGroup(source, "group", "value");
    expect(bars.map((bar) => bar.label)).toEqual(["a", "b"]);
    expect(bars.map((bar) => bar.mean)).toEqual([2, 12]);
    expect(bars[0]?.sd).toBeCloseTo(Math.sqrt(2), 12);
    expect(bars[1]?.sd).toBeCloseTo(Math.sqrt(8), 12);
    expect(bars.map((bar) => bar.count)).toEqual([2, 2]);

    const counts = meanSdByGroup(source, "group", null);
    expect(counts.map((bar) => bar.mean)).toEqual([2, 2]);
    expect(counts.every((bar) => bar.sd === 0)).toBe(true);
  });

  it("selects top loading vectors by norm and preserves their direction with one scale", () => {
    const biplot = scaleBiplot(
      Float64Array.from([-10, 0, 10]),
      Float64Array.from([-20, 0, 20]),
      Float64Array.from([3, 0.1]),
      Float64Array.from([4, 0.1]),
      ["400", "500"],
      1,
    );
    expect(biplot.vectors).toHaveLength(1);
    expect(biplot.vectors[0]?.label).toBe("400");
    expect(biplot.scale).toBeCloseTo((0.8 * 10) / 3, 12);
    expect(biplot.vectors[0]?.x).toBeCloseTo(8, 12);
    expect(biplot.vectors[0]?.y).toBeCloseTo((0.8 * 10 * 4) / 3, 12);
  });
});

describe("exploration layout and performance", () => {
  it("averages matrix bins while downsampling both dimensions", () => {
    const result = downsampleMatrix(
      Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
      4,
      4,
      2,
      2,
    );
    expect(result.rows).toBe(2);
    expect(result.cols).toBe(2);
    expect(Array.from(result.values)).toEqual([3.5, 5.5, 11.5, 13.5]);
  });

  it("lays out merge joins and propagates cluster labels and sizes", () => {
    const result = dendrogramGeometry(
      [
        { mergeId: 3, left: 0, right: 1, distance: 1, rangeStart: 0, rangeEnd: 1 },
        { mergeId: 4, left: 3, right: 2, distance: 2, rangeStart: 0, rangeEnd: 2 },
      ],
      [
        { sampleId: "a", cluster: "1", leafOrder: 0 },
        { sampleId: "b", cluster: "1", leafOrder: 1 },
        { sampleId: "c", cluster: "2", leafOrder: 2 },
      ],
    );
    expect(result.leaves.map((leaf) => [leaf.sampleId, leaf.x])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);
    expect(result.nodes.get(3)?.x).toBe(0.5);
    expect(result.nodes.get(3)?.cluster).toBe("1");
    expect(result.nodes.get(4)?.x).toBe(1.25);
    expect(result.nodes.get(4)?.size).toBe(3);
    expect(result.nodes.get(4)?.cluster).toBeNull();
    expect(result.segments).toHaveLength(6);
    expect(result.maxDistance).toBe(2);
  });

  it("prepares 2,000 rows in well under 500 ms", () => {
    const values = Float64Array.from({ length: 2000 }, (_, i) => Math.sin(i / 17) * 20 + i / 100);
    const source = table(
      [
        {
          name: "sample_id",
          kind: "string",
          values: Array.from({ length: 2000 }, (_, i) => `sample-${i}`),
        },
        { name: "x", kind: "number", values },
        { name: "y", kind: "number", values: values.map((v) => v * v) },
      ],
      2000,
    );
    const matrix = new Float64Array(2000 * 8);
    for (let i = 0; i < matrix.length; i++) matrix[i] = Math.sin(i / 31);

    const started = performance.now();
    const xy = buildXYSeries(source, "x", "y");
    const histogram = histogramKde(values);
    const boxes = boxViolin([{ label: "all", values }]);
    const raster = downsampleMatrix(matrix, 2000, 8, 200, 200);
    const elapsed = performance.now() - started;

    expect(xy.points).toHaveLength(2000);
    expect(histogram.counts.reduce((sum, count) => sum + count, 0)).toBe(2000);
    expect(boxes[0]?.violin.x.length).toBe(80);
    expect(raster.values.length).toBe(1600);
    expect(elapsed).toBeLessThan(500);
  });
});
