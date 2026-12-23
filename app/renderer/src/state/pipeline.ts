// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/pipeline.ts — the pipeline drawn on the canvas: nodes, positions, edges.
//
// Nodes and edges are kept in React Flow's own shapes (the usual zustand + React Flow pattern);
// node ids `nd_<n>` and edge ids `eg_<n>` follow DATA_MODEL.md §2.6. `load` and `toDocument`
// convert from and to the saved pipeline document (§2.6, §6.3), keeping what the canvas does not
// edit (params, labels, block versions) so a reload is unchanged. Free canvas notes keep the file's
// own shape (`annotations`, ids `nt_<n>`).
//
// Undo/redo (UI_GUIDE.md §8) is zundo's `temporal` history over what the user draws only:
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
import { type Compatibility, matchingPort, outputPorts, refusal } from "@/canvas/connection";
import type { BlockSummary } from "@/library/useBlocks";

export type PipelineFile = Schemas["PipelineFile"];
export type Group = Schemas["Group"];
/** An executable search group (`best_of`, `one_of`, `all_of`; Format 3, plan §6.7). */
export type ExecGroup = Exclude<NonNullable<PipelineFile["groups"]>[number], Group>;
export function isExecGroup(g: NonNullable<PipelineFile["groups"]>[number]): g is ExecGroup {
  return "kind" in g;
}
export type Frame = Schemas["Frame"];
/** A free note on the canvas: a text box or an arrow (DATA_MODEL.md §6.3). */
export type Annotation = NonNullable<PipelineFile["annotations"]>[number];
export type TextAnnotation = Extract<Annotation, { kind: "text" }>;
export type ArrowAnnotation = Extract<Annotation, { kind: "arrow" }>;
type AnnotationPatch =
  Partial<Omit<TextAnnotation, "id" | "kind">> | Partial<Omit<ArrowAnnotation, "id" | "kind">>;
type Params = PipelineFile["nodes"][number]["params"];
type NodeFile = PipelineFile["nodes"][number];

