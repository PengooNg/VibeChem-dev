// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/autoLayout.ts — canvas DAG auto-layout with @dagrejs/dagre (TASKS.md
// T6.17a): left-to-right ranks, blocks placed by their top-left corner as React Flow expects.
import dagre from "@dagrejs/dagre";
import type { Edge, XYPosition } from "@xyflow/react";

import type { PipelineNode } from "@/state/pipeline";

import { CARD_HEIGHT, CARD_WIDTH } from "./nodeGeometry";

/** Block size used before React Flow has measured it. */
const FALLBACK = { width: CARD_WIDTH, height: CARD_HEIGHT };
/** Between two rows is room for the settings and a tag under one card and the settings over the next. */
const LAYOUT = { rankdir: "LR", nodesep: 80, ranksep: 80, marginx: 40, marginy: 40 } as const;

/** An outermost executable group: one box, whose blocks keep their places in it. */
export interface LayoutBox {
  id: string;
  width: number;
  height: number;
  /** The top-left corner of each block, from the corner of the box. */
  places: Readonly<Record<string, XYPosition>>;
}

/** New top-left positions for every node and every box, keyed by id. */
export function autoLayout(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  boxes: readonly LayoutBox[] = [],
): Record<string, XYPosition> {
  if (nodes.length === 0 && boxes.length === 0) return {};
  const boxOf = new Map(boxes.flatMap((b) => Object.keys(b.places).map((id) => [id, b.id])));
  const units = [
    ...nodes
      .filter((n) => !boxOf.has(n.id))
      .map((n) => ({
        id: n.id,
        width: n.measured?.width ?? FALLBACK.width,
        height: n.measured?.height ?? FALLBACK.height,
      })),
    ...boxes,
  ];
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ ...LAYOUT });
  graph.setDefaultEdgeLabel(() => ({}));
  const sizes = new Map<string, { width: number; height: number }>();
  for (const { id, width, height } of units) {
    sizes.set(id, { width, height });
    graph.setNode(id, { width, height });
  }
  for (const edge of edges) {
    const source = boxOf.get(edge.source) ?? edge.source;
    const target = boxOf.get(edge.target) ?? edge.target;
    if (source !== target && sizes.has(source) && sizes.has(target)) graph.setEdge(source, target);
  }
  dagre.layout(graph);
  const out: Record<string, XYPosition> = {};
  for (const { id, width, height } of units) {
    const at = graph.node(id) as { x: number; y: number };
    // Dagre gives the centre; React Flow positions the top-left corner.
    out[id] = { x: Math.round(at.x - width / 2), y: Math.round(at.y - height / 2) };
  }
  for (const { id, places } of boxes) {
    const { x, y } = out[id] ?? { x: 0, y: 0 };
    for (const [leaf, at] of Object.entries(places)) out[leaf] = { x: x + at.x, y: y + at.y };
  }
  return out;
}
