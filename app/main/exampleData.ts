// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/exampleData.ts — Help → Example data: a small synthetic NIR set of wheat flour, written
// into the profile folder so that it is imported like any file of the user's own. Three cultivars,
// six field plots ("Replicate") each, every plot a sample with its own protein content.
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const CULTIVARS = [
  { name: "Aurora", protein: 10.6 },
  { name: "Boreal", protein: 12.4 },
  { name: "Cirrus", protein: 14.1 },
];
const REPLICATES = 6;
/** 1100, 1135, …, 2465 nm. */
const WAVELENGTHS = Array.from({ length: 40 }, (_, i) => 1100 + 35 * i);

/** One absorbance band: a Gaussian of `height` at `centre` nm, `width` nm wide. */
const band = (nm: number, centre: number, width: number, height: number) =>
  height * Math.exp(-(((nm - centre) / width) ** 2));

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

/** The file's text. */
export function exampleCsv(): string {
  const random = seeded(18);
  /** Uniform in ±`half`. */
  const spread = (half: number) => (2 * random() - 1) * half;
  const rows = [["sample_id", "Replicate", "Cultivar", "protein", ...WAVELENGTHS.map(String)]];
  for (const cultivar of CULTIVARS) {
    for (let replicate = 1; replicate <= REPLICATES; replicate += 1) {
      const protein = cultivar.protein + spread(0.9);
      const moisture = 12 + spread(1.5);
      // Particle size: a gain and an offset on the whole spectrum, which SNV takes out again.
      const gain = 1 + spread(0.06);
      const offset = spread(0.03);
      const spectrum = WAVELENGTHS.map((nm) => {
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
      rows.push([
        `W${String(rows.length).padStart(2, "0")}`,
        `R${String(replicate)}`, // text, so that the import does not take it for a reference value
        cultivar.name,
        (protein + spread(0.3)).toFixed(2), // the laboratory value has an error of its own
        ...spectrum,
      ]);
    }
  }
  return rows.map((row) => `${row.join(",")}\n`).join("");
}

/** Write the example below `userData` (whole, or not at all) and return its absolute path. */
export async function prepareExampleData(userData: string): Promise<string> {
  const folder = join(userData, "examples");
  const file = join(folder, "example-wheat-nir.csv");
  const partial = `${file}.${randomUUID()}.tmp`;
  await mkdir(folder, { recursive: true });
  try {
    await writeFile(partial, exampleCsv());
    await rename(partial, file);
  } finally {
    await rm(partial, { force: true }); // gone already after the rename
  }
  return file;
}
