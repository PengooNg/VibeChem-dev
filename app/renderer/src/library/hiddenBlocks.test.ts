// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/hiddenBlocks.test.ts — which blocks are no longer offered.
import { describe, expect, it } from "vitest";

import { HIDDEN_BLOCKS, listedBlocks } from "./hiddenBlocks";

const list = (...ids: string[]) =>
  listedBlocks(ids.map((block_id) => ({ block_id }))).map((b) => b.block_id);

describe("listedBlocks", () => {
  it("leaves out the 17 blocks that a newer one replaces, not ISO 12099 or Compare", () => {
    expect(HIDDEN_BLOCKS.size).toBe(17);
    const kept = [
      "preprocess.scale",
      "validate.validation",
      "validate.iso12099",
      "validate.compare",
      "model.pls",
    ];
    expect(list(...kept, ...HIDDEN_BLOCKS)).toEqual(kept);
  });

  it("keeps the single tests while there is no Validation block to hold them", () => {
    expect(list("validate.kfold", "preprocess.pareto")).toEqual(["validate.kfold"]);
  });
});