export type PipelineNode = Node<
  {
    blockId: string;
    params?: Params;
    label?: string | null;
    blockVersion?: string;
    autoRun?: boolean | null;
    autoRunOverride?: NodeFile["auto_run_override"];
    tryParams?: NodeFile["try"];
    tests?: NodeFile["tests"];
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
  /** Executable search groups (`best_of`, `one_of`, `all_of`; plan §6.7). */
  execGroups: ExecGroup[];
  /** Labelled regions drawn behind blocks. */
  frames: Frame[];
  /** Free text boxes and arrows; they never change what a run computes. */
  annotations: Annotation[];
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
  /** Add a text box with its top left at `at`; returns its id. */
  addTextNote: (at: XYPosition, text?: string) => string;
  /** Add an arrow that points at `to`; returns its id. */
  addArrowNote: (from: XYPosition, to: XYPosition) => string;
  /** Move or edit one note; a text box given blank text goes away. */
  updateAnnotation: (id: string, patch: AnnotationPatch) => void;
  removeAnnotations: (ids: readonly string[]) => void;
  /** Copy notes a little lower right; returns the new ids. */
  duplicateAnnotations: (ids: readonly string[]) => string[];
  /** The same for notes that may no longer be on this canvas (the clipboard). */
  pasteAnnotations: (notes: readonly Annotation[]) => string[];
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
type Tracked = Pick<
  PipelineState,
  "nodes" | "edges" | "groups" | "execGroups" | "frames" | "annotations"
>;
const tracked = ({ nodes, edges, groups, execGroups, frames, annotations }: Tracked): Tracked => ({
  groups,
  execGroups,
  frames,
  annotations,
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

/** A note moved by `dx`, `dy` canvas px. */
export function shiftNote(note: Annotation, dx: number, dy: number): Annotation {
  if (note.kind === "text") return { ...note, x: note.x + dx, y: note.y + dy };
  return {
    ...note,
    x1: note.x1 + dx,
    y1: note.y1 + dy,
    x2: note.x2 + dx,
    y2: note.y2 + dy,
  };
}

/** The blocks that a new block at (`x`, `y`) would overlap (padded clear space). */
function blocksAt({ x, y }: XYPosition, nodes: readonly PipelineNode[]): PipelineNode[] {
  const left = x - SLOT_PADDING;
  const right = x + NODE_SIZE.width + SLOT_PADDING;
  const top = y - SLOT_PADDING;
  const bottom = y + NODE_SIZE.height + SLOT_PADDING;
  return nodes.filter((n) => {
    const width = n.measured?.width ?? NODE_SIZE.width;
    const height = n.measured?.height ?? NODE_SIZE.height;
    const nx = n.position.x;
    const ny = n.position.y;
    return nx < right && nx + width > left && ny < bottom && ny + height > top;
  });
}

const slotPosition = (slot: number): XYPosition => ({
  x: (slot % COLUMNS) * SLOT.stepX,
  y: SLOT.top + Math.floor(slot / COLUMNS) * SLOT.stepY,
});

/** First grid slot from 0 that does not overlap any existing block. */
function firstFreeSlot(nodes: readonly PipelineNode[]): number {
  let slot = 0;
  while (blocksAt(slotPosition(slot), nodes).length > 0) slot += 1;
  return slot;
}

/** The free place nearest `center`: the block centred on it, else in rings of grid steps around it. */
function freeAround(center: XYPosition, nodes: readonly PipelineNode[]): XYPosition {
  for (let ring = 0; ; ring += 1) {
    const free: { at: XYPosition; far: number }[] = [];
    for (let row = ring; row >= -ring; row -= 1) {
      for (let column = ring; column >= -ring; column -= 1) {
        if (Math.max(Math.abs(row), Math.abs(column)) !== ring) continue; // an inner ring: tried
        const [dx, dy] = [column * SLOT.stepX, row * SLOT.stepY];
        const at = {
          x: Math.round(center.x - NODE_SIZE.width / 2 + dx),
          y: Math.round(center.y - NODE_SIZE.height / 2 + dy),
        };
        if (blocksAt(at, nodes).length === 0) free.push({ at, far: Math.hypot(dx, dy) });
      }
    }
    const [nearest] = free.sort((a, b) => a.far - b.far);
    if (nearest !== undefined) return nearest.at;
  }
}

export const usePipeline = create<PipelineState>()(
  temporal(
    (set, get) => ({
      meta: null,
      nodes: [],
      edges: [],
      groups: [],
      execGroups: [],
      frames: [],
      annotations: [],
      unplaced: 0,
      next: 1,
      add: (blockId, position) => {
        const id = `nd_${String(get().next)}`;
        set((s) => {
          const slot = position === undefined ? firstFreeSlot(s.nodes) : s.unplaced;
          const at = position ?? slotPosition(slot);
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
      addTextNote: (at, text = "") => {
        const id = `nt_${String(get().next)}`;
        const note: Annotation = {
          id,
          kind: "text",
          x: at.x,
          y: at.y,
          text: text.slice(0, NOTE_MAX),
        };
        set((s) => ({ annotations: [...s.annotations, note], next: s.next + 1 }));
        return id;
      },
      addArrowNote: (from, to) => {
        const id = `nt_${String(get().next)}`;
        const note: Annotation = { id, kind: "arrow", x1: from.x, y1: from.y, x2: to.x, y2: to.y };
        set((s) => ({ annotations: [...s.annotations, note], next: s.next + 1 }));
        return id;
      },
      updateAnnotation: (id, patch) => {
        const text = "text" in patch ? patch.text : undefined;
        if (text?.trim() === "") {
          get().removeAnnotations([id]);
          return;
        }
        const change = text === undefined ? patch : { ...patch, text: text.slice(0, NOTE_MAX) };
        set((s) => ({
          annotations: s.annotations.map((a) =>
            a.id === id ? ({ ...a, ...change } as Annotation) : a,
          ),
        }));
      },
      removeAnnotations: (ids) => {
        set((s) => ({ annotations: s.annotations.filter((a) => !ids.includes(a.id)) }));
      },
      duplicateAnnotations: (ids) =>
        get().pasteAnnotations(get().annotations.filter((a) => ids.includes(a.id))),
      pasteAnnotations: (notes) => {
        const first = get().next;
        const copies = notes.map((a, i) => ({
          ...shiftNote(a, DUPLICATE_OFFSET, DUPLICATE_OFFSET),
          id: `nt_${String(first + i)}`,
        }));
        set((s) => ({
          annotations: [...s.annotations, ...copies],
          next: s.next + copies.length,
        }));
        return copies.map((a) => a.id);
      },
      load: ({ nodes, edges, groups = [], frames = [], annotations = [], ...meta }) => {
        const visualGroups = groups.filter((g): g is Group => !isExecGroup(g));
        const execGroups = groups.filter(isExecGroup);
        const ids = [
          ...nodes.map((n) => n.node_id),
          ...edges.map((e) => e.edge_id),
          ...groups.map((g) => g.group_id),
          ...frames.map((f) => f.frame_id),
          ...annotations.map((a) => a.id),
        ];
        set({
          meta,
          groups: visualGroups,
          execGroups,
          frames,
          annotations,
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
              ...(n.auto_run_override != null ? { autoRunOverride: n.auto_run_override } : {}),
              ...(n.try != null ? { tryParams: n.try } : {}),
              ...(n.tests != null ? { tests: n.tests } : {}),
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

/** The output of a Dataset block whose dataset has one range (DATA_MODEL.md §4.3). */
const DATASET_PORT = "spectra";

/** The output ports a Dataset block has with these parameters. */
function portsOf(params: Readonly<Record<string, unknown>> | undefined): string[] {
  const list = params?.["output_ports"];
  const ids = typeof list === "string" ? list.split(",").map((id) => id.trim()) : [];
  const named = ids.filter((id) => id !== "");
  return named.length > 0 ? named : [DATASET_PORT];
}

/**
 * The edges after a block's outputs went from `prev` to `next`. A wire whose port is gone follows it
 * only when the ports were renamed one for one: as many as before, and a new name in its place. Else
 * it stays on the lost port, which validation reports (`PIPELINE_PORT_UNKNOWN`): another range must
 * never feed the branch unnoticed.
 */
function rewire(
  edges: readonly Edge[],
  nodeId: string,
  prev: readonly string[],
  next: readonly string[],
): Edge[] {
  return edges.map((e) => {
    const port = e.sourceHandle ?? "";
    if (e.source !== nodeId || next.includes(port) || prev.length !== next.length) return e;
    const renamed = next[prev.indexOf(port)];
    return renamed === undefined || prev.includes(renamed) ? e : { ...e, sourceHandle: renamed };
  });
}

/**
 * Point a Dataset block at a dataset, as one undo entry: one output port for each of its ranges when
 * it has several, else the block's own port. Wires whose port is gone: see `rewire`.
 */
export function setDataSource(
  nodeId: string,
  dataset: { dataset_id: string; outputs?: readonly { port_id: string }[] },
): void {
  const ids = (dataset.outputs ?? []).map((o) => o.port_id);
  const ports = ids.length > 1 ? ids : [DATASET_PORT];
  usePipeline.setState((s) => ({
    nodes: s.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const rest = Object.entries(n.data.params ?? {}).filter(([key]) => key !== "output_ports");
      const params = {
        ...Object.fromEntries(rest),
        dataset_id: dataset.dataset_id,
        ...(ids.length > 1 ? { output_ports: ids.join(",") } : {}),
      };
      return { ...n, data: { ...n.data, params } };
    }),
    edges: rewire(
      s.edges,
      nodeId,
      portsOf(s.nodes.find((n) => n.id === nodeId)?.data.params),
      ports,
    ),
  }));
}

/** How far right of the selected block a new one lands, canvas px, at least. */
const BESIDE = 170;

/**
 * Add a block the user did not drop at a point, as one undo entry. With one block selected it goes
 * to the right of it (lower when that place is taken), wired on when exactly one output of that
 * block fits; else to the free place nearest `center` (the middle of the view), or without one to
 * the grid. Returns its id.
 */
export function addSmart(
  blockId: string,
  {
    blocks,
    compatibility,
    center,
  }: {
    blocks: readonly BlockSummary[];
    compatibility: readonly Compatibility[];
    center?: XYPosition;
  },
): string {
  const { nodes, add, connect } = usePipeline.getState();
  const [from, ...others] = nodes.filter((n) => n.selected === true);
  if (from === undefined || others.length > 0) {
    if (center === undefined) return add(blockId);
    const id = add(blockId, freeAround(center, nodes));
    usePipeline.setState((s) => ({ unplaced: s.unplaced + 1 }));
    return id;
  }
  const width = from.measured?.width ?? NODE_SIZE.width;
  const at = {
    x: from.position.x + Math.max(BESIDE, width + SLOT_PADDING),
    y: from.position.y,
  };
  for (let taken = blocksAt(at, nodes); taken.length > 0; taken = blocksAt(at, nodes)) {
    // Round up + 1 so fractional dragged coordinates (e.g. y = 0.1) always clear `blocksAt` (B2).
    const nextY =
      Math.ceil(
        Math.max(
          ...taken.map(
            (n) => n.position.y + (n.measured?.height ?? NODE_SIZE.height) + SLOT_PADDING,
          ),
        ),
      ) + 1;
    at.y = Math.max(nextY, at.y + 1);
  }
  startBatch();
  const id = add(blockId, at);
  usePipeline.setState((s) => ({ unplaced: s.unplaced + 1 }));
  const block = blocks.find((b) => b.block_id === blockId);
  const source = blocks.find((b) => b.block_id === from.data.blockId);
  const outputs = source === undefined ? [] : outputPorts(source, from.data.params);
  const now = usePipeline.getState();
  const wires = outputs.flatMap((output) => {
    const input =
      block === undefined ? null : matchingPort(block, "source", output.port_type, compatibility);
    if (input === null) return [];
    const wire = {
      source: from.id,
      sourceHandle: output.port_id,
      target: id,
      targetHandle: input,
    };
    return refusal(wire, now.nodes, now.edges, blocks, compatibility) === null ? [wire] : [];
  });
  const [wire] = wires;
  if (wire !== undefined && wires.length === 1) connect(wire);
  endBatch();
  return id;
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
    execGroups = [],
    frames,
    annotations,
  }: Pick<PipelineState, "meta" | "nodes" | "edges" | "groups" | "frames" | "annotations"> & {
    execGroups?: ExecGroup[];
  },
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
      ...(n.data.autoRunOverride != null ? { auto_run_override: n.data.autoRunOverride } : {}),
      ...(n.data.tryParams != null ? { try: n.data.tryParams } : {}),
      ...(n.data.tests != null ? { tests: n.data.tests } : {}),
      ...(n.data.notes != null ? { notes: n.data.notes } : {}),
    });
  }
  return {
    ...meta,
    groups: [...groups, ...execGroups],
    frames,
    ...(annotations.length > 0 ? { annotations } : {}), // absent means none (§6.3)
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
