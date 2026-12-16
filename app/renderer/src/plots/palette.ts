// SPDX-License-Identifier: GPL-3.0-or-later
// Colour-blind-safe categorical colours and a viridis-family sequential ramp (UI_GUIDE §2.4).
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
