// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/testKinds.test.ts — the kinds of test a Validation block adds, and the
// default parameters each starts with.
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { TEST_ENTRIES } from "@/library/hiddenBlocks";

import { addTest, testItems } from "./testKinds";

const t = ((_key: string, options?: { defaultValue?: string }) =>
  options?.defaultValue ?? _key) as unknown as TFunction;

describe("test kinds", () => {
  it("calls the k-fold test k-fold CV, with k = 5 by default", () => {
    expect(testItems([], t).find((item) => item.id === "kfold")?.label).toBe("k-fold CV");
    expect(TEST_ENTRIES.find(([type]) => type === "kfold")?.[1]).toBe("k-fold CV");
    const added = addTest([], "kfold", false);
    expect(added.tests).toEqual([{ id: "t1", type: "kfold", params: { k: 5 } }]);
  });
});
