// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/blockFacts.ts — what every block card must know about the rest of the
// pipeline: the order of its wired ports, the inputs it lacks and the block that holds it up
// (plan_phase7.md §6.4). Worked out for all blocks at once, once per change: with every block
// searching for itself, 200 blocks froze the window for half a minute (audit F21).
import type { Edge } from "@xyflow/react";

import type { Schemas } from "@/api/client";
import { isEmptyDatasetId } from "@/data/importData";
import type { BlockSummary } from "@/library/useBlocks";
import {
  chainedEdges,
  type ExecGroup,
  leavesOf,
  outerGroup,
  type PipelineNode,
} from "@/state/pipeline";
import type { NodeRun } from "@/state/run";

import { orderConnectedPorts } from "./nodeGeometry";

type Issue = Schemas["Issue"];
type Port = BlockSummary["inputs"][number];
type Checked = { issues: readonly Issue[]; staleNodes: readonly string[] } | null;

/** `fn` with its last result kept: all blocks ask with the same arguments, and only one pays. */
function shared<A extends readonly unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let last: { args: A; result: R } | undefined;
  return (...args) => {
    if (last?.args.every((arg, i) => arg === args[i]) !== true)
      last = { args, result: fn(...args) };
    return last.result;
  };
}

/** The items under their key, in their order. */
function grouped<T>(items: readonly T[], keyOf: (item: T) => string | null | undefined) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key == null) continue;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

/** A dataset block without a real dataset id (including the template placeholder `"dataset"`). */
export const lacksData = (data: PipelineNode["data"]) =>
  data.blockId === "data.dataset" && isEmptyDatasetId(data.params?.["dataset_id"]);

/** The wired ports of every block, top to bottom on each side. */
export const wiredPorts = shared((edges: readonly Edge[], nodes: readonly PipelineNode[]) => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const [into, from] = [grouped(edges, (e) => e.target), grouped(edges, (e) => e.source)];
  const peers = (ids: readonly string[]) => [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  return new Map(
    nodes.map(({ id }) => {
      const [left, right] = [into.get(id) ?? [], from.get(id) ?? []];
      return [
        id,
        {
          left: orderConnectedPorts(left, peers(left.map((e) => e.source)), id, "left"),
          right: orderConnectedPorts(right, peers(right.map((e) => e.target)), id, "right"),
        },
      ];
    }),
  );
});

let keptIssues: ReadonlyMap<string, readonly Issue[]> = new Map();
/**
 * What the engine's last check says: its issues by block, and the blocks that are out of date. A
 * block with the same issues as before keeps its list: every edit asks for a new check, and only
 * the blocks it says something new about are drawn again.
 */
export const checkByNode = shared((checked: Checked) => {
  const kept = keptIssues;
  keptIssues = new Map(
    [...grouped(checked?.issues ?? [], (i) => i.node_id)].map(([id, list]) => {
      const old = kept.get(id);
      return [id, old !== undefined && JSON.stringify(old) === JSON.stringify(list) ? old : list];
    }),
  );
  return { issues: keptIssues, stale: new Set(checked?.staleNodes) };
});

/** The engine's errors on a block; its missing-input ones lag behind `BlockFacts.missing`. */
export const engineErrors = (issues: readonly Issue[]) =>
  issues.filter((i) => i.severity === "error" && i.code !== "PIPELINE_REQUIRED_INPUT_MISSING");

/** The blocks whose last run failed, as one string: it stays equal while a run only progresses. */
export const failedNodes = shared((runs: Readonly<Record<string, NodeRun>>) =>
  Object.keys(runs)
    .filter((id) => runs[id]?.state === "error")
    .join("\n"),
);

export interface BlockFacts {
  /**
   * Required inputs without a wire, from the canvas itself, so they show and clear at once. A wire
   * into an executable group feeds all of its blocks; without one only the first block asks for it.
   */
  missing: readonly Port[];
  /**
   * The locked block upstream that holds this one up: the nearest one that cannot run, else one
   * whose last run failed. Only that block shows the lock (§6.4, root cause only).
   */
  blockedBy: PipelineNode["data"] | undefined;
}

export const blockFacts = shared(
  (
    nodes: readonly PipelineNode[],
    edges: readonly Edge[],
    execGroups: readonly ExecGroup[],
    blocks: readonly BlockSummary[] | undefined,
    checked: Checked,
    failed: string,
  ): ReadonlyMap<string, BlockFacts> => {
    const wiresInto = grouped(edges, (e) => e.target);
    const missingOf = ({ id, data }: PipelineNode): readonly Port[] => {
      const inputs = blocks?.find((b) => b.block_id === data.blockId)?.inputs ?? [];
      const group = outerGroup(id, execGroups);
      const mates = group === null ? [id] : leavesOf(group.group_id, execGroups);
      const fed =
        mates[0] !== id ||
        mates.some((mate) => wiresInto.get(mate)?.some((e) => !mates.includes(e.source)) === true);
      return inputs.filter(
        (p, i) =>
          p.required &&
          !(group !== null && i === 0 && fed) &&
          wiresInto.get(id)?.some((e) => e.targetHandle === p.port_id) !== true,
      );
    };
    const { issues, stale } = checkByNode(checked);
    const dataOf = new Map(nodes.map((n) => [n.id, n.data]));
    const missing = new Map(nodes.map((n) => [n.id, missingOf(n)]));
    const locked = new Set(
      nodes
        .filter(
          ({ id, data }) =>
            lacksData(data) ||
            missing.get(id)?.length !== 0 ||
            engineErrors(issues.get(id) ?? []).length > 0,
        )
        .map((n) => n.id),
    );
    const failing = new Set(failed.split("\n").filter((id) => !stale.has(id)));

    const upstream = grouped(chainedEdges(edges, execGroups), (e) => e.target);
    const found = new Map<string, string | null>();
    const blockerOf = (id: string): string | null => {
      const known = found.get(id);
      if (known !== undefined) return known;
      found.set(id, null); // a loop in a damaged file ends here
      for (const { source } of upstream.get(id) ?? []) {
        const blocker = locked.has(source)
          ? source
          : (blockerOf(source) ?? (failing.has(source) ? source : null));
        if (blocker === null || blocker === id) continue;
        found.set(id, blocker);
        return blocker;
      }
      return null;
    };
    for (const { id } of nodes) blockerOf(id);
    // Such a loop cuts searches short: ask again for blocks without an answer until none gets one.
    const isAnswered = ({ id }: PipelineNode) =>
      found.get(id) === null && found.delete(id) && blockerOf(id) !== null;
    while (nodes.some(isAnswered));
    return new Map(
      nodes.map(({ id }) => [
        id,
        { missing: missing.get(id) ?? [], blockedBy: dataOf.get(blockerOf(id) ?? "") },
      ]),
    );
  },
);
