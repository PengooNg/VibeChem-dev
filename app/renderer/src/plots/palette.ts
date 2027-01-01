// SPDX-License-Identifier: GPL-3.0-or-later
// The palettes of the plots: colours for groups, of which Okabe–Ito is safe for colour-blind readers, and
// ramps for scales (UI_GUIDE §2.4),
// and the registry that repaints the canvas plots when the theme changes (plan_phase7.md §4).
import type uPlot from "uplot";

import { useAppPrefs } from "@/settings/appSettings";

type Rgb = readonly [number, number, number];

const CATEGORICAL = [
  "#0072B2",
  "#E69F00",
  "#009E73",
  "#D55E00",
  "#CC79A7",
  "#56B4E9",
  "#F0E442",
  "#6E675C",
] as const;

/** The 7 scientific palettes (`FigureSpec.palette`, `StyleParams.palette`). */
export const PALETTES = [
  "okabe_ito",
  "tableau10",
  "viridis",
  "plasma",
  "cividis",
  "rdbu",
  "greys",
] as const;
export type PaletteName = (typeof PALETTES)[number];

const TABLEAU10 = [
  "#4E79A7",
  "#F28E2B",
  "#E15759",
  "#76B7B2",
  "#59A14F",
  "#EDC948",
  "#B07AA1",
  "#FF9DA7",
  "#9C755F",
  "#BAB0AC",
] as const;

const VIRIDIS: readonly Rgb[] = [
  [68, 1, 84],
  [72, 40, 120],
  [62, 74, 137],
  [49, 104, 142],
  [38, 130, 142],
  [31, 158, 137],
  [53, 183, 121],
  [109, 205, 89],
  [180, 222, 44],
  [253, 231, 37],
];

/** Perceptually uniform sequential plasma ramp (Smith & van der Walt / matplotlib). */
const PLASMA: readonly Rgb[] = [
  [13, 8, 135],
  [46, 5, 149],
  [83, 2, 163],
  [126, 3, 168],
  [168, 34, 150],
  [204, 71, 120],
  [229, 107, 93],
  [248, 149, 64],
  [252, 206, 37],
  [240, 249, 33],
];

/** Colour-vision-deficiency-safe sequential cividis ramp (Nuñez et al. / matplotlib). */
const CIVIDIS: readonly Rgb[] = [
  [0, 32, 76],
  [18, 53, 112],
  [59, 73, 108],
  [87, 93, 109],
  [112, 113, 115],
  [138, 134, 120],
  [165, 156, 116],
  [195, 179, 105],
  [225, 204, 85],
  [253, 234, 69],
];

/** Diverging blue → white → red ramp (ColorBrewer RdBu reversed for cold-to-hot ordering). */
const RDBU: readonly Rgb[] = [
  [5, 48, 97],
  [33, 102, 172],
  [67, 147, 195],
  [146, 197, 222],
  [209, 229, 240],
  [247, 247, 247],
  [253, 219, 199],
  [244, 165, 130],
  [214, 96, 77],
  [178, 24, 43],
  [103, 0, 31],
];

const GREYS: readonly Rgb[] = [
  [60, 60, 60],
  [100, 100, 100],
  [140, 140, 140],
  [180, 180, 180],
  [220, 220, 220],
];

type RampPalette = Exclude<PaletteName, "okabe_ito" | "tableau10">;

const RAMPS: Record<RampPalette, readonly Rgb[]> = {
  viridis: VIRIDIS,
  plasma: PLASMA,
  cividis: CIVIDIS,
  rdbu: RDBU,
  greys: GREYS,
};

/** Safe sub-range of each continuous ramp when sampling discrete series colours. */
const RAMP_BOUNDS: Record<RampPalette, readonly [number, number]> = {
  viridis: [0.15, 0.85],
  plasma: [0.12, 0.88],
  cividis: [0.12, 0.88],
  rdbu: [0.1, 0.9],
  greys: [0.22, 0.81],
};

function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const CATEGORICAL_RGB: readonly Rgb[] = CATEGORICAL.map(hexToRgb);
const TABLEAU10_RGB: readonly Rgb[] = TABLEAU10.map(hexToRgb);

function interpolateRamp(stops: readonly Rgb[], value: number, alpha = 1): string {
  const t = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const at = t * (stops.length - 1);
  const lower = Math.floor(at);
  const upper = Math.min(stops.length - 1, lower + 1);
  const fraction = at - lower;
  const a = stops[lower] ?? stops[0] ?? [0, 0, 0];
  const b = stops[upper] ?? stops[0] ?? [0, 0, 0];
  const r = Math.round(a[0] + (b[0] - a[0]) * fraction);
  const g = Math.round(a[1] + (b[1] - a[1]) * fraction);
  const bl = Math.round(a[2] + (b[2] - a[2]) * fraction);
  return `rgba(${String(r)}, ${String(g)}, ${String(bl)}, ${String(alpha)})`;
}

function isRampPalette(palette: PaletteName): palette is RampPalette {
  return palette !== "okabe_ito" && palette !== "tableau10";
}

