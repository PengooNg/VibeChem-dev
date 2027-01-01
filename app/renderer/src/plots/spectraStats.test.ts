// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DecodedTable } from "@/api/client";

import { categoricalColour } from "./palette";
import {
  colourMap,
  compactRows,
  findPeaks,
  groupMeanSd,
  linesInBox,
  meanSd,
  overviewLine,
  rowLookup,
  rowMeta,
  variableColumns,
} from "./spectraStats";

const f64 = (...values: number[]): Float64Array => Float64Array.from(values);

/** Nine rows: two string groups, a 3-class numeric column, a 9-value numeric column, one axis column. */
const table: DecodedTable = {
  numRows: 9,
  columns: [
    {
      name: "sample_id",
      kind: "string",
      values: Array.from({ length: 9 }, (_, i) => `s${String(i)}`),
    },
    {
      name: "group_id",
      kind: "string",
      values: ["A", "B", "A", "B", "A", "B", "A", "B", ""],
    },
    { name: "class", kind: "number", values: f64(0, 1, 2, 0, 1, 2, 0, 1, 2) },
    { name: "temp", kind: "number", values: f64(20, 21, 22, 23, 24, 25, 26, 27, 28) },
    { name: "1100.0", kind: "number", values: f64(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9) },
    { name: "row_index", kind: "number", values: f64(0, 1, 2, 3, 4, 5, 6, 7, 8) },
  ],
};

describe("meanSd", () => {
  it("gives the column-wise mean and the sample SD (ddof = 1)", () => {
    // Independent reference: 2, 4, 4, 4, 5, 5, 7, 9 has mean 5 and sample SD sqrt(32 / 7) = 2.13809…
    const eight = [2, 4, 4, 4, 5, 5, 7, 9].map((value) => f64(value));
    const { mean, sd } = meanSd(eight);
    expect(mean[0]).toBeCloseTo(5, 12);
    expect(sd[0]).toBeCloseTo(Math.sqrt(32 / 7), 12);
  });

  it("leaves non-finite values out, gives sd = 0 to a single value and NaN to none", () => {
    const { mean, sd } = meanSd([f64(1, Number.NaN, Number.NaN), f64(3, 5, Number.NaN)]);
    expect(Array.from(mean)).toEqual([2, 5, Number.NaN]);
    // (1, 3): mean 2, sample SD sqrt(2); (5) alone: 0.
    expect(sd[0]).toBeCloseTo(Math.SQRT2, 12);
    expect(sd[1]).toBe(0);
    expect(Number.isNaN(sd[2] ?? 0)).toBe(true);
  });

  it("has no point at all without spectra", () => {
    expect(meanSd([]).mean).toHaveLength(0);
  });
});

describe("groupMeanSd", () => {
  const lines = [f64(1, 10), f64(3, 20), f64(5, 30)];

  it("gives one mean ± SD per group in the order the groups first appear", () => {
    const groups = groupMeanSd(lines, ["a", "b", "a"]);
    expect(groups.map((group) => group.key)).toEqual(["a", "b"]);
    expect(groups[0]?.lines).toEqual([0, 2]);
    expect(Array.from(groups[0]?.mean ?? [])).toEqual([3, 20]);
    // (1, 5): mean 3, sample SD sqrt(8); (10, 30): mean 20, sample SD sqrt(200).
    expect(groups[0]?.sd[0]).toBeCloseTo(Math.sqrt(8), 12);
    expect(groups[0]?.sd[1]).toBeCloseTo(Math.sqrt(200), 12);
    expect(Array.from(groups[1]?.sd ?? [])).toEqual([0, 0]);
  });

  it("leaves a spectrum without a group out", () => {
    const groups = groupMeanSd(lines, ["a", undefined, "a"]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.lines).toEqual([0, 2]);
  });

  it("is the mean over every spectrum without groups", () => {
    const groups = groupMeanSd(lines);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.key).toBe("");
    expect(groups[0]?.lines).toEqual([0, 1, 2]);
    expect(Array.from(groups[0]?.mean ?? [])).toEqual([3, 20]);
  });
});

