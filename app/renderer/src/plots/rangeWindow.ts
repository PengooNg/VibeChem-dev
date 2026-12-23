// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/rangeWindow.ts — moving and resizing the visible window of a range slider.

/** The visible part of an axis, low value first. */
export type RangeWindow = readonly [number, number];

/** The whole axis, and the narrowest window it allows. */
export interface RangeTrack {
  min: number;
  max: number;
  minSpan: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/** The window inside the track: moved in, and cut when it is wider than the track. */
export function fitWindow(track: RangeTrack, [low, high]: RangeWindow): RangeWindow {
  const full = track.max - track.min;
  const span = clamp(high - low, Math.min(track.minSpan, full), full);
  const start = clamp(low, track.min, track.max - span);
  return [start, start + span];
}

/** Move one edge to `to`; the other edge stays and the window keeps its narrowest width. */
export function moveEdge(
  track: RangeTrack,
  [low, high]: RangeWindow,
  edge: "low" | "high",
  to: number,
): RangeWindow {
  return edge === "low"
    ? [clamp(to, track.min, Math.max(track.min, high - track.minSpan)), high]
    : [low, clamp(to, Math.min(track.max, low + track.minSpan), track.max)];
}

/** Move the whole window so that it starts at `low`; its width stays. */
export function panWindow(track: RangeTrack, range: RangeWindow, low: number): RangeWindow {
  return fitWindow(track, [low, low + range[1] - range[0]]);
}
