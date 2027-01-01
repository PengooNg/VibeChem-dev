// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardLook.ts — how much a block card shows at a canvas zoom, and how strong
// its glyph is. Shared by the plain card (BlockWidget) and the card with pills (LibraryNode).

/** `far`: glyph and badge only; `middle` & `near`: full wrapped title and external compact summary. */
export type Zoom = "far" | "middle" | "near";

/** Below this scale the 11 px name cannot be read any more. */
const FAR_BELOW = 0.55;
/** Above this scale the canvas is zoomed in closely. */
const NEAR_ABOVE = 1.15;

export const zoomTier = (scale: number): Zoom =>
  scale < FAR_BELOW ? "far" : scale > NEAR_ABOVE ? "near" : "middle";

/** Glyph size, px. */
export const glyphSize = (zoom: Zoom): number => (zoom === "far" ? 28 : 24);

/** Glyph strength of a block that never ran, and of one held up or in an auto-run (F-08, §6.4). */
export const PALE = 0.68;
export const DIM = 0.72;

/**
 * Standard universally-clear chemometrics acronyms allowed to use `short_title` on canvas cards.
 * Every other block renders its full understandable title (no meaning-stripping abbreviations).
 */
export const STANDARD_ACRONYM_BLOCKS: ReadonlySet<string> = new Set([
  "model.plsda",
  "model.pls",
  "model.pcr",
  "model.mlr",
  "model.lda",
  "model.qda",
  "model.knn",
  "preprocess.emsc",
  "preprocess.snv",
  "preprocess.msc",
  "select.vip",
  "select.cars",
  "select.spa",
  "select.ipls",
  "explore.pca",
  "validate.nested_cv",
]);
