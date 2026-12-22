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
export type Group = Schemas["Group"];
export type Frame = Schemas["Frame"];
type Params = PipelineFile["nodes"][number]["params"];

export type PipelineNode = Node<
  {
    blockId: string;
    params?: Params;
    label?: string | null;
    blockVersion?: string;
    autoRun?: boolean | null;
    /** Plain-text note on the block (DATA_MODEL.md §6.3, at most `NOTE_MAX` characters). */
    notes?: string | null;
  },
  "library"
>;
/** The saved document's own fields; `null` while no project pipeline is open. */
export type PipelineMeta = Omit<
  PipelineFile,
  "nodes" | "edges" | "groups" | "frames" | "annotations"
>;
/** Longest note the file format accepts (DATA_MODEL.md §6.3). */
export const NOTE_MAX = 2000;

interface PipelineState {
  meta: PipelineMeta | null;
  nodes: PipelineNode[];
  edges: Edge[];
  /** Canvas groups (ADR-012): disjoint sets of blocks that can collapse into one block. */
  groups: Group[];
  /** Labelled regions drawn behind blocks. */
  frames: Frame[];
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
  /** Group the blocks not yet in a group (needs two); returns the group id, else `null`. */
  group: (ids: readonly string[], label: string) => string | null;
  /** Dissolve a group; its blocks stay where they are. */
  ungroup: (groupId: string) => void;
  setGroup: (groupId: string, patch: Partial<Pick<Group, "label" | "collapsed">>) => void;
  /** Promote (or take back) one parameter of a block in a group to the group's panel. */
  togglePromoted: (groupId: string, nodeId: string, param: string) => void;
  /** Draw a labelled frame around blocks; returns its id, else `null` for no blocks. */
  addFrame: (ids: readonly string[], label: string) => string | null;
  setFrame: (frameId: string, patch: Partial<Pick<Frame, "label" | "color" | "notes">>) => void;
  removeFrame: (frameId: string) => void;
  /** Set a block's note; blank text removes it. */
  setNote: (nodeId: string, text: string) => void;
  /** Replace the canvas with a saved pipeline. */
  load: (doc: PipelineFile) => void;
}

const COLUMNS = 3;
/** Fallback block size and clear space when placing a clicked block in a free grid slot. */
const NODE_SIZE = { width: 192, height: 112 };
const SLOT_PADDING = 20;
const SLOT = { stepX: 220, stepY: 170, top: 90 };
/** How far a duplicate lands from its original, canvas px (lower right, so both stay visible). */
const DUPLICATE_OFFSET = 24;
/** Undo entries kept (TASKS.md T4.06e). */
const HISTORY_LIMIT = 100;

/** What undo restores: the parts of nodes and edges the user changes. */
type Tracked = Pick<PipelineState, "nodes" | "edges" | "groups" | "frames">;
const tracked = ({ nodes, edges, groups, frames }: Tracked): Tracked => ({
  groups,
  frames,
  nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position, data })),
  edges: edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({
    id,
    source,
    sourceHandle,
    target,
    targetHandle,
  })),
});
/** Forget removed blocks in groups and frames; a group left with fewer than two blocks, or a frame with none, goes away. */
function prune(groups: Group[], frames: Frame[], gone: ReadonlySet<string>) {
  const keep = (id: string) => !gone.has(id);
  return {
    groups: groups
      .map((g) => ({
        ...g,
        node_ids: g.node_ids.filter(keep),
        promoted_params: (g.promoted_params ?? []).filter((p) => keep(p.node_id)),
      }))
      .filter((g) => g.node_ids.length > 1), // one block left is no group
    frames: frames
      .map((f) => ({ ...f, node_ids: (f.node_ids ?? []).filter(keep) }))
      .filter((f) => (f.node_ids?.length ?? 0) > 0),
  };
}
const same = (a: Tracked, b: Tracked) => JSON.stringify(a) === JSON.stringify(b);

/** Number after the last `_` of an id (`nd_12` → 12), or 0. */
const serial = (id: string) => Number(/_(\d+)$/.exec(id)?.[1] ?? 0);

/** Whether a block at `slot` overlaps any block already on the canvas (padded clear space). */
function slotFree(slot: number, nodes: readonly PipelineNode[]): boolean {
  const x = (slot % COLUMNS) * SLOT.stepX;
  const y = SLOT.top + Math.floor(slot / COLUMNS) * SLOT.stepY;
  const left = x - SLOT_PADDING;
  const right = x + NODE_SIZE.width + SLOT_PADDING;
  const top = y - SLOT_PADDING;
  const bottom = y + NODE_SIZE.height + SLOT_PADDING;
  return nodes.every((n) => {
    const width = n.measured?.width ?? NODE_SIZE.width;
    const height = n.measured?.height ?? NODE_SIZE.height;
    const nx = n.position.x;
    const ny = n.position.y;
    return nx >= right || nx + width <= left || ny >= bottom || ny + height <= top;
  });
}

