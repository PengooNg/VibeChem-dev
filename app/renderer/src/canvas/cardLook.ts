// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardLook.ts — how much a block card shows at a canvas zoom, and how strong
// its glyph is. Shared by the plain card (BlockWidget) and the card with pills (LibraryNode).

/** The name shows at every zoom; `far` leaves out the settings beside the card and fills the badge. */
export type Zoom = "far" | "middle" | "near";

/** Below this scale the small text beside a card cannot be read any more. */
const FAR_BELOW = 0.55;
/** Above this scale the canvas is zoomed in closely. */
const NEAR_ABOVE = 1.15;

export const zoomTier = (scale: number): Zoom =>
  scale < FAR_BELOW ? "far" : scale > NEAR_ABOVE ? "near" : "middle";

/** Glyph size, px. */
export const GLYPH_SIZE = 24;

/** Glyph strength of a block that never ran, and of one held up or in an auto-run (F-08, §6.4). */
export const PALE = 0.68;
export const DIM = 0.72;

/**
 * Blocks whose acronym every chemometrician knows: it stands on the card, and the full name is in the
 * tooltip (Quan, 2027-01-02). Every other block shows its full name.
 */
export const STANDARD_ACRONYM_BLOCKS: ReadonlySet<string> = new Set([
  "model.pls",
  "model.plsda",
  "model.pcr",
  "model.mlr",
  "model.lda",
  "model.qda",
  "model.knn",
  "model.pca_lda",
  "model.simca",
  "explore.pca",
  "preprocess.snv",
  "preprocess.msc",
  "preprocess.emsc",
  "select.vip",
  "select.cars",
  "select.spa",
  "select.ipls",
  "validate.nested_cv",
  "validate.cv",
  "validate.loo",
]);
