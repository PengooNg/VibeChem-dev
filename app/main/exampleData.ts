// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/exampleData.ts — Help → Example datasets: five small sets, written into the profile
// folder so that each is imported like any file of the user's own. The first, the default, is a
// general table; the other four are spectral. The olive oils are real spectra (CC0-1.0,
// testdata/datasets/PROVENANCE.md) shipped as a file; the other four sets are synthetic.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export type ExampleDatasetId =
  "general_table" | "olive_oil_ftir" | "wheat_nir" | "polymer_raman" | "nir_transfer";

export interface ExampleDatasetInfo {
  id: ExampleDatasetId;
  /** English name; the page and the menu translate `examples.<id>.title`. */
  title: string;
  technique: "General" | "FTIR" | "NIR" | "Raman";
  nSamples: number;
  nVariables: number;
  axis: { from: number; to: number; unit: "index" | "nm" | "cm-1" };
  /** Made up by this file, not measured. */
  synthetic: boolean;
}

export const EXAMPLE_DATASETS: readonly ExampleDatasetInfo[] = [
  {
    id: "general_table",
    title: "General table",
    technique: "General",
    nSamples: 80,
    nVariables: 24,
    axis: { from: 1, to: 24, unit: "index" },
    synthetic: true,
  },
  {
    id: "olive_oil_ftir",
    title: "Olive oil FTIR",
    technique: "FTIR",
    nSamples: 120,
    nVariables: 570,
    axis: { from: 798.892, to: 1896.8085, unit: "cm-1" },
    synthetic: false,
  },
  {
    id: "wheat_nir",
    title: "Wheat flour NIR",
    technique: "NIR",
    nSamples: 72,
    nVariables: 160,
    axis: { from: 1100, to: 2490, unit: "nm" },
    synthetic: true,
  },
  {
    id: "polymer_raman",
    title: "Polymer Raman",
    technique: "Raman",
    nSamples: 60,
    nVariables: 300,
    axis: { from: 200, to: 1800, unit: "cm-1" },
    synthetic: true,
  },
  {
    id: "nir_transfer",
    title: "Two-instrument NIR",
    technique: "NIR",
    nSamples: 60,
    nVariables: 150,
    axis: { from: 1100, to: 2441, unit: "nm" },
    synthetic: true,
  },
];

/** `count` evenly spaced values, both ends included, as exact as the file writes them. */
const axis = (from: number, to: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) =>
    Number((from + ((to - from) * i) / (count - 1)).toFixed(3)),
  );

/** One band: a Gaussian of `height` at `centre`, `width` wide (half width at 1/e). */
const band = (x: number, centre: number, width: number, height: number) =>
  height * Math.exp(-(((x - centre) / width) ** 2));

/** mulberry32: small seeded generator, so the file is the same on every computer. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded numbers, uniform in ±`half`. */
function spreadOf(seed: number): (half: number) => number {
  const random = seeded(seed);
  return (half) => (2 * random() - 1) * half;
}

const toCsv = (rows: readonly (readonly (string | number)[])[]): string =>
  rows.map((row) => `${row.join(",")}\n`).join("");

const numbered = (prefix: string, n: number) => `${prefix}${String(n).padStart(2, "0")}`;

/** Where each group lies on the first two hidden factors: a triangle, so no group hides another. */
const GROUPS = [
  { name: "A", centre: [-1.5, -0.8] },
  { name: "B", centre: [1.5, -0.8] },
  { name: "C", centre: [0, 1.6] },
] as const;

/**
 * A general table, no spectroscopy in it: 80 samples of 3 groups and 24 numeric features on very
 * different scales, all driven by three hidden factors. `Target` follows the factors, partly along
 * a curve, so linear and non-linear models both find something.
 */
function generalCsv(): string {
  const spread = spreadOf(24);
  /** Seeded, standard normal (Box–Muller). */
  const normal = () =>
    Math.sqrt(-2 * Math.log(0.5 - spread(0.5))) * Math.cos(2 * Math.PI * spread(0.5));
  // Each feature: where it lies, how wide it is, and how much of each factor is in it.
  const features = Array.from({ length: 24 }, (_, j) => ({
    mean: 10 * (1 + (j % 6)),
    scale: 0.5 + (j % 4),
    weights: [0, 1, 2].map((factor) => (j % 3 === factor ? 1 : 0.15) + spread(0.1)),
  }));
  const rows: (string | number)[][] = [
    ["sample_id", "Class", "Target", ...features.map((_, j) => `Feature ${String(j + 1)}`)],
  ];
  for (let i = 0; i < 80; i += 1) {
    const group = GROUPS[i % GROUPS.length] as (typeof GROUPS)[number];
    const [x, y] = group.centre;
    const factors = [x + 0.5 * normal(), y + 0.5 * normal(), normal()] as const;
    const [first, second, third] = factors;
    const target = 50 + 3 * first + 4 * second + 3 * third + third ** 2 + 0.5 * normal();
    const values = features.map(({ mean, scale, weights }) => {
      const signal = factors.reduce((sum, factor, k) => sum + factor * (weights[k] ?? 0), 0);
      return (mean + scale * (signal + 0.2 * normal())).toFixed(3);
    });
    rows.push([numbered("S", i + 1), group.name, target.toFixed(2), ...values]);
  }
  return toCsv(rows);
}

