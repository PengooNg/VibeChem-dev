// SPDX-License-Identifier: GPL-3.0-or-later
// Colour-blind-safe categorical colours and a viridis-family sequential ramp (UI_GUIDE §2.4), and
// the registry that repaints the canvas plots when the theme changes (plan_phase7.md §4).
import type uPlot from "uplot";

import { useAppPrefs } from "@/settings/appSettings";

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

/** The palettes of the plot blocks (`StyleParams.palette`); `okabe_ito` is the app's own. */
export const PALETTES = ["okabe_ito", "tableau10", "viridis", "greys"] as const;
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

const VIRIDIS = [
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
] as const;

export function categoricalColour(index: number): string {
  const at = ((Math.round(index) % CATEGORICAL.length) + CATEGORICAL.length) % CATEGORICAL.length;
  return CATEGORICAL[at] ?? CATEGORICAL[0];
}

export function viridis(value: number, alpha = 1): string {
  const t = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const at = t * (VIRIDIS.length - 1);
  const lower = Math.floor(at);
  const upper = Math.min(VIRIDIS.length - 1, lower + 1);
  const fraction = at - lower;
  const a = VIRIDIS[lower] ?? VIRIDIS[0];
  const b = VIRIDIS[upper] ?? VIRIDIS[0];
  const rgb = a.map((channel, index) =>
    Math.round(channel + ((b[index] ?? channel) - channel) * fraction),
  );
  return `rgba(${String(rgb[0])}, ${String(rgb[1])}, ${String(rgb[2])}, ${String(alpha)})`;
}

export function continuousColour(value: number, min: number, max: number): string {
  return viridis(max > min ? (value - min) / (max - min) : 0.5);
}

const grey = (level: number): string => `rgb(${Array(3).fill(Math.round(level)).join(", ")})`;

/** Colour `index` of `count` groups. Ramps stop short of the ends that vanish on a day or night surface. */
export function paletteColour(palette: PaletteName, index: number, count: number): string {
  if (palette === "okabe_ito") return categoricalColour(index);
  if (palette === "tableau10") return TABLEAU10[index % TABLEAU10.length] ?? TABLEAU10[0];
  const at = count > 1 ? (index % count) / (count - 1) : 0;
  return palette === "viridis" ? viridis(0.15 + 0.7 * at) : grey(95 + 95 * at);
}

/** The colour of a value on a scale; only the ramps are scales, the others use viridis. */
export function scaleColour(palette: PaletteName, value: number, min: number, max: number): string {
  if (palette !== "greys") return continuousColour(value, min, max);
  const at = max > min ? (value - min) / (max - min) : 0.5;
  return grey(60 + 160 * Math.min(1, Math.max(0, Number.isFinite(at) ? at : 0)));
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
