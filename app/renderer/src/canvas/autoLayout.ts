// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/autoLayout.ts — canvas DAG auto-layout with @dagrejs/dagre (TASKS.md
// T6.17a): left-to-right ranks, blocks placed by their top-left corner as React Flow expects.
import dagre from "@dagrejs/dagre";
import type { Edge, XYPosition } from "@xyflow/react";

import type { Group, PipelineNode } from "@/state/pipeline";

/** Block size used before React Flow has measured it (near-zoom `w-48` = 192 px). */
const FALLBACK = { width: 192, height: 112 };
const LAYOUT = { rankdir: "LR", nodesep: 48, ranksep: 80, marginx: 40, marginy: 40 } as const;

/** New top-left positions for every node, keyed by node id. */
export function autoLayout(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  groups?: readonly Group[],
): Record<string, XYPosition> {
  void groups; // groups do not change the DAG ranks of their member blocks
  if (nodes.length === 0) return {};
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ ...LAYOUT });
  graph.setDefaultEdgeLabel(() => ({}));
  const sizes = new Map<string, { width: number; height: number }>();
  for (const node of nodes) {
    const size = {
      width: node.measured?.width ?? FALLBACK.width,
      height: node.measured?.height ?? FALLBACK.height,
    };
    sizes.set(node.id, size);
    graph.setNode(node.id, size);
  }
  for (const edge of edges) {
    if (sizes.has(edge.source) && sizes.has(edge.target)) {
      graph.setEdge(edge.source, edge.target);
    }
  }
  dagre.layout(graph);
  const out: Record<string, XYPosition> = {};
  for (const node of nodes) {
    const size = sizes.get(node.id) ?? FALLBACK;
    const at = graph.node(node.id) as { x: number; y: number };
    // Dagre gives the centre; React Flow positions the top-left corner.
    out[node.id] = {
      x: Math.round(at.x - size.width / 2),
      y: Math.round(at.y - size.height / 2),
    };
  }
  return out;
}
