// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/nodeStatus.ts — the badge states of a node, a pill or a group
// (plan_phase7.md §6.4). Running is not one of them: it draws the outline.

export interface NodeStatus {
  kind: "locked" | "wait" | "warning";
  /** Why, and what to do. */
  text: string;
  /** Wait for Run: runs it. */
  onTrigger?: () => void;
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
