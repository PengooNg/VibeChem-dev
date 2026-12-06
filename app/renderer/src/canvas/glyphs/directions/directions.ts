// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/directions/directions.ts — the T4.06r design directions (dev only).

export type Direction = "a" | "b" | "ab";

export const DIRECTIONS: Record<Direction, { name: string; axis: string }> = {
  a: {
    name: "A · Swiss instrument",
    axis: "cool paper, ink primary, 4 px radii, dense; one sans for UI and reading",
  },
  b: {
    name: "B · Lab notebook",
    axis: "warm paper and ink-blue, 6 px radii, roomier; serif reading layer, margin notes",
  },
  ab: {
    name: "A+B · Instrument on warm paper",
    axis: "A's grid, radii and density with B's palette and serif reading layer",
  },
};

export function directionFrom(params: URLSearchParams): Direction {
  const d = params.get("direction");
  return d === "b" || d === "ab" ? d : "a";
}

export type DirZoom = "near" | "middle" | "far";

/** Canvas zoom at which each level is drawn by default (UI_GUIDE §6.1 switch points). */
export const LEVEL_SCALE: Record<DirZoom, number> = { near: 1, middle: 0.75, far: 0.5 };

/**
 * Port scale curve (UI_GUIDE §6.2): on screen a port is PORT_SIZE × √zoom (10 → 8.7 → 7.1 px at
 * 100 / 75 / 50 %), so it shrinks more slowly than the node. Inside the zoomed node that is a counter
 * scale of 1 / √zoom, applied around the port's own centre: the centre never moves.
 */
export function portScale(zoom: number): number {
  return 1 / Math.sqrt(zoom);
}

/** `?zoom=50|75|100` on the mock: the canvas zoom and the semantic level it shows. */
export function zoomFrom(params: URLSearchParams): { level: DirZoom; scale: number } {
  const z = params.get("zoom");
  if (z === "50") return { level: "far", scale: 0.5 };
  if (z === "75") return { level: "middle", scale: 0.75 };
  return { level: "near", scale: 1 };
}