const CULTIVARS = [
  { name: "Aurora", protein: 10.6 },
  { name: "Boreal", protein: 12.4 },
  { name: "Cirrus", protein: 14.1 },
];
const PLOTS_PER_CULTIVAR = 12;

/**
 * Wheat flour: 36 field plots, 12 of each cultivar, scanned twice. `Replicate` holds the plot, so
 * it keeps the two scans of a plot in one fold.
 */
function wheatCsv(): string {
  const spread = spreadOf(18);
  const wavelengths = axis(1100, 2490, 160);
  const rows: (string | number)[][] = [
    ["sample_id", "Replicate", "Cultivar", "protein", "moisture", ...wavelengths],
  ];
  const plots = CULTIVARS.flatMap((cultivar) =>
    Array.from({ length: PLOTS_PER_CULTIVAR }, () => cultivar),
  );
  for (const [index, cultivar] of plots.entries()) {
    const protein = cultivar.protein + spread(0.9);
    const moisture = 12 + spread(1.5);
    // The laboratory values have errors of their own.
    const reference = [(protein + spread(0.2)).toFixed(2), (moisture + spread(0.15)).toFixed(2)];
    for (let scan = 1; scan <= 2; scan += 1) {
      // Particle size: a gain and an offset on the whole spectrum, which SNV takes out again.
      const gain = 1 + spread(0.06);
      const offset = spread(0.03);
      const spectrum = wavelengths.map((nm) => {
        const absorbance =
          0.12 +
          0.00018 * (nm - 1100) +
          band(nm, 1200, 60, 0.09) + // C–H, second overtone
          band(nm, 1450, 75, 0.022 * moisture) + // water
          band(nm, 1730, 55, 0.11) + // C–H, first overtone
          band(nm, 1940, 65, 0.035 * moisture) + // water
          band(nm, 2055, 45, 0.016 * protein) + // protein N–H
          band(nm, 2180, 50, 0.014 * protein) + // protein amide
          band(nm, 2100, 70, 0.3 - 0.008 * protein) + // starch, less where there is more protein
          band(nm, 2310, 55, 0.2); // C–H combination
        return (gain * absorbance + offset + spread(0.0008)).toFixed(5);
      });
      const id = numbered("W", rows.length);
      rows.push([id, numbered("P", index + 1), cultivar.name, ...reference, ...spectrum]);
    }
  }
  return toCsv(rows);
}

type Band = readonly [centre: number, height: number];
/** Main Raman bands, cm⁻¹. */
const POLYMERS: readonly { name: string; bands: readonly Band[] }[] = [
  {
    name: "PE",
    bands: [
      [1063, 0.7],
      [1130, 0.6],
      [1296, 0.9],
      [1440, 1],
    ],
  },
  {
    name: "PP",
    bands: [
      [398, 0.4],
      [809, 0.8],
      [841, 0.7],
      [1152, 0.5],
      [1330, 0.5],
      [1458, 0.9],
    ],
  },
  {
    name: "PS",
    bands: [
      [621, 0.3],
      [1001, 1.3],
      [1031, 0.5],
      [1602, 0.6],
    ],
  },
];
/** PET, the polymer blended into all three. */
const BLENDED_IN: readonly Band[] = [
  [858, 0.4],
  [1290, 0.6],
  [1615, 1.1],
  [1727, 0.9],
];

/**
 * Polymer blends: 20 samples of each `Class` with `blend_pct` % PET mixed in, on a curved
 * fluorescence background, and with one-channel cosmic-ray spikes in some spectra.
 */
function polymerCsv(): string {
  const spread = spreadOf(785);
  const shifts = axis(200, 1800, 300);
  const rows: (string | number)[][] = [["sample_id", "Class", "blend_pct", ...shifts]];
  for (const { name, bands } of POLYMERS) {
    for (let i = 0; i < 20; i += 1) {
      const blend = 25 + spread(20);
      const laser = 16 * (1 + spread(0.1));
      const level = 1600 + spread(800);
      const tilt = 2.2 + spread(0.4);
      const spectrum = shifts.map((shift) => {
        const u = (shift - 200) / 1600;
        let counts = level * (1 + u * (tilt + u * (-3.4 + u * 1.4)));
        for (const [centre, height] of bands)
          counts += band(shift, centre, 15, laser * height * (100 - blend));
        for (const [centre, height] of BLENDED_IN)
          counts += band(shift, centre, 15, laser * height * blend);
        return counts + spread(8);
      });
      // Cosmic rays: none, one or two channels far above their neighbours.
      const hits = Math.floor(1.5 + spread(1.5));
      for (let hit = 0; hit < hits; hit += 1) {
        const at = Math.floor(150 + spread(140));
        spectrum[at] = (spectrum[at] ?? 0) + 4000 + spread(1500);
      }
      rows.push([
        numbered("R", rows.length),
        name,
        blend.toFixed(1),
        ...spectrum.map((counts) => counts.toFixed(1)),
      ]);
    }
  }
  return toCsv(rows);
}

