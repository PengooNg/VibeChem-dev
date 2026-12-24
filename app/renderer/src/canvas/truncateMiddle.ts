// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/truncateMiddle.ts — shorten a long name in the middle, so that its end and
// a file extension stay readable (plan_phase7.md §4, long text).

/** A file extension, with the two-part ones of the app (`.vcp.json`). */
const EXTENSION = /(?:\.vcp)?\.[A-Za-z0-9]{1,8}$/;
/** Characters of the stem kept in front of the extension. */
const STEM_END = 4;

/**
 * A file name in at most `max` characters, with `…` for what is left out. A name without an
 * extension stays whole: where it is too long, the page cuts it at the end.
 */
export function truncateMiddle(name: string, max: number): string {
  const chars = Array.from(name); // never half of a surrogate pair
  const extension = EXTENSION.exec(name)?.[0].length ?? 0;
  if (chars.length <= max || extension === 0) return name;
  const room = max - 1; // the ellipsis
  const tail = Math.min(extension + STEM_END, room - 1); // the extension and a little of the stem
  return `${chars.slice(0, room - tail).join("")}…${chars.slice(chars.length - tail).join("")}`;
}
