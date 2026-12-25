// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardLook.ts — how much a block card shows at a canvas zoom, and how strong
// its glyph is. Shared by the plain card (BlockWidget) and the card with pills (LibraryNode).

/** `far`: glyph and badge only; `middle`: glyph and name; `near`: also one line of detail. */
export type Zoom = "far" | "middle" | "near";

/** Below this scale the 11 px name cannot be read any more. */
const FAR_BELOW = 0.55;
/** Above this scale there is room to read a second line. */
const NEAR_ABOVE = 1.15;

export const zoomTier = (scale: number): Zoom =>
  scale < FAR_BELOW ? "far" : scale > NEAR_ABOVE ? "near" : "middle";

/** Glyph size, px. */
export const glyphSize = (zoom: Zoom): number => (zoom === "far" ? 28 : 24);

/** Glyph strength of a block that never ran, and of one held up or in an auto-run (F-08, §6.4). */
export const PALE = 0.68;
export const DIM = 0.72;
