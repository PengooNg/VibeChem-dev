// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/TestTools.tsx — adds, removes, moves and nests the tests of a Validation block
// from the Block panel, as its pills do on the canvas (plan_phase7.md §6.3).
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AddMenu } from "@/canvas/stage7/AddMenu";
import { flattenPills, removePill, reorderPill, takesInner } from "@/canvas/stage7/pillLayout";
import { type ValidationTest, withInnerFolds } from "@/state/pipeline";
import { Button } from "@/ui/Button";

import { ICON_BUTTON } from "./FieldRow";
import { addTest, testItems } from "./testKinds";

export function TestTools({
  tests,
  edited,
  chooses,
  onChange,
}: {
  tests: readonly ValidationTest[];
  /** The test the panel shows. */
  edited: ValidationTest;
  /** Something before the block is still open: a new test set gets folds inside. */
  chooses: boolean;
  /** The tests after a change, and the test to show then. */
  onChange: (tests: readonly ValidationTest[], shown: string) => void;
}) {
  const { t } = useTranslation();
  const at = tests.indexOf(edited);
  const isOuter = at >= 0;
  const remove = () => {
    const index = flattenPills(tests).findIndex(({ pill }) => pill.id === edited.id);
    const left = removePill(tests, edited.id);
    const all = flattenPills(left);
    onChange(left, (all[index] ?? all.at(-1))?.pill.id ?? "");
  };
  const move = (by: -1 | 1) => () => {
    onChange(reorderPill(tests, edited.id, by), edited.id);
  };
  const up = t("panel.validation.move_up", { defaultValue: "Move up" });
  const down = t("panel.validation.move_down", { defaultValue: "Move down" });
  return (
    <div
      role="group"
      aria-label={t("panel.validation.edit_tests", { defaultValue: "Change the tests" })}
      className="flex flex-wrap items-center gap-1.5"
    >
      <AddMenu
        items={testItems(tests, t)}
        onAdd={(type) => {
          const added = addTest(tests, type, chooses);
          onChange(added.tests, added.id);
        }}
      >
        <Button className="px-2 text-xs">
          <Plus aria-hidden size={14} />
          {t("panel.validation.add_test", { defaultValue: "Add test" })}
        </Button>
      </AddMenu>
      {isOuter && edited.inner !== undefined && (
        <Button
          className="px-2 text-xs"
          onClick={() => {
            onChange(removePill(tests, edited.inner?.id ?? ""), edited.id);
          }}
        >
          {t("panel.validation.remove_inner", { defaultValue: "Remove inner folds" })}
        </Button>
      )}
      {isOuter && takesInner(edited) && (
        <Button
          className="px-2 text-xs"
          onClick={() => {
            onChange(withInnerFolds(tests, edited.id), edited.id);
          }}
        >
          {t("panel.validation.nest_inner", { defaultValue: "Add inner folds" })}
        </Button>
      )}
      {tests.length > 1 && (
        <>
          <button
            type="button"
            aria-label={up}
            title={up}
            disabled={at < 1}
            onClick={move(-1)}
            className={ICON_BUTTON}
          >
            <ArrowUp aria-hidden size={16} />
          </button>
          <button
            type="button"
            aria-label={down}
            title={down}
            disabled={!isOuter || at === tests.length - 1}
            onClick={move(1)}
            className={ICON_BUTTON}
          >
            <ArrowDown aria-hidden size={16} />
          </button>
        </>
      )}
      <Button
        // Apart from the others: it takes something away (C1b).
        className="ml-auto px-2 text-xs"
        disabled={isOuter && tests.length < 2}
        title={
          isOuter && tests.length < 2
            ? t("panel.validation.last_test", { defaultValue: "Validation needs one test." })
            : undefined
        }
        onClick={remove}
      >
        <Trash2 aria-hidden size={14} />
        {t("panel.validation.remove_test", { defaultValue: "Remove" })}
      </Button>
    </div>
  );
}
