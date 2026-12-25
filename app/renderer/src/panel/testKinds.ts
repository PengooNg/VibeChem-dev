// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/testKinds.ts — the kinds of test a Validation block takes, for the "+" on the
// canvas and in the Block panel, and what adding one does (plan_phase7.md §6.3).
import type { TFunction } from "i18next";

import type { AddItem } from "@/canvas/stage7/AddMenu";
import { flatTests, freshTestId, type ValidationTest, withInnerFolds } from "@/state/pipeline";

const TEST_KINDS: readonly { type: string; name: string; params?: ValidationTest["params"] }[] = [
  { type: "kfold", name: "5-fold CV", params: { k: 5 } },
  { type: "repeated_kfold", name: "Repeated k-fold" },
  { type: "group_kfold", name: "Group k-fold" },
  { type: "venetian", name: "Venetian blinds" },
  { type: "contiguous", name: "Contiguous blocks" },
  { type: "loo", name: "Leave-one-out" },
  { type: "monte_carlo", name: "Monte Carlo" },
  { type: "from_column", name: "From a column", params: { column: "" } },
  { type: "test_set", name: "Test set" },
  { type: "permutation", name: "Permutation" },
];

/** What can be added beside `tests`: a block has one test set at most. */
export const testItems = (tests: readonly ValidationTest[], t: TFunction): AddItem[] =>
  TEST_KINDS.map(({ type, name }) => ({
    id: type,
    label: t(`panel.validation.kind.${type}`, { defaultValue: name }),
    ...(type === "test_set" && flatTests(tests).some((test) => test.type === type)
      ? { offReason: t("panel.validation.kind_added", { defaultValue: "Already added" }) }
      : {}),
  }));

/** `tests` with a new one at the end, and its id. `chooses`: something before the block is open. */
export function addTest(
  tests: readonly ValidationTest[],
  type: string,
  chooses: boolean,
): { tests: ValidationTest[]; id: string } {
  const id = freshTestId(tests);
  const params = TEST_KINDS.find((kind) => kind.type === type)?.params ?? {};
  const all = [...tests, { id, type, params }];
  // A test set cannot choose: with something open it gets folds inside.
  return { id, tests: chooses && type === "test_set" ? withInnerFolds(all, id) : all };
}
