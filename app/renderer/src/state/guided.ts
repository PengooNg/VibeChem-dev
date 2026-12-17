// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/guided.ts — read-only helpers for the Guided view (T6.16): the topological
// step order and the replicate-split warnings. Pure and side-effect free: inputs are never mutated.
import type { Edge } from "@xyflow/react";

import type { PipelineNode } from "./pipeline";

/** Blocks whose row splits ignore replicate groups; the fix is `validate.group_kfold`. */
export const GROUP_BLIND_BLOCKS: readonly string[] = [
  "validate.kfold",
  "validate.venetian_blinds",
  "validate.contiguous_blocks",
  "validate.repeated_kfold",
];

/** A fold block that splits grouped data at random, and the largest group count upstream. */
export interface ReplicateWarning {
  nodeId: string;
  nGroups: number;
}

/** Translation keys read by the Guided view (kept here so the catalog check sees them). */
export const GUIDED_KEYS = {
  mode_label: "guided.mode_label",
  canvas: "guided.canvas",
  guided: "guided.guided",
  title: "guided.title",
  steps: "guided.steps",
  step: "guided.step",
  warnings: "guided.warnings",
  replicates: "guided.replicates",
  no_issues: "guided.no_issues",
  empty: "guided.empty",
  select_hint: "guided.select_hint",
} as const;

/** Deterministic tie-break: x, then y, then id. */
function byPosition(a: PipelineNode, b: PipelineNode): number {
  if (a.position.x !== b.position.x) return a.position.x - b.position.x;
  if (a.position.y !== b.position.y) return a.position.y - b.position.y;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Steps in topological order (Kahn). Ties, and any node left behind by a cycle, fall back to
 * position.x, then position.y, then id, so equal inputs always give equal outputs.
 */
export function guidedOrder(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
): PipelineNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const next = new Map<string, string[]>();
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
    const list = next.get(e.source);
    if (list === undefined) next.set(e.source, [e.target]);
    else list.push(e.target);
  }
  const queue = nodes.filter((n) => indegree.get(n.id) === 0).sort(byPosition);
  const ordered: PipelineNode[] = [];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const node = queue.shift() as PipelineNode;
    ordered.push(node);
    seen.add(node.id);
    for (const target of next.get(node.id) ?? []) {
      const left = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, left);
      if (left !== 0) continue;
      const nextNode = byId.get(target);
      if (nextNode === undefined) continue;
      queue.push(nextNode);
      queue.sort(byPosition);
    }
  }
  const cyclic = nodes.filter((n) => !seen.has(n.id)).sort(byPosition);
  return [...ordered, ...cyclic];
}

/** Whether a fold block ignores replicate groups. */
function ignoresGroups(node: PipelineNode): boolean {
  const blockId = node.data.blockId;
  if (GROUP_BLIND_BLOCKS.includes(blockId)) return true;
  return blockId === "validate.monte_carlo" && node.data.params?.group_aware === false;
}

/**
 * Replicate warnings, ordered by node id. `datasets` maps `dataset_id` → `n_groups` for datasets
 * that carry replicate groups; a fold block warns when a `data.dataset` node upstream of it names
 * one of them.
 */
export function replicateWarnings(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  datasets: ReadonlyMap<string, number>,
): ReplicateWarning[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, string[]>();
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    const list = incoming.get(e.target);
    if (list === undefined) incoming.set(e.target, [e.source]);
    else list.push(e.source);
  }
  const warnings: ReplicateWarning[] = [];
  for (const node of nodes) {
    if (!ignoresGroups(node)) continue;
    const seen = new Set<string>([node.id]);
    const stack = [...(incoming.get(node.id) ?? [])];
    let nGroups: number | null = null;
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      const up = byId.get(id);
      if (up === undefined) continue;
      if (up.data.blockId === "data.dataset") {
        const datasetId = up.data.params?.dataset_id;
        if (typeof datasetId === "string") {
          const groups = datasets.get(datasetId);
          if (groups !== undefined && (nGroups === null || groups > nGroups)) nGroups = groups;
        }
      }
      for (const source of incoming.get(id) ?? []) stack.push(source);
    }
    if (nGroups !== null) warnings.push({ nodeId: node.id, nGroups });
  }
  warnings.sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
  return warnings;
}
