// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/palette.test.ts — universal scientific palettes: stops, categorical and continuous mapping.
import { describe, expect, it } from "vitest";

import {
  categoricalColour,
  continuousColour,
  defaultPaletteForKind,
  paletteColour,
  PALETTES,
  paletteStops,
  scaleColour,
} from "./palette";

function parseRgb(colour: string): [number, number, number] {
  const [r = 0, g = 0, b = 0] = (colour.match(/\d+/g) ?? []).map(Number);
  return [r, g, b];
}

describe("PALETTES", () => {
  it("exposes all 7 scientific palettes", () => {
    expect(PALETTES).toEqual([
      "okabe_ito",
      "tableau10",
      "viridis",
      "plasma",
      "cividis",
      "rdbu",
      "greys",
    ]);
  });

  it("chooses smart defaults by variable kind", () => {
    expect(defaultPaletteForKind("continuous")).toBe("viridis");
    expect(defaultPaletteForKind("categorical")).toBe("okabe_ito");
  });
});

describe("paletteStops", () => {
  it("returns distinct gradient stops for every palette", () => {
    for (const palette of PALETTES) {
      const stops = paletteStops(palette);
      expect(stops.length).toBeGreaterThanOrEqual(8);
      expect(new Set(stops).size).toBeGreaterThanOrEqual(5);
    }
    expect(paletteStops("plasma", 5)).toHaveLength(5);
  });
});

describe("continuousColour and perceptual endpoints", () => {
  it("gives no group a colour close to white paper", () => {
    for (const palette of ["viridis", "plasma", "cividis", "rdbu", "greys"] as const) {
      for (const count of [2, 3, 4, 5, 7, 9]) {
        for (let i = 0; i < count; i++) {
          const rgb = parseRgb(categoricalColour(i, palette, count));
          expect(Math.min(...rgb), `${palette} ${String(i)} of ${String(count)}`).toBeLessThan(215);
        }
      }
    }
  });

  it("maps viridis, plasma, cividis, rdbu and greys accurately across [min, max]", () => {
    // Viridis: deep purple -> yellow
    expect(continuousColour(0, 0, 10, "viridis")).toBe("rgba(68, 1, 84, 1)");
    expect(continuousColour(10, 0, 10, "viridis")).toBe("rgba(253, 231, 37, 1)");

    // Plasma: indigo -> bright yellow
    expect(continuousColour(0, 0, 10, "plasma")).toBe("rgba(13, 8, 135, 1)");
    expect(continuousColour(10, 0, 10, "plasma")).toBe("rgba(240, 249, 33, 1)");

    // Cividis: dark navy -> warm yellow
    expect(continuousColour(0, 0, 10, "cividis")).toBe("rgba(0, 32, 76, 1)");
    expect(continuousColour(10, 0, 10, "cividis")).toBe("rgba(253, 234, 69, 1)");

    // RdBu diverging: blue at min, near-white at midpoint, red at max
    const [rLow, , bLow] = parseRgb(continuousColour(0, 0, 10, "rdbu"));
    const [rMid, gMid, bMid] = parseRgb(continuousColour(5, 0, 10, "rdbu"));
    const [rHigh, , bHigh] = parseRgb(continuousColour(10, 0, 10, "rdbu"));
    expect(bLow).toBeGreaterThan(rLow);
    expect([rMid, gMid, bMid]).toEqual([247, 247, 247]);
    expect(rHigh).toBeGreaterThan(bHigh);

    // Greys: dark grey -> light grey
    expect(continuousColour(0, 0, 10, "greys")).toBe("rgba(60, 60, 60, 1)");
    expect(continuousColour(10, 0, 10, "greys")).toBe("rgba(220, 220, 220, 1)");
  });

  it("handles equal min/max and categorical palettes gracefully", () => {
    expect(continuousColour(5, 5, 5, "rdbu")).toBe("rgba(247, 247, 247, 1)");
    expect(continuousColour(0, 0, 1, "okabe_ito")).toMatch(/^rgba\(/);
    expect(continuousColour(1, 0, 1, "tableau10")).toMatch(/^rgba\(/);
  });
});

describe("categoricalColour, paletteColour and scaleColour", () => {
  it("supports all 7 palettes for categorical indices and wraps negative indices", () => {
    expect(categoricalColour(0)).toBe("#0072B2");
    expect(categoricalColour(-1)).toBe("#6E675C");
    expect(categoricalColour(0, "tableau10")).toBe("#4E79A7");
    for (const palette of PALETTES) {
      const first = categoricalColour(0, palette, 4);
      const last = categoricalColour(3, palette, 4);
      expect(first).not.toBe(last);
      expect(paletteColour(palette, 2, 4)).toBe(categoricalColour(2, palette, 4));
    }
  });

  it("maps scaleColour to viridis for categorical palettes and respects all 5 ramps", () => {
    expect(scaleColour("okabe_ito", 0, 0, 1)).toBe(continuousColour(0, 0, 1, "viridis"));
    expect(scaleColour("tableau10", 1, 0, 1)).toBe(continuousColour(1, 0, 1, "viridis"));
    for (const ramp of ["viridis", "plasma", "cividis", "rdbu", "greys"] as const) {
      expect(scaleColour(ramp, 0.5, 0, 1)).toBe(continuousColour(0.5, 0, 1, ramp));
    }
  });
});
