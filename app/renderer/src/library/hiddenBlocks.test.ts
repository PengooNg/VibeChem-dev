// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/hiddenBlocks.test.ts — which blocks are no longer offered.
import { describe, expect, it } from "vitest";

import { HIDDEN_BLOCKS, listedBlocks } from "./hiddenBlocks";

const list = (...ids: string[]) =>
  listedBlocks(ids.map((block_id) => ({ block_id }))).map((b) => b.block_id);

describe("listedBlocks", () => {
  it("leaves out the 18 retired blocks, not the Validation block or ISO 12099", () => {
    expect(HIDDEN_BLOCKS.size).toBe(18);
    expect(HIDDEN_BLOCKS.has("validate.compare")).toBe(true);
    const kept = ["preprocess.scale", "validate.validation", "validate.iso12099", "model.pls"];
    expect(list(...kept, ...HIDDEN_BLOCKS)).toEqual(kept);
  });

  it("leaves out the group tests only where both t-test and ANOVA replace them", () => {
    const parts = ["stats.ttest", "stats.anova"];
    expect(list("stats.group_tests", ...parts)).toEqual(parts);
    for (const part of parts) {
      expect(list("stats.group_tests", part)).toEqual(["stats.group_tests", part]);
    }
    expect(list("stats.group_tests")).toEqual(["stats.group_tests"]);
  });

  it("keeps the single tests while there is no Validation block to hold them", () => {
    expect(list("validate.kfold", "preprocess.pareto")).toEqual(["validate.kfold"]);
  });
});
