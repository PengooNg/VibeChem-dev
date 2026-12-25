// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/groupCombinations.ts — how many combinations an executable group
// stands for, and where its members sit in the frame (plan_phase7.md §6.7, DATA_MODEL.md §9.6).
import { CARD_HEIGHT, type Rect } from "../nodeGeometry";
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
  /** Best of: pairs of members that stay together in this order. */
  ties?: readonly (readonly [first: string, second: string])[];
}

/** A group with more combinations than this is refused. */
export const MAX_COMBINATIONS = 1000;

/**
 * Combinations of a part of the way by how they end: with another step, with a scaling step, or with
 * no step at all (0 or 1). The same sums as `Size` of the engine (graph/groups.py).
 */
interface Size {
  plain: number;
  scaling: number;
  empty: number;
}
const totalOf = (size: Size) => size.plain + size.scaling + size.empty;

/** The members one after another, each of them used. */
const inOrder = (parts: readonly Size[]): Size =>
  parts.reduce(
    (before, next) => ({
      plain: totalOf(before) * next.plain + before.plain * next.empty,
      scaling: totalOf(before) * next.scaling + before.scaling * next.empty,
      empty: before.empty * next.empty,
    }),
    { plain: 0, scaling: 0, empty: 1 },
  );

const factorial = (n: number): number => (n < 2 ? 1 : n * factorial(n - 1));

/** The parts in every order, each used once or, where that is allowed, left out. */
function inAnyOrder(parts: readonly Size[], allowSkip: boolean, scalingLast: boolean): Size {
  /** `ways[j][k]`: choices of j parts that end plain and k that end with scaling. */
  let ways = [[1]];
  for (const part of parts) {
    const before = ways;
    const at = (j: number, k: number) => before[j]?.[k] ?? 0;
    const skip = allowSkip || part.empty > 0 ? 1 : 0;
    ways = Array.from({ length: before.length + 1 }, (_, j) =>
      Array.from(
        { length: before.length + 1 },
        (__, k) => at(j, k) * skip + at(j - 1, k) * part.plain + at(j, k - 1) * part.scaling,
      ),
    );
  }
  const sum = { plain: 0, scaling: 0, empty: ways[0]?.[0] ?? 0 };
  ways.forEach((row, j) => {
    row.forEach((n, k) => {
      if (j + k === 0) return;
      if (scalingLast) {
        sum[k > 0 ? "scaling" : "plain"] += n * factorial(j) * factorial(k);
      } else {
        const ending = n * factorial(j + k - 1); // orders with one given part at the end
        sum.plain += j * ending;
        sum.scaling += k * ending;
      }
    });
  });
  return sum;
}

/** The members that stay together, in order. A tie that cannot hold beside the ones before it does not count. */
function sequences({ members, ties = [] }: ExecutableGroup): GroupMember[][] {
  const after = new Map<string, string>();
  const tied = new Set<string>();
  for (const [first, second] of ties) {
    let last = second;
    while (after.has(last)) last = after.get(last) ?? last;
    if (after.has(first) || tied.has(second) || last === first) continue;
    after.set(first, second);
    tied.add(second);
  }
  const byId = new Map(members.map((m) => [m.id, m]));
  return members
    .filter((m) => !tied.has(m.id))
    .map((start) => {
      const row = [start];
      for (const m of row) {
        const next = byId.get(after.get(m.id) ?? "");
        if (next !== undefined) row.push(next);
      }
      return row;
    });
}

function sizeOf({ group, tries = 1, scaling }: GroupMember): Size {
  if (group !== undefined) return groupSize(group);
  return scaling === true
    ? { plain: 0, scaling: tries, empty: 0 }
    : { plain: tries, scaling: 0, empty: 0 };
}

function groupSize(group: ExecutableGroup): Size {
  const { kind, members, allow_skip = true, scaling_last = true, allow_none = false } = group;
  if (kind === "all_of") return inOrder(members.map(sizeOf));
  if (kind === "one_of") {
    const sizes = members.map(sizeOf);
    const sum = (key: "plain" | "scaling") => sizes.reduce((total, size) => total + size[key], 0);
    const none = allow_none || sizes.some((size) => size.empty > 0);
    return { plain: sum("plain"), scaling: sum("scaling"), empty: none ? 1 : 0 };
  }
  const parts = sequences(group).map((row) => inOrder(row.map(sizeOf)));
  const [only] = parts;
  // Everything tied leaves nothing to choose: that is an "All of".
  return only !== undefined && parts.length === 1
    ? only
    : inAnyOrder(parts, allow_skip, scaling_last);
}

/** The fixed chains the group expands to, "no step at all" included where that is allowed. */
export function countGroupCombinations(group: ExecutableGroup): number {
  return group.members.length === 0 ? 0 : totalOf(groupSize(group));
}

/** Can a tie still make fewer combinations: does a "Best of" here have steps that are not tied? */
export const canTie = (group: ExecutableGroup): boolean =>
  (group.kind === "best_of" && sequences(group).length > 1) ||
  group.members.some((m) => m.group !== undefined && canTie(m.group));

/**
 * Fewer members than the engine takes: "Best of" and "One of" have nothing to choose from with one,
 * unless using none is an option.
 */
export const lacksMembers = ({ kind, members, allow_none = false }: ExecutableGroup) =>
  members.length < (kind === "all_of" || (kind === "one_of" && allow_none) ? 1 : 2);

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
  // An empty frame is as high as one with a card: it is a place to drop one.
  const innerHeight =
    sizes.length === 0 ? CARD_HEIGHT : stacked ? total("height") : largest("height");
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