/**
 * Tablets on two instruments: 30 tablets of 3 batches, each measured on both, so every `sample_id`
 * is there twice (an import warning). Two spectra are outliers on purpose, and one tablet has no
 * laboratory value (two empty cells).
 */
function transferCsv(): string {
  const spread = spreadOf(2441);
  const wavelengths = axis(1100, 2441, 150);
  const rows: (string | number)[][] = [
    ["sample_id", "Instrument", "Batch", "active_pct", ...wavelengths],
  ];
  const tablets = Array.from({ length: 30 }, (_, i) => {
    const active = 20 + spread(5);
    return {
      id: numbered("T", i + 1),
      batch: `B${String(Math.floor(i / 10) + 1)}`,
      active,
      reference: i === 17 ? "" : (active + spread(0.2)).toFixed(2),
      water: 3 + spread(0.6),
    };
  });
  for (const instrument of ["Primary", "Secondary"]) {
    const second = instrument === "Secondary";
    for (const { id, batch, active, reference, water } of tablets) {
      const contaminated = second && id === "T07"; // a band no other spectrum has: high Q
      const overfilled = !second && id === "T23"; // far too long a light path: high T²
      const gain = (1 + spread(0.02)) * (second ? 0.93 : 1) * (overfilled ? 1.6 : 1);
      const offset = spread(0.01) + (second ? 0.025 : 0);
      const broad = second ? 1.08 : 1; // the second instrument has a wider slit
      const spectrum = wavelengths.map((nm) => {
        const x = second ? nm + 3 : nm; // and reads 3 nm off
        const absorbance =
          0.15 +
          0.0001 * (nm - 1100) +
          band(x, 1210, 50 * broad, 0.08) + // C–H, second overtone
          band(x, 1450, 70 * broad, 0.05 * water) + // water
          band(x, 1660, 28 * broad, 0.012 * active) + // active, aromatic C–H
          band(x, 1935, 55 * broad, 0.08 * water) + // water
          band(x, 2100, 80 * broad, 0.006 * (100 - active)) + // filler
          band(x, 2260, 35 * broad, 0.01 * active) + // active, combination
          (contaminated ? band(x, 1800, 25, 0.25) : 0);
        return (gain * absorbance + offset + spread(0.0008)).toFixed(5);
      });
      rows.push([id, instrument, batch, reference, ...spectrum]);
    }
  }
  return toCsv(rows);
}

/** A file shipped with the app: in the installed app, else of `out/main` or `main` in the sources. */
function shippedFile(name: string): string {
  const resources = process.resourcesPath as string | undefined; // set by Electron only
  const file = [
    ...(resources === undefined ? [] : [join(resources, "examples", name)]),
    resolve(import.meta.dirname, "../../resources/examples", name),
    resolve(import.meta.dirname, "../resources/examples", name),
  ].find((path) => existsSync(path));
  if (file === undefined) throw new Error(`example file ${name} is missing`);
  return file;
}

/** The text of an example file. */
export async function exampleCsv(id: ExampleDatasetId = "general_table"): Promise<string> {
  switch (id) {
    case "general_table":
      return generalCsv();
    case "olive_oil_ftir":
      return readFile(shippedFile("olive_oil_ftir.csv"), "utf8");
    case "wheat_nir":
      return wheatCsv();
    case "polymer_raman":
      return polymerCsv();
    case "nir_transfer":
      return transferCsv();
  }
}

/** Write an example below `userData` (whole, or not at all) and return its absolute path. */
export async function prepareExampleData(
  userData: string,
  id: ExampleDatasetId = "general_table",
): Promise<string> {
  // The id comes from the page: it must be one of ours before it is part of a path.
  if (!EXAMPLE_DATASETS.some((example) => example.id === id)) {
    throw new Error(`example:prepare: unknown example ${String(id)}`);
  }
  const folder = join(userData, "examples");
  const file = join(folder, `example-${id.replaceAll("_", "-")}.csv`);
  const partial = `${file}.${randomUUID()}.tmp`;
  await mkdir(folder, { recursive: true });
  try {
    await writeFile(partial, await exampleCsv(id));
    await rename(partial, file);
  } finally {
    await rm(partial, { force: true }); // gone already after the rename
  }
  return file;
}
