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
