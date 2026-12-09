// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/pipeline.ts — the pipeline drawn on the canvas: nodes, positions, edges.
//
// Nodes and edges are kept in React Flow's own shapes (the usual zustand + React Flow pattern);
// node ids `nd_<n>` and edge ids `eg_<n>` follow DATA_MODEL.md §2.6. `load` and `toDocument`
// convert from and to the saved pipeline document (§2.6, §6.3), keeping what the canvas does not
// edit (params, labels, block versions) so a reload is unchanged.
//
// Undo/redo (UI_GUIDE.md §8) is zundo's `temporal` history over the drawn nodes and edges only:
// selection, measured sizes and `meta` are not history. A drag or a delete is one entry
// (`startBatch` / `endBatch`); `load` starts a fresh history.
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
import { temporal } from "zundo";
import { create } from "zustand";

import type { Schemas } from "@/api/client";

export type PipelineFile = Schemas["PipelineFile"];
type Params = PipelineFile["nodes"][number]["params"];

export type PipelineNode = Node<
  {
    blockId: string;
    params?: Params;
    label?: string | null;
    blockVersion?: string;
    autoRun?: boolean | null;
  },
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
  /** Add a block at `position` (canvas coordinates), or in the next grid slot; returns its id. */
  add: (blockId: string, position?: XYPosition) => string;
  /** Copy blocks and the edges between them a little lower right; the copies become the selection. */
  duplicate: (ids: readonly string[]) => void;
  /** Move blocks to new positions in one undo entry (align, distribute). */
  place: (positions: Readonly<Record<string, XYPosition>>) => void;
  onNodesChange: (changes: NodeChange<PipelineNode>[]) => void;
  /** Selection and removal of edges (a removed block takes its edges with it). */
  onEdgesChange: (changes: EdgeChange[]) => void;
  /** Draw an edge; the canvas has checked it (`canvas/connection.ts`). */
  connect: (connection: Connection) => void;
  /** Set one parameter of a node live (DATA_MODEL.md §5; marks downstream stale in the caller). */
  setParam: (nodeId: string, paramId: string, value: unknown) => void;
  /** Remove an overridden parameter so it falls back to the block schema default. */
  resetParam: (nodeId: string, paramId: string) => void;
  /** Pin a block's auto-run mode (`true` = auto-run, `false` = wait for Run, `null` = default). */
  setAutoRun: (nodeId: string, value: boolean | null) => void;
  /** Replace the canvas with a saved pipeline. */
  load: (doc: PipelineFile) => void;
}

const COLUMNS = 3;
/** How far a duplicate lands from its original, canvas px (lower right, so both stay visible). */
const DUPLICATE_OFFSET = 24;
/** Undo entries kept (TASKS.md T4.06e). */
const HISTORY_LIMIT = 100;

/** What undo restores: the parts of nodes and edges the user changes. */
type Tracked = Pick<PipelineState, "nodes" | "edges">;
const tracked = ({ nodes, edges }: Tracked): Tracked => ({
  nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position, data })),
  edges: edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({
    id,
    source,
    sourceHandle,
    target,
    targetHandle,
  })),
});
const same = (a: Tracked, b: Tracked) => JSON.stringify(a) === JSON.stringify(b);

/** Number after the last `_` of an id (`nd_12` → 12), or 0. */
const serial = (id: string) => Number(/_(\d+)$/.exec(id)?.[1] ?? 0);

export const usePipeline = create<PipelineState>()(
  temporal(
    (set, get) => ({
      meta: null,
      nodes: [],
      edges: [],
      unplaced: 0,
      next: 1,
      add: (blockId, position) => {
        const id = `nd_${String(get().next)}`;
        set((s) => {
          const slot = s.unplaced;
          const at = position ?? {
            x: (slot % COLUMNS) * 220,
            y: 90 + Math.floor(slot / COLUMNS) * 170,
          };
          const node: PipelineNode = {
            id,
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
        return id;
      },
      duplicate: (ids) => {
        set((s) => {
          let next = s.next;
          const copyOf = new Map<string, string>();
          const copies: PipelineNode[] = [];
          for (const n of s.nodes) {
            if (!ids.includes(n.id)) continue;
            const id = `nd_${String(next++)}`;
            copyOf.set(n.id, id);
            // A copy is measured afresh; selection moves to the copies.
            copies.push({
              id,
              type: n.type,
              data: n.data,
              position: { x: n.position.x + DUPLICATE_OFFSET, y: n.position.y + DUPLICATE_OFFSET },
              selected: true,
            });
          }
          const edges = s.edges.flatMap((e) => {
            const [source, target] = [copyOf.get(e.source), copyOf.get(e.target)];
            if (source === undefined || target === undefined) return [];
            return [{ ...e, id: `eg_${String(next++)}`, source, target, selected: false }];
          });
          return {
            nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...copies],
            edges: [...s.edges, ...edges],
            next,
          };
        });
      },
      place: (positions) => {
        set((s) => ({
          nodes: s.nodes.map((n) => {
            const at = positions[n.id];
            return at === undefined ? n : { ...n, position: at };
          }),
        }));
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
      setParam: (nodeId, paramId, value) => {
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: { ...n.data, params: { ...(n.data.params ?? {}), [paramId]: value } },
                }
              : n,
          ),
        }));
      },
      resetParam: (nodeId, paramId) => {
        set((s) => ({
          nodes: s.nodes.map((n) => {
            if (n.id !== nodeId || n.data.params === undefined || !(paramId in n.data.params)) {
              return n;
            }
            const rest = Object.fromEntries(
              Object.entries(n.data.params).filter(([k]) => k !== paramId),
            );
            return { ...n, data: { ...n.data, params: rest } };
          }),
        }));
      },
      setAutoRun: (nodeId, value) => {
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, autoRun: value } } : n,
          ),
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
              ...(n.auto_run != null ? { autoRun: n.auto_run } : {}),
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
        batchStart = null; // a drag or delete of the previous pipeline must not reach this history
        usePipeline.temporal.getState().resume();
        usePipeline.temporal.getState().clear();
      },
    }),
    { partialize: (s: PipelineState) => tracked(s), equality: same, limit: HISTORY_LIMIT },
  ),
);

let batchStart: Tracked | null = null;

/** Start one undo entry that spans several updates (a drag, a block deleted with its edges). */
export function startBatch(): void {
  endBatch(); // a batch whose end never came (aborted drag) is closed, not left paused
  batchStart = tracked(usePipeline.getState());
  usePipeline.temporal.getState().pause();
}

/** Close the entry opened by `startBatch`; nothing is recorded when nothing changed. */
export function endBatch(): void {
  if (batchStart === null) return;
  const before = batchStart;
  batchStart = null;
  const history = usePipeline.temporal;
  history.getState().resume();
  if (same(before, tracked(usePipeline.getState()))) return;
  history.setState((h) => ({
    pastStates: [...h.pastStates, before].slice(-HISTORY_LIMIT),
    futureStates: [],
  }));
}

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
      ...(n.data.autoRun != null ? { auto_run: n.data.autoRun } : {}),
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