/** First grid slot from 0 that does not overlap any existing block. */
function firstFreeSlot(nodes: readonly PipelineNode[]): number {
  let slot = 0;
  while (!slotFree(slot, nodes)) slot += 1;
  return slot;
}

export const usePipeline = create<PipelineState>()(
  temporal(
    (set, get) => ({
      meta: null,
      nodes: [],
      edges: [],
      groups: [],
      frames: [],
      unplaced: 0,
      next: 1,
      add: (blockId, position) => {
        const id = `nd_${String(get().next)}`;
        set((s) => {
          const slot = position === undefined ? firstFreeSlot(s.nodes) : s.unplaced;
          const at = position ?? {
            x: (slot % COLUMNS) * SLOT.stepX,
            y: SLOT.top + Math.floor(slot / COLUMNS) * SLOT.stepY,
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
        const gone = new Set(changes.flatMap((c) => (c.type === "remove" ? [c.id] : [])));
        set((s) => ({
          nodes: applyNodeChanges(changes, s.nodes),
          ...(gone.size > 0 ? prune(s.groups, s.frames, gone) : {}),
        }));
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
      group: (ids, label) => {
        const taken = new Set(get().groups.flatMap((g) => g.node_ids));
        const members = get()
          .nodes.filter((n) => ids.includes(n.id) && !taken.has(n.id))
          .map((n) => n.id);
        if (members.length < 2) return null;
        const id = `grp_${String(get().next)}`;
        set((s) => ({
          groups: [
            ...s.groups,
            { group_id: id, label, node_ids: members, promoted_params: [], collapsed: false },
          ],
          next: s.next + 1,
        }));
        return id;
      },
      ungroup: (groupId) => {
        set((s) => ({ groups: s.groups.filter((g) => g.group_id !== groupId) }));
      },
      setGroup: (groupId, patch) => {
        set((s) => ({
          groups: s.groups.map((g) => (g.group_id === groupId ? { ...g, ...patch } : g)),
        }));
      },
      togglePromoted: (groupId, nodeId, param) => {
        set((s) => ({
          groups: s.groups.map((g) => {
            if (g.group_id !== groupId || !g.node_ids.includes(nodeId)) return g;
            const list = g.promoted_params ?? [];
            const has = list.some((p) => p.node_id === nodeId && p.param === param);
            return {
              ...g,
              promoted_params: has
                ? list.filter((p) => !(p.node_id === nodeId && p.param === param))
                : [...list, { node_id: nodeId, param }],
            };
          }),
        }));
      },
      addFrame: (ids, label) => {
        const members = get()
          .nodes.filter((n) => ids.includes(n.id))
          .map((n) => n.id);
        if (members.length === 0) return null;
        const id = `frm_${String(get().next)}`;
        set((s) => ({
          frames: [
            ...s.frames,
            { frame_id: id, label, node_ids: members, color: null, notes: null },
          ],
          next: s.next + 1,
        }));
        return id;
      },
      setFrame: (frameId, patch) => {
        set((s) => ({
          frames: s.frames.map((f) => (f.frame_id === frameId ? { ...f, ...patch } : f)),
        }));
      },
      removeFrame: (frameId) => {
        set((s) => ({ frames: s.frames.filter((f) => f.frame_id !== frameId) }));
      },
      setNote: (nodeId, text) => {
        const notes = text.trim() === "" ? null : text.slice(0, NOTE_MAX);
        set((s) => ({
          nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, notes } } : n)),
        }));
      },
      load: ({ nodes, edges, groups = [], frames = [], annotations: _annotations = [], ...meta }) => {
        const ids = [
          ...nodes.map((n) => n.node_id),
          ...edges.map((e) => e.edge_id),
          ...groups.map((g) => g.group_id),
          ...frames.map((f) => f.frame_id),
        ];
        set({
          meta,
          groups,
          frames,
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
              ...(n.notes != null ? { notes: n.notes } : {}),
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
  {
    meta,
    nodes,
    edges,
    groups,
    frames,
  }: Pick<PipelineState, "meta" | "nodes" | "edges" | "groups" | "frames">,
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
      ...(n.data.notes != null ? { notes: n.data.notes } : {}),
    });
  }
  return {
    ...meta,
    groups,
    frames,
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
