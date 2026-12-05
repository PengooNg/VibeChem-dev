// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/pipeline.ts — the pipeline drawn on the canvas: nodes, positions, edges.
//
// Nodes and edges are kept in React Flow's own shapes (the usual zustand + React Flow pattern);
// node ids `nd_<n>` and edge ids `eg_<n>` follow DATA_MODEL.md §2.6. `load` and `toDocument`
// convert from and to the saved pipeline document (§2.6, §6.3), keeping what the canvas does not
// edit (params, labels, block versions) so a reload is unchanged.
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type XYPosition,
} from "@xyflow/react";
import { create } from "zustand";

import type { Schemas } from "@/api/client";

export type PipelineFile = Schemas["PipelineFile"];
type Params = PipelineFile["nodes"][number]["params"];

export type PipelineNode = Node<
  { blockId: string; params?: Params; label?: string | null; blockVersion?: string },
  "library"
>;
/** The saved document's own fields; `null` while no project pipeline is open. */
export type PipelineMeta = Omit<PipelineFile, "nodes" | "edges">;

interface PipelineState {
  meta: PipelineMeta | null;
  nodes: PipelineNode[];
  edges: Edge[];
  /** Blocks added without a drop point so far; they fill a grid under the skeleton pipeline. */
  unplaced: number;
  next: number;
  /** Add a block at `position` (canvas coordinates), or in the next grid slot. */
  add: (blockId: string, position?: XYPosition) => void;
  onNodesChange: (changes: NodeChange<PipelineNode>[]) => void;
  /** Selection and removal of edges (a removed block takes its edges with it). */
  onEdgesChange: (changes: EdgeChange[]) => void;
  /** Draw an edge; the canvas has checked it (`canvas/connection.ts`). */
  connect: (connection: Connection) => void;
  /** Replace the canvas with a saved pipeline. */
  load: (doc: PipelineFile) => void;
}

const COLUMNS = 3;

/** Number after the last `_` of an id (`nd_12` → 12), or 0. */
const serial = (id: string) => Number(/_(\d+)$/.exec(id)?.[1] ?? 0);

export const usePipeline = create<PipelineState>()((set) => ({
  meta: null,
  nodes: [],
  edges: [],
  unplaced: 0,
  next: 1,
  add: (blockId, position) => {
    set((s) => {
      const slot = s.unplaced;
      const at = position ?? {
        x: (slot % COLUMNS) * 220,
        y: 160 + Math.floor(slot / COLUMNS) * 170,
      };
      const node: PipelineNode = {
        id: `nd_${String(s.next)}`,
        type: "library",
        position: at,
        data: { blockId },
      };
      return {
        nodes: [...s.nodes, node],
        unplaced: position === undefined ? slot + 1 : slot,
        next: s.next + 1,
      };
    });
  },
  onNodesChange: (changes) => {
    set((s) => ({ nodes: applyNodeChanges(changes, s.nodes) }));
  },
  onEdgesChange: (changes) => {
    set((s) => ({ edges: applyEdgeChanges(changes, s.edges) }));
  },
  connect: ({ source, sourceHandle, target, targetHandle }) => {
    set((s) => ({
      edges: [
        ...s.edges,
        { id: `eg_${String(s.next)}`, source, sourceHandle, target, targetHandle },
      ],
      next: s.next + 1,
    }));
  },
  load: ({ nodes, edges, ...meta }) => {
    const ids = [...nodes.map((n) => n.node_id), ...edges.map((e) => e.edge_id)];
    set({
      meta,
      nodes: nodes.map((n) => ({
        id: n.node_id,
        type: "library",
        position: n.position,
        data: {
          blockId: n.block_id,
          params: n.params,
          label: n.label,
          blockVersion: n.block_version,
        },
      })),
      edges: edges.map((e) => ({
        id: e.edge_id,
        source: e.from_node,
        sourceHandle: e.from_port,
        target: e.to_node,
        targetHandle: e.to_port,
      })),
      unplaced: 0,
      next: Math.max(0, ...ids.map(serial)) + 1,
    });
  },
}));

/**
 * The pipeline document of the canvas (DATA_MODEL.md §2.6); `null` without an open pipeline or
 * while a new block's version is unknown. `versions`: `block_id` → version from `/blocks`.
 */
export function toDocument(
  { meta, nodes, edges }: Pick<PipelineState, "meta" | "nodes" | "edges">,
  versions: Readonly<Record<string, string>>,
): PipelineFile | null {
  if (meta === null) return null;
  const out: PipelineFile["nodes"] = [];
  for (const n of nodes) {
    const version = n.data.blockVersion ?? versions[n.data.blockId];
    if (version === undefined) return null;
    out.push({
      node_id: n.id,
      block_id: n.data.blockId,
      block_version: version,
      params: n.data.params ?? {},
      position: { x: n.position.x, y: n.position.y },
      label: n.data.label ?? null,
    });
  }
  return {
    ...meta,
    nodes: out,
    edges: edges.map((e) => ({
      edge_id: e.id,
      from_node: e.source,
      from_port: e.sourceHandle ?? "",
      to_node: e.target,
      to_port: e.targetHandle ?? "",
    })),
  };
}
