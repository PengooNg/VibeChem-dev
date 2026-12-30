// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/hiddenBlocks.ts — older blocks that a newer one replaces. Saved pipelines
// still open and run with them, but the library, quick insert and the palette no longer offer them.
import { TEST_BLOCKS, VALIDATION_BLOCK } from "@/state/pipeline";

/** `preprocess.scale` does what each of these did, and is found by their names. */
const OLD_SCALING = ["mean_centre", "autoscale", "pareto", "range_scale", "shift_scale"].map(
  (name) => `preprocess.${name}`,
);
/** The Validation block holds these as its tests (DC-15). ISO 12099 is not among them. */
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
/** Replaced by `Compare models` in the Results tab; older saved pipelines still run it. */
const RETIRED = ["validate.compare"];

export const HIDDEN_BLOCKS: ReadonlySet<string> = new Set([
  ...OLD_SCALING,
  ...SINGLE_TESTS,
  ...RETIRED,
]);

/**
 * The tests offered in the place of those blocks, in English until the text files name them. Each is
 * an entry of the library, `test:<type>`, that goes into a Validation block; the types are those of
 * `TEST_BLOCKS`.
 */
export const TEST_ENTRIES = [
  ["kfold", "k-fold CV"],
  ["repeated_kfold", "Repeated k-fold"],
  ["group_kfold", "Group k-fold"],
  ["loo", "Leave-one-out"],
  ["monte_carlo", "Monte Carlo"],
  ["test_set", "Test set"],
  ["permutation", "Permutation"],
] as const;

const TEST_PREFIX = "test:";
export const testEntryId = (type: string): string => TEST_PREFIX + type;

/** The type of test a library entry stands for; `null` for a block or a group. */
export function testTypeOf(entryId: string): string | null {
  const type = entryId.slice(TEST_PREFIX.length);
  return entryId.startsWith(TEST_PREFIX) && Object.hasOwn(TEST_BLOCKS, type) ? type : null;
}

/** The blocks to offer. Without a Validation block (an older engine) the single tests stay. */
export function listedBlocks<B extends { block_id: string }>(blocks: readonly B[]): B[] {
  const merged = blocks.some((b) => b.block_id === VALIDATION_BLOCK);
  return blocks.filter(
    ({ block_id }) => !HIDDEN_BLOCKS.has(block_id) || (!merged && block_id.startsWith("validate.")),
  );
}
