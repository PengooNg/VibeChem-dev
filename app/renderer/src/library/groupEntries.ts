// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/groupEntries.ts — the "Best of", "One of" and "All of" groups as entries of
// the block library (plan_phase7.md §6.7). A group has no block id: its entry has an id of its own.
import { ArrowRight, GitFork, Shuffle } from "lucide-react";

import { type ExecGroup, usePipeline } from "@/state/pipeline";

type Kind = ExecGroup["kind"];

export const GROUP_ICONS = { best_of: Shuffle, one_of: GitFork, all_of: ArrowRight } as const;

const PREFIX = "group:";
export const groupEntryId = (kind: Kind): string => PREFIX + kind;

/** The kind of group a library entry stands for; `null` for a block. */
export function groupKindOf(entryId: string): Kind | null {
  const kind = entryId.slice(PREFIX.length);
  return entryId.startsWith(PREFIX) && kind in GROUP_ICONS ? (kind as Kind) : null;
}

/** Add a group round the selected blocks, or an empty frame to fill. */
export function addGroup(kind: Kind): void {
  const { nodes, addExecGroup } = usePipeline.getState();
  addExecGroup(
    kind,
    nodes.filter((n) => n.selected === true).map((n) => n.id),
  );
}