describe("findPeaks", () => {
  const x = f64(1, 2, 3, 4, 5);
  const y = f64(0, 1, 0, 2, 0);

  it("finds the local maxima y[i] > y[i-1] && y[i] >= y[i+1]", () => {
    expect(findPeaks(x, y)).toEqual([
      { index: 1, x: 2, y: 1 },
      { index: 3, x: 4, y: 2 },
    ]);
    // A plateau counts once, at its first point.
    expect(findPeaks(f64(1, 2, 3, 4), f64(0, 2, 2, 0))).toEqual([{ index: 1, x: 2, y: 2 }]);
  });

  it("keeps only the peaks inside the visible x range", () => {
    expect(findPeaks(x, y, { min: 3 })).toEqual([{ index: 3, x: 4, y: 2 }]);
    expect(findPeaks(x, y, { min: 2.5, max: 3.5 })).toEqual([]);
  });

  it("keeps the higher peak when two are closer than the minimum spacing", () => {
    expect(findPeaks(x, y, { minSpacing: 3 })).toEqual([{ index: 3, x: 4, y: 2 }]);
    expect(findPeaks(x, y, { minSpacing: 1.5 })).toEqual([
      { index: 1, x: 2, y: 1 },
      { index: 3, x: 4, y: 2 },
    ]);
  });

  it("skips points next to a non-finite value", () => {
    expect(findPeaks(f64(1, 2, 3), f64(0, Number.NaN, 0))).toEqual([]);
  });
});

describe("variableColumns", () => {
  it("leaves out the row columns and the spectral axis columns", () => {
    expect(variableColumns(table).map((column) => column.name)).toEqual([
      "group_id",
      "class",
      "temp",
    ]);
  });

  it("calls a string column categorical and reads an empty string as a missing value", () => {
    const [group] = variableColumns(table);
    expect(group?.kind).toBe("categorical");
    expect(group?.categories).toEqual(["A", "B"]);
    expect(group?.values[8]).toBeUndefined();
  });

  it("calls a numeric column categorical up to 8 distinct values, continuous above", () => {
    const columns = variableColumns(table);
    expect(columns[1]?.kind).toBe("categorical");
    expect(columns[1]?.categories).toEqual(["0", "1", "2"]);
    expect(columns[2]?.kind).toBe("continuous");
    expect(columns[2]?.min).toBe(20);
    expect(columns[2]?.max).toBe(28);
  });

  it("separates categorical and continuous at exactly 8 distinct values", () => {
    const eight: DecodedTable = {
      numRows: 9,
      columns: [{ name: "v", kind: "number", values: f64(1, 2, 3, 4, 5, 6, 7, 8, 8) }],
    };
    expect(variableColumns(eight)[0]?.kind).toBe("categorical");
    const nine: DecodedTable = {
      numRows: 9,
      columns: [{ name: "v", kind: "number", values: f64(1, 2, 3, 4, 5, 6, 7, 8, 9) }],
    };
    expect(variableColumns(nine)[0]?.kind).toBe("continuous");
  });

  it("reads booleans as two categories", () => {
    const flags: DecodedTable = {
      numRows: 2,
      columns: [{ name: "outlier", kind: "boolean", values: [true, false] }],
    };
    expect(variableColumns(flags)[0]?.categories).toEqual(["true", "false"]);
  });
});

describe("rowMeta", () => {
  it("reads the result row and the sample ID of every table row", () => {
    const meta = rowMeta(table);
    expect(meta.rows).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(meta.sampleIds?.[3]).toBe("s3");
    expect(rowLookup(meta).get(3)).toBe(3);
  });

  it("finds the table position of a result row that is not in file order", () => {
    const shuffled: DecodedTable = {
      numRows: 3,
      columns: [{ name: "row_index", kind: "number", values: f64(7, 2, 5) }],
    };
    const lookup = rowLookup(rowMeta(shuffled));
    expect(lookup.get(2)).toBe(1);
    expect(lookup.get(7)).toBe(0);
    expect(lookup.has(1)).toBe(false);
  });

  it("falls back to the table position without a row_index column", () => {
    const plain: DecodedTable = {
      numRows: 2,
      columns: [{ name: "group_id", kind: "string", values: ["A", "B"] }],
    };
    const meta = rowMeta(plain);
    expect(meta.rows).toEqual([0, 1]);
    expect(meta.sampleIds).toBeUndefined();
  });
});

