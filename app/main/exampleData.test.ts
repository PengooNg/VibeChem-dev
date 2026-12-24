// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/exampleData.test.ts — the example file of Help → Example data.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { exampleCsv, prepareExampleData } from "./exampleData";

let userData = "";
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), "vibechem-example-"));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

const [header = [], ...rows] = exampleCsv()
  .trimEnd()
  .split("\n")
  .map((line) => line.split(","));

/** Pearson correlation. */
function correlation(x: number[], y: number[]): number {
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const [mx, my] = [mean(x), mean(y)];
  const dot = (a: number[], ma: number, b: number[], mb: number) =>
    a.reduce((sum, value, i) => sum + (value - ma) * ((b[i] ?? 0) - mb), 0);
  return dot(x, mx, y, my) / Math.sqrt(dot(x, mx, x, mx) * dot(y, my, y, my));
}

describe("exampleCsv", () => {
  it("holds 18 samples of 3 cultivars × 6 replicates over 40 wavelengths", () => {
    expect(header.slice(0, 5)).toEqual(["sample_id", "Replicate", "Cultivar", "protein", "1100"]);
    expect(header).toHaveLength(4 + 40);
    expect(header.at(-1)).toBe("2465");
    expect(rows).toHaveLength(18);
    expect(new Set(rows.map((r) => r[0])).size).toBe(18);
    expect(new Set(rows.map((r) => `${r[2] ?? ""} ${r[1] ?? ""}`)).size).toBe(18);
    for (const row of rows) {
      expect(row).toHaveLength(header.length);
      expect(Number(row[3])).toBeGreaterThan(9);
      expect(Number(row[3])).toBeLessThan(16);
      for (const value of row.slice(4)) {
        expect(Number(value)).toBeGreaterThan(0);
        expect(Number(value)).toBeLessThan(1.5);
      }
    }
  });

  it("is the same text every time", () => {
    expect(exampleCsv()).toBe(exampleCsv());
  });

  it("carries the protein content in its spectra, whatever the particle size", () => {
    const at = (row: string[], nm: number) => Number(row[header.indexOf(String(nm))]);
    // Protein amide band over a C–H band of the same spectrum: offset and gain both cancel.
    const ratios = rows.map(
      (row) => (at(row, 2185) - at(row, 2255)) / (at(row, 1730) - at(row, 1625)),
    );
    expect(
      correlation(
        ratios,
        rows.map((r) => Number(r[3])),
      ),
    ).toBeGreaterThan(0.9);
  });
});

describe("prepareExampleData", () => {
  it("writes the file under userData/examples, over an old one, leaving nothing else", async () => {
    const file = await prepareExampleData(userData);
    expect(isAbsolute(file)).toBe(true);
    expect(file).toBe(join(userData, "examples", "example-wheat-nir.csv"));
    await writeFile(file, "changed by hand");
    const [again] = await Promise.all([prepareExampleData(userData), prepareExampleData(userData)]);
    expect(await readFile(again, "utf8")).toBe(exampleCsv());
    expect(await readdir(join(userData, "examples"))).toEqual(["example-wheat-nir.csv"]);
  });
});
