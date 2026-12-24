// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/nodeStatus.ts — the badge states of a node, a pill or a group
// (plan_phase7.md §6.4). Running is not one of them: it draws the outline.
import type { TFunction } from "i18next";

import type { Schemas } from "@/api/client";
import { issueText } from "@/api/errorText";

export interface NodeStatus {
  kind: "locked" | "wait" | "warning";
  /** Why, and what to do. */
  text: string;
  /** Wait for Run: runs it. */
  onTrigger?: () => void;
}

/** The badge for what the engine says about a part of a block: its errors, else its warnings. */
export function issueStatus(
  issues: readonly Schemas["Issue"][],
  blockId: string,
  t: TFunction,
): NodeStatus | undefined {
  if (issues.length === 0) return undefined;
  const errors = issues.filter((i) => i.severity === "error");
  const text = (errors.length > 0 ? errors : issues).map((i) => issueText(i, blockId, t));
  return errors.length > 0
    ? { kind: "locked", text: text.join(" ") }
    : { kind: "warning", text: [t("canvas.check_result"), ...text].join(" ") };
}

const SEVERITY = { locked: 3, wait: 2, warning: 1 } as const;

/** The most severe one: Locked, then Wait for Run, then Warning; the first among equals. */
export function worstStatus(statuses: readonly (NodeStatus | undefined)[]): NodeStatus | undefined {
  return statuses.reduce(
    (worst, s) =>
      s !== undefined && (worst === undefined || SEVERITY[s.kind] > SEVERITY[worst.kind])
        ? s
        : worst,
    undefined,
  );
}
