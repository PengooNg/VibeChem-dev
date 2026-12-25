// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/exampleData.test.ts — the example files of Help → Example datasets.
// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  EXAMPLE_DATASETS,
  exampleCsv,
  type ExampleDatasetId,
  prepareExampleData,
} from "./exampleData";

let userData = "";
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), "vibechem-example-"));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

/** The file as a table: the columns before the first wavelength, and the spectra. */
async function parse(id: ExampleDatasetId) {
  const [header = [], ...rows] = (await exampleCsv(id))
    .trimEnd()
    .split("\n")
    .map((line) => line.split(","));
  const start = header.findIndex((name) => name !== "" && Number.isFinite(Number(name)));
  return {
    names: header.slice(0, start),
    x: header.slice(start).map(Number),
    widths: new Set(rows.map((row) => row.length)),
    column: (name: string) => rows.map((row) => row[header.indexOf(name)] ?? ""),
    emptyCells: rows.flatMap((row) => row.slice(start)).filter((cell) => cell === "").length,
    spectra: rows.map((row) => row.slice(start).map(Number)),
  };
}

/** Pearson correlation. */
function correlation(x: number[], y: number[]): number {
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const [mx, my] = [mean(x), mean(y)];
  const dot = (a: number[], ma: number, b: number[], mb: number) =>
    a.reduce((sum, value, i) => sum + (value - ma) * ((b[i] ?? 0) - mb), 0);
  return dot(x, mx, y, my) / Math.sqrt(dot(x, mx, x, mx) * dot(y, my, y, my));
}

/** How often each value is there. */
function counts(values: string[]): Record<string, number> {
  const seen: Record<string, number> = {};
  for (const value of values) seen[value] = (seen[value] ?? 0) + 1;
  return seen;
}

/** The value at the channel nearest to `at`. */
function near(x: number[], y: number[], at: number): number {
  const distance = x.map((value) => Math.abs(value - at));
  return y[distance.indexOf(Math.min(...distance))] ?? Number.NaN;
}

/** Channels that stand more than `limit` above both neighbours. */
const spikes = (y: number[], limit: number): number =>
  y.filter((v, i) => v - Math.max(y[i - 1] ?? v, y[i + 1] ?? v) > limit).length;

describe.each(EXAMPLE_DATASETS)("the $id example", (info) => {
  it("has the size and axis it says, and a number in every spectral cell", async () => {
    const { names, x, widths, emptyCells, spectra } = await parse(info.id);
    expect(spectra).toHaveLength(info.nSamples);
    expect(x).toHaveLength(info.nVariables);
    expect([x[0], x.at(-1)]).toEqual([info.axis.from, info.axis.to]);
    expect([...widths]).toEqual([names.length + info.nVariables]);
    expect(emptyCells).toBe(0);
    expect(spectra.flat().every(Number.isFinite)).toBe(true);
    // Evenly spaced within 1 %: Savitzky–Golay warns above that.
    const step = (info.axis.to - info.axis.from) / (info.nVariables - 1);
    const uneven = x.slice(1).map((value, i) => Math.abs((value - (x[i] ?? 0)) / step - 1));
    expect(Math.max(...uneven)).toBeLessThan(0.01);
  });

  it("is the same text every time", async () => {
    expect(await exampleCsv(info.id)).toBe(await exampleCsv(info.id));
  });
});

