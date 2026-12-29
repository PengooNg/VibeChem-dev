// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/ProblemsTab.tsx — what keeps the pipeline from giving good results: the
// problems validation found and the blocks that failed. A click shows the block, and opens its settings
// where they are what must change.
import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { usePanel } from "@/panel/panelState";

import { showNode } from "./nodes";
import type { ProblemItem } from "./useProblems";

const ROW = "flex min-h-8 w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs";

export function ProblemsTab({ problems }: { problems: readonly ProblemItem[] }) {
  const { t } = useTranslation();
  if (problems.length === 0) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <CircleCheck aria-hidden size={16} className="text-state-done shrink-0" />
        {t("right_drawer.problems.none", { defaultValue: "No problems found." })}
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-1">
      {problems.map(({ id, nodeId, severity, block, message, inSettings }) => {
        const isError = severity === "error";
        const Icon = isError ? CircleX : TriangleAlert;
        const content = (
          <>
            <Icon
              role="img"
              aria-label={
                isError
                  ? t("right_drawer.problems.error", { defaultValue: "Error" })
                  : t("right_drawer.problems.warning", { defaultValue: "Warning" })
              }
              size={16}
              className={`mt-0.5 shrink-0 ${isError ? "text-state-error" : "text-state-warning"}`}
            />
            <span className="min-w-0 flex-1 break-words">
              <span className="text-foreground block font-medium">{block}</span>
              <span className="text-muted-foreground block">{message}</span>
            </span>
          </>
        );
        return (
          <li key={id}>
            {nodeId === null ? (
              <div className={ROW}>{content}</div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  showNode(nodeId);
                  if (inSettings) usePanel.getState().openPanel(nodeId);
                }}
                className={`hover:bg-surface-2 focus-visible:outline-focus cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 ${ROW}`}
              >
                {content}
                <span className="text-primary shrink-0 font-medium">
                  {t(inSettings ? "right_drawer.problems.settings" : "right_drawer.problems.show")}
                </span>
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
