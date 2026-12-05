// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/pipeline.ts — the pipeline drawn on the canvas: nodes, positions, edges.
//
// Nodes and edges are kept in React Flow's own shapes (the usual zustand + React Flow pattern);
// node ids `nd_<n>` and edge ids `eg_<n>` follow DATA_MODEL.md §2.6. Saving comes in T4.06b.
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

export type PipelineNode = Node<{ blockId: string }, "library">;

interface PipelineState {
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
}

const COLUMNS = 3;

export const usePipeline = create<PipelineState>()((set) => ({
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
}));