describe("exampleCsv", () => {
  it("olive oil: the published file, two scans of each of 60 oils from 4 countries", async () => {
    const text = await exampleCsv("olive_oil_ftir");
    // The SHA-256 in testdata/datasets/PROVENANCE.md.
    expect(createHash("sha256").update(text).digest("hex")).toBe(
      "b0f180fbb9598d841724174af79f4083dfbd0490a07815eecb1fabec50e04021",
    );
    const { names, column } = await parse("olive_oil_ftir");
    expect(names).toEqual(["sample", "oil", "country"]);
    expect(new Set(column("sample")).size).toBe(120);
    expect(Object.values(counts(column("oil")))).toEqual(new Array(60).fill(2));
    expect(Object.keys(counts(column("country")))).toHaveLength(4);
  });

  it("wheat: a replicate ID names one plot, whose two scans share cultivar and values", async () => {
    const { names, column } = await parse("wheat_nir");
    expect(names).toEqual(["sample_id", "Replicate", "Cultivar", "protein", "moisture"]);
    expect(new Set(column("sample_id")).size).toBe(72);
    const plots = column("Replicate");
    expect([plots[0], plots.at(-1)]).toEqual(["P01", "P36"]);
    expect(Object.values(counts(plots))).toEqual(new Array(36).fill(2));
    const facts = ["Cultivar", "protein", "moisture"].map(column);
    expect(new Set(plots.map((plot, i) => [plot, ...facts.map((f) => f[i])].join())).size).toBe(36);
    expect(counts(column("Cultivar"))).toEqual({ Aurora: 24, Boreal: 24, Cirrus: 24 });
  });

  it("wheat: the spectra carry protein and moisture, whatever the particle size", async () => {
    const { x, spectra, column } = await parse("wheat_nir");
    // A band over a C–H band of the same spectrum: offset and gain both cancel.
    const ratio = (top: number, foot: number) =>
      spectra.map(
        (y) => (near(x, y, top) - near(x, y, foot)) / (near(x, y, 1730) - near(x, y, 1625)),
      );
    expect(correlation(ratio(2185, 2255), column("protein").map(Number))).toBeGreaterThan(0.9);
    expect(correlation(ratio(1450, 1320), column("moisture").map(Number))).toBeGreaterThan(0.9);
  });

  it("polymers: 3 classes, spikes in some spectra, a curved background, a blend band", async () => {
    const { names, x, spectra, column } = await parse("polymer_raman");
    expect(names).toEqual(["sample_id", "Class", "blend_pct"]);
    expect(new Set(column("sample_id")).size).toBe(60);
    expect(counts(column("Class"))).toEqual({ PE: 20, PP: 20, PS: 20 });
    const hits = spectra.map((y) => spikes(y, 1500));
    expect(Math.max(...hits)).toBeLessThanOrEqual(2);
    expect(hits.filter((n) => n > 0).length).toBeGreaterThan(10);
    const clean = spectra.flatMap((y, i) =>
      hits[i] === 0 ? [{ y, blend: Number(column("blend_pct")[i]) }] : [],
    );
    expect(clean.length).toBeGreaterThan(10);
    // The PET band at 1727 cm⁻¹ stands alone.
    const pet = clean.map(({ y }) => near(x, y, 1727) - near(x, y, 1780));
    expect(
      correlation(
        pet,
        clean.map(({ blend }) => blend),
      ),
    ).toBeGreaterThan(0.9);
    for (const { y } of clean) {
      const [from, to] = [near(x, y, 200), near(x, y, 1800)];
      const straight = from + ((740 - 200) / 1600) * (to - from);
      expect(near(x, y, 740) - straight).toBeGreaterThan(100);
    }
  });

  it("transfer: 30 samples on both instruments, 2 outliers and 2 empty values", async () => {
    const { names, x, spectra, column } = await parse("nir_transfer");
    expect(names).toEqual(["sample_id", "Instrument", "Batch", "active_pct"]);
    expect(counts(column("Instrument"))).toEqual({ Primary: 30, Secondary: 30 });
    expect(counts(column("Batch"))).toEqual({ B1: 20, B2: 20, B3: 20 });
    const ids = column("sample_id");
    expect(new Set(ids).size).toBe(30);
    expect(ids.slice(0, 30)).toEqual(ids.slice(30)); // once per instrument
    const values = column("active_pct");
    expect(values.filter((value) => value === "")).toHaveLength(2);
    expect(values.every((value) => Number.isFinite(Number(value)))).toBe(true);
    const outliers = ids.filter((_, i) => {
      const y = spectra[i] ?? [];
      const extraBand = near(x, y, 1800) - (near(x, y, 1730) + near(x, y, 1870)) / 2 > 0.1;
      return extraBand || near(x, y, 2100) > 1;
    });
    expect(outliers).toEqual(["T23", "T07"]);
  });
});

describe("prepareExampleData", () => {
  it("writes the wheat file by default, over an old one, leaving nothing else", async () => {
    const file = await prepareExampleData(userData);
    expect(isAbsolute(file)).toBe(true);
    expect(file).toBe(join(userData, "examples", "example-wheat-nir.csv"));
    await writeFile(file, "changed by hand");
    const [again] = await Promise.all([prepareExampleData(userData), prepareExampleData(userData)]);
    expect(await readFile(again, "utf8")).toBe(await exampleCsv());
    expect(await readdir(join(userData, "examples"))).toEqual(["example-wheat-nir.csv"]);
  });

  it("writes each example to a file of its own", async () => {
    for (const { id } of EXAMPLE_DATASETS) {
      const file = await prepareExampleData(userData, id);
      expect(await readFile(file, "utf8")).toBe(await exampleCsv(id));
    }
    expect(await readdir(join(userData, "examples"))).toHaveLength(EXAMPLE_DATASETS.length);
  });

  it("refuses an id that is not one of the examples", async () => {
    for (const id of ["../evil", "toString", "", null, 3]) {
      await expect(prepareExampleData(userData, id as ExampleDatasetId)).rejects.toThrow(
        "unknown example",
      );
    }
    expect(await readdir(userData)).toEqual([]);
  });
});