/** Palettes in interactive-viewer order: sequential/diverging ramps first, then categorical. */
export const SPECTRA_PALETTES: readonly PaletteName[] = [
  "viridis",
  "plasma",
  "cividis",
  "rdbu",
  "okabe_ito",
  "tableau10",
  "greys",
];

/** The palettes a variable can use: a scale needs a ramp, separate groups can use any of them. */
export function palettesForKind(
  kind: "categorical" | "continuous" | undefined,
): readonly PaletteName[] {
  return kind === "continuous" ? SPECTRA_PALETTES.filter(isRampPalette) : SPECTRA_PALETTES;
}

/** Smart default palette for a variable kind: viridis for continuous, okabe_ito for categorical. */
export function defaultPaletteForKind(kind: "categorical" | "continuous"): PaletteName {
  return kind === "continuous" ? "viridis" : "okabe_ito";
}

/** Resolve the effective interactive-plot palette for a variable kind given an optional override. */
export function resolveSpectraPalette(
  kind: "categorical" | "continuous" | undefined,
  override?: PaletteName,
): PaletteName {
  return override ?? defaultPaletteForKind(kind ?? "categorical");
}

/** Colour stops for CSS gradient legend bars or swatch strips. */
export function paletteStops(palette: PaletteName, count = 10): string[] {
  if (palette === "okabe_ito") return [...CATEGORICAL];
  if (palette === "tableau10") return [...TABLEAU10];
  const steps = Math.max(2, Math.round(count));
  const ramp = RAMPS[palette];
  return Array.from({ length: steps }, (_, i) => interpolateRamp(ramp, i / (steps - 1)));
}

export function categoricalColour(
  index: number,
  palette: PaletteName = "okabe_ito",
  count?: number,
): string {
  const rounded = Math.round(index);
  if (palette === "okabe_ito") {
    const at = ((rounded % CATEGORICAL.length) + CATEGORICAL.length) % CATEGORICAL.length;
    return CATEGORICAL[at] ?? CATEGORICAL[0];
  }
  if (palette === "tableau10") {
    const at = ((rounded % TABLEAU10.length) + TABLEAU10.length) % TABLEAU10.length;
    return TABLEAU10[at] ?? TABLEAU10[0];
  }
  const total = Math.max(1, Math.round(count ?? 8));
  const mod = ((rounded % total) + total) % total;
  const even = total > 1 ? mod / (total - 1) : 0;
  // The middle of this ramp is white, where a group would not be seen (`figures.py` does the same).
  const at = palette !== "rdbu" ? even : even < 0.5 ? 0.56 * even : 0.44 + 0.56 * even;
  const [lo, hi] = RAMP_BOUNDS[palette];
  return interpolateRamp(RAMPS[palette], lo + (hi - lo) * at);
}

export function viridis(value: number, alpha = 1): string {
  return interpolateRamp(VIRIDIS, value, alpha);
}

export function continuousColour(
  value: number,
  min: number,
  max: number,
  palette: PaletteName = "viridis",
  alpha = 1,
): string {
  const t = max > min ? (value - min) / (max - min) : 0.5;
  if (isRampPalette(palette)) return interpolateRamp(RAMPS[palette], t, alpha);
  const stops = palette === "tableau10" ? TABLEAU10_RGB : CATEGORICAL_RGB;
  return interpolateRamp(stops, t, alpha);
}

/** Colour `index` of `count` groups. Ramps stop short of the ends that vanish on a day or night surface. */
export function paletteColour(palette: PaletteName, index: number, count: number): string {
  return categoricalColour(index, palette, count);
}

/** The colour of a value on a scale; only the ramps are scales, the others use viridis. */
export function scaleColour(palette: PaletteName, value: number, min: number, max: number): string {
  const chosen: PaletteName = isRampPalette(palette) ? palette : "viridis";
  return continuousColour(value, min, max, chosen);
}

const themeRedraws = new Set<() => void>();

/** Registers a synchronous repaint for theme changes; returns the way to unregister it. */
export function registerThemeRedraw(listener: () => void): () => void {
  themeRedraws.add(listener);
  // The numbers on the axes are painted too: they follow the decimal sign of the settings.
  const stop = useAppPrefs.subscribe((now, before) => {
    if (now.decimal_sign !== before.decimal_sign) listener();
  });
  return () => {
    themeRedraws.delete(listener);
    stop();
  };
}

/** Repaints every registered plot now; a plot that fails never keeps the others in old colours. */
export function flushThemeRedraws(): void {
  for (const listener of [...themeRedraws]) {
    try {
      listener();
    } catch (error) {
      console.error("[theme] a plot was not repainted", error);
    }
  }
}

/** Replaces a uPlot chart, whose colours are fixed when it is built, at the same zoom. */
export function rebuildChart<C extends { plot: uPlot; destroy: () => void }>(
  previous: C,
  build: () => C,
): C {
  const next = build();
  // `batch` paints before it returns; a plain build waits for a microtask.
  next.plot.batch(() => {
    for (const key of ["x", "y"]) {
      const { min, max } = previous.plot.scales[key] ?? {};
      if (typeof min === "number" && typeof max === "number") next.plot.setScale(key, { min, max });
    }
  });
  previous.destroy();
  return next;
}
