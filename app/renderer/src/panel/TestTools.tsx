// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/TestTools.tsx — the tests of a Validation block as a stack of chips, the inner
// one under its outer test, each with how many folds it makes; and below them what adds, removes,
// moves and nests them, as the pills do on the canvas (plan_phase7.md §6.3).
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AddMenu } from "@/canvas/stage7/AddMenu";
import { flattenPills, removePill, reorderPill, takesInner } from "@/canvas/stage7/pillLayout";
import { type ValidationTest, withInnerFolds } from "@/state/pipeline";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { FOCUS, ICON_BUTTON } from "./FieldRow";
import { addTest, testItems } from "./testKinds";
import { foldCount } from "./useJobSize";

export function TestTools({
  tests,
  edited,
  testShare = null,
  chooses,
  onSelect,
  onChange,
}: {
  tests: readonly ValidationTest[];
  /** The test the panel shows. */
  edited: ValidationTest;
  /** Share of the samples in the test set; `null` where a column says it. */
  testShare?: number | null;
  /** Something before the block is still open: a new test set gets folds inside. */
  chooses: boolean;
  /** Another test to show. */
  onSelect: (id: string) => void;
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
  /** "5 folds" or "25%"; nothing where the data decide it. */
  const summaryOf = (test: ValidationTest): string => {
    if (test.type === "test_set") {
      return testShare === null
        ? ""
        : t("panel.preview.percent", {
            n: Number((testShare * 100).toPrecision(3)),
            defaultValue: "{{n, number}}%",
          });
    }
    const count = foldCount(test);
    return count === null
      ? ""
      : t("panel.validation.fold_count", {
          count,
          defaultValue_one: "{{count, number}} fold",
          defaultValue_other: "{{count, number}} folds",
        });
  };
  const chip = (test: ValidationTest, inner: boolean) => {
    const name = t(`panel.validation.kind.${test.type}`, { defaultValue: test.type });
    const summary = summaryOf(test);
    return (
      <button
        type="button"
        aria-pressed={test.id === edited.id}
        onClick={() => {
          onSelect(test.id);
        }}
        className={cn(
          "text-muted-foreground hover:text-foreground hover:bg-hover flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border px-2 text-left text-xs",
          "aria-pressed:border-primary aria-pressed:bg-selected aria-pressed:text-foreground",
          "transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
          FOCUS,
        )}
      >
        <span className="min-w-0 flex-1 font-medium break-words">
          {inner ? t("panel.validation.inner", { name, defaultValue: "{{name}} (inner)" }) : name}
        </span>{" "}
        {summary !== "" && <span className="shrink-0 tabular-nums">{summary}</span>}
      </button>
    );
  };
  const tools = (
    <div className="flex flex-wrap items-center gap-1.5">
      <AddMenu
        items={testItems(tests, t)}
        onAdd={(type) => {
          const added = addTest(tests, type, chooses);
          onChange(added.tests, added.id);
        }}
      >
        <Button className="px-2 text-xs">
          <Plus aria-hidden size={14} />
          {t("panel.validation.add_test", { defaultValue: "Add outer" })}
        </Button>
      </AddMenu>
      {isOuter && edited.inner !== undefined && (
        <Button
          className="px-2 text-xs"
          onClick={() => {
            onChange(removePill(tests, edited.inner?.id ?? ""), edited.id);
          }}
        >
          {t("panel.validation.remove_inner", { defaultValue: "Remove inner" })}
        </Button>
      )}
      {isOuter && takesInner(edited) && (
        <Button
          className="px-2 text-xs"
          onClick={() => {
            onChange(withInnerFolds(tests, edited.id), edited.id);
          }}
        >
          <Plus aria-hidden size={14} />
          {t("panel.validation.nest_inner", { defaultValue: "Add inner" })}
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
            ? t("panel.validation.last_test", { defaultValue: "Keep at least one test." })
            : undefined
        }
        onClick={remove}
      >
        <Trash2 aria-hidden size={14} />
        {t("panel.validation.remove_test", { defaultValue: "Remove" })}
      </Button>
    </div>
  );
  return (
    <div
      role="group"
      aria-label={t("panel.validation.edit_tests", { defaultValue: "Change the tests" })}
      className="flex flex-col gap-2"
    >
      <ul
        aria-label={t("panel.validation.tests", { defaultValue: "Tests" })}
        className="m-0 flex list-none flex-col gap-1 p-0"
      >
        {tests.map((test) => (
          <li key={test.id} className="flex flex-col gap-1">
            <span className="flex">{chip(test, false)}</span>
            {test.inner !== undefined && (
              <span className="ml-3 flex border-l pl-2">{chip(test.inner, true)}</span>
            )}
          </li>
        ))}
      </ul>
      {tools}
    </div>
  );
}
