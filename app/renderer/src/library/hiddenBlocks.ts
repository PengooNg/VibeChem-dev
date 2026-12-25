// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/hiddenBlocks.ts — older blocks that a newer one replaces. Saved pipelines
// still open and run with them, but the library, quick insert and the palette no longer offer them.
import { VALIDATION_BLOCK } from "@/state/pipeline";

/** `preprocess.scale` does what each of these did, and is found by their names. */
const OLD_SCALING = ["mean_centre", "autoscale", "pareto", "range_scale", "shift_scale"].map(
  (name) => `preprocess.${name}`,
);
/** The Validation block holds these as its tests (DC-15). ISO 12099 and Compare are not among them. */
const SINGLE_TESTS = [
  "cv",
  "kfold",
  "venetian_blinds",
  "contiguous_blocks",
  "loo",
  "repeated_kfold",
  "group_kfold",
  "monte_carlo",
  "test_set",
  "grid_search",
  "nested_cv",
  "permutation",
].map((name) => `validate.${name}`);

export const HIDDEN_BLOCKS: ReadonlySet<string> = new Set([...OLD_SCALING, ...SINGLE_TESTS]);

/** The blocks to offer. Without a Validation block (an older engine) the single tests stay. */
export function listedBlocks<B extends { block_id: string }>(blocks: readonly B[]): B[] {
  const merged = blocks.some((b) => b.block_id === VALIDATION_BLOCK);
  return blocks.filter(
    ({ block_id }) => !HIDDEN_BLOCKS.has(block_id) || (!merged && block_id.startsWith("validate.")),
  );
}