describe("colourMap", () => {
  it("colours the categories of a categorical column and lists them with their labels", () => {
    const [group] = variableColumns(table);
    const map = colourMap(
      group ?? { name: "", kind: "categorical", values: [], categories: [], min: 0, max: 0 },
    );
    expect(map.kind).toBe("categorical");
    expect(map.legend).toEqual([
      { label: "A", colour: categoricalColour(0) },
      { label: "B", colour: categoricalColour(1) },
    ]);
    expect(map.colours.slice(0, 3)).toEqual([
      categoricalColour(0),
      categoricalColour(1),
      categoricalColour(0),
    ]);
    expect(map.colours[8]).toBeUndefined();
  });

  it("maps a continuous column onto the viridis ramp between its minimum and maximum", () => {
    const columns = variableColumns(table);
    const map = colourMap(
      columns[2] ?? { name: "", kind: "continuous", values: [], categories: [], min: 0, max: 0 },
    );
    expect(map.kind).toBe("continuous");
    expect(map.min).toBe(20);
    expect(map.max).toBe(28);
    // The ramp ends (palette.ts): darkest at the minimum, lightest at the maximum.
    expect(map.colours[0]).toBe("rgba(68, 1, 84, 1)");
    expect(map.colours[8]).toBe("rgba(253, 231, 37, 1)");
  });

  it("respects a custom palette for both categorical and continuous columns", () => {
    const columns = variableColumns(table);
    const group = columns[0];
    const temp = columns[2];
    if (group === undefined || temp === undefined) throw new Error("missing columns");

    const catMap = colourMap(group, "tableau10");
    expect(catMap.legend).toEqual([
      { label: "A", colour: categoricalColour(0, "tableau10", 2) },
      { label: "B", colour: categoricalColour(1, "tableau10", 2) },
    ]);

    const contMap = colourMap(temp, "plasma");
    expect(contMap.colours[0]).toBe("rgba(13, 8, 135, 1)");
    expect(contMap.colours[8]).toBe("rgba(240, 249, 33, 1)");

    const rdbuMap = colourMap(temp, "rdbu");
    expect(rdbuMap.colours[4]).toBe("rgba(247, 247, 247, 1)");
  });
});

describe("compactRows", () => {
  it("writes a selection as sorted rows and inclusive ranges", () => {
    expect(compactRows([0, 3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19])).toBe("0,3,10-19");
    expect(compactRows([2, 4])).toBe("2,4");
    // A run of two is shorter as a range; duplicates and order do not matter.
    expect(compactRows([5, 5, 4, 5])).toBe("4-5");
  });

  it("is empty for no rows and drops what the engine would refuse", () => {
    expect(compactRows([])).toBe("");
    expect(compactRows([-1, 1.5, 3])).toBe("3");
  });
});

describe("linesInBox", () => {
  const x = [0, 10, 20];
  const lines = [
    [1, 1, 1],
    [5, 5, 5],
    [0, 9, 0],
    [Number.NaN, 5, 1],
  ];
  it("finds the spectra with a point in the box, or that cross it between two points", () => {
    expect(linesInBox(x, lines, { x: [5, 15], y: [4, 6] })).toEqual([1, 3]);
    expect(linesInBox(x, lines, { x: [0, 20], y: [4, 6] })).toEqual([1, 2, 3]);
    // A box between two points of the axis reads the nearest one.
    expect(linesInBox(x, lines, { x: [8, 9], y: [8, 10] })).toEqual([2]);
    expect(linesInBox(x, [], { x: [0, 20], y: [0, 9] })).toEqual([]);
  });

  it("averages evenly spaced spectra for the overview", () => {
    expect(
      Array.from(
        overviewLine(
          [
            [1, 2],
            [100, 100],
            [3, 4],
            [100, 100],
          ],
          2,
        ),
      ),
    ).toEqual([2, 3]);
  });
});
