// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/groupCombinations.ts — how many combinations an executable group
// stands for, and where its members sit in the frame (plan_phase7.md §6.7, DATA_MODEL.md §9.6).
import type { Rect } from "../nodeGeometry";
import type { NodeStatus } from "./nodeStatus";

export type GroupKind = "best_of" | "one_of" | "all_of";

export interface GroupMember {
  id: string;
  label: string;
  /** How many settings of the block are tried (its value pills multiplied); 1 without any. */
  tries?: number;
  /** Locked or warning, so that a folded group does not hide it. */
  status?: NodeStatus;
  /** A scaling step, which `scaling_last` keeps behind all others. */
  scaling?: boolean;
  /** The member is itself a group; `tries` is then not used. */
  group?: ExecutableGroup;
}

/** Option names as in the pipeline file. */
export interface ExecutableGroup {
  id: string;
  kind: GroupKind;
  members: readonly GroupMember[];
  /** Best of: steps may be left out. On unless turned off. */
  allow_skip?: boolean;
  /** Best of: scaling only comes after the other steps. On unless turned off. */
  scaling_last?: boolean;
  /** One of: using no member is an option too. Off unless turned on. */
  allow_none?: boolean;
}

/** A group with more combinations than this is refused. */
export const MAX_COMBINATIONS = 1000;

/** Ways to use something, and whether using nothing is one more way. */
interface Ways {
  used: number;
  none: boolean;
}

/** Every order of every allowed selection of `members`; selecting none of them counts as well. */
function orderings(members: readonly Ways[]): number {
  // bySize[k]: ways to select k members and their settings, before ordering them.
  let bySize = [1];
  for (const { used, none } of members) {
    const before = bySize;
    bySize = Array.from(
      { length: before.length + 1 },
      (_, k) => (none ? (before[k] ?? 0) : 0) + used * (before[k - 1] ?? 0),
    );
  }
  let orders = 1;
  return bySize.reduce((sum, ways, k) => {
    orders *= Math.max(1, k);
    return sum + ways * orders;
  }, 0);
}

function waysOf(group: ExecutableGroup): Ways {
  const { kind, allow_skip = true, scaling_last = true, allow_none = false } = group;
  const members = group.members.map((m) => ({
    scaling: m.scaling === true,
    ...(m.group === undefined ? { used: m.tries ?? 1, none: false } : waysOf(m.group)),
  }));
  if (kind === "one_of") {
    return {
      used: members.reduce((sum, m) => sum + m.used, 0),
      none: allow_none || members.some((m) => m.none),
    };
  }
  if (kind === "all_of") {
    const none = members.every((m) => m.none);
    const all = members.reduce((product, m) => product * (m.used + (m.none ? 1 : 0)), 1);
    return { used: all - (none ? 1 : 0), none };
  }
  const steps = members.map((m) => ({ ...m, none: m.none || allow_skip }));
  const none = steps.every((m) => m.none);
  const all = scaling_last
    ? orderings(steps.filter((m) => !m.scaling)) * orderings(steps.filter((m) => m.scaling))
    : orderings(steps);
  return { used: all - (none ? 1 : 0), none };
}

/** The fixed chains the group expands to, "no step at all" included where that is allowed. */
export function countGroupCombinations(group: ExecutableGroup): number {
  if (group.members.length === 0) return 0;
  const { used, none } = waysOf(group);
  return used + (none ? 1 : 0);
}

/** "Best of" and "One of" have nothing to choose from with fewer than two members. */
export const lacksMembers = ({ kind, members }: ExecutableGroup) =>
  kind !== "all_of" && members.length < 2;

// ---- Frame geometry, in px from the frame's top-left corner ----

const TITLE_HEIGHT = 36;
const PADDING = 18;
/** Room left and right of the members: one_of draws its fork there, all_of its wires. */
const SIDE = { best_of: 18, one_of: 38, all_of: 38 } as const;
const GAP = { best_of: 16, one_of: 14, all_of: 40 } as const;
/** Wide enough for the title and the count beside it. */
const MIN_WIDTH = 220;

export interface GroupLayout {
  width: number;
  height: number;
  members: Rect[];
}

/** "One of" stacks its members; the others stand in a row. */
export function groupLayout(
  kind: GroupKind,
  sizes: readonly { width: number; height: number }[],
): GroupLayout {
  const stacked = kind === "one_of";
  const gaps = GAP[kind] * Math.max(0, sizes.length - 1);
  const total = (key: "width" | "height") => sizes.reduce((sum, s) => sum + s[key], gaps);
  const largest = (key: "width" | "height") => Math.max(0, ...sizes.map((s) => s[key]));
  const innerWidth = stacked ? largest("width") : total("width");
  const innerHeight = stacked ? total("height") : largest("height");
  const width = Math.max(MIN_WIDTH, innerWidth + 2 * SIDE[kind]);
  let along = stacked ? TITLE_HEIGHT : (width - innerWidth) / 2;
  const members = sizes.map((size): Rect => {
    const at = along;
    along += (stacked ? size.height : size.width) + GAP[kind];
    return stacked
      ? { left: (width - size.width) / 2, top: at, ...size }
      : { left: at, top: TITLE_HEIGHT, ...size };
  });
  return { width, height: TITLE_HEIGHT + innerHeight + PADDING, members };
}
