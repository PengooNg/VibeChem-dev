// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/canvasView.ts — what the canvas shows beyond the pipeline itself: the group
// being entered, the group, frame or notes selected (T4.13b, plan_phase7.md §6.1), the canvas tool,
// focus mode and the minimap. Not saved, not in undo history.
import type { XYPosition } from "@xyflow/react";
import { create } from "zustand";

import { type Frame, type Group, type PipelineNode, usePipeline } from "./pipeline";

export interface Region {
  kind: "group" | "frame";
  id: string;
}

/** What the next press on the canvas does: select, or draw one note. */
export type CanvasTool = "select" | "text" | "arrow";

interface CanvasViewState {
  /** Group whose blocks fill the canvas (double-click); `null` shows the whole pipeline. */
  entered: string | null;
  /** The group or frame the Inspector shows, when no block is selected. */
  region: Region | null;
  /** Hide secondary chrome so the canvas and its blocks get the room (TASKS.md T6.17a). */
  focusMode: boolean;
  tool: CanvasTool;
  /** A drag on the empty canvas pans it instead of drawing a selection box. */
  handMode: boolean;
  /** The user's choice; a narrow canvas shows no minimap either way. */
  minimapVisible: boolean;
  /** Where groups were dropped, by `tab/group`; counts only while a group is empty. */
  dropped: Readonly<Partial<Record<string, XYPosition>>>;
  /** Ids of the selected notes; blocks and notes are not selected together. */
  notes: readonly string[];
  /** The middle of the visible canvas, canvas px; the canvas sets it while it is mounted. */
  center: (() => XYPosition | undefined) | null;
  dropGroup: (key: string, at: XYPosition) => void;
  enter: (groupId: string) => void;
  leave: () => void;
  select: (region: Region | null) => void;
  toggleFocusMode: () => void;
  setFocusMode: (on: boolean) => void;
  setTool: (tool: CanvasTool) => void;
  toggleHandMode: () => void;
  toggleMinimap: () => void;
  selectNotes: (ids: readonly string[]) => void;
}

export const useCanvasView = create<CanvasViewState>()((set) => ({
  entered: null,
  region: null,
  focusMode: false,
  tool: "select",
  handMode: false,
  minimapVisible: true,
  dropped: {},
  notes: [],
  center: null,
  dropGroup: (key, at) => {
    set((s) => ({ dropped: { ...s.dropped, [key]: at } }));
  },
  enter: (groupId) => {
    // Inside a group only its blocks show, no notes.
    set({ entered: groupId, region: null, notes: [], tool: "select" });
  },
  leave: () => {
    set({ entered: null });
  },
  select: (region) => {
    set({ region, notes: [] });
  },
  toggleFocusMode: () => {
    set((s) => ({ focusMode: !s.focusMode }));
  },
  setFocusMode: (on) => {
    set({ focusMode: on });
  },
  setTool: (tool) => {
    set({ tool });
  },
  toggleHandMode: () => {
    set((s) => ({ handMode: !s.handMode, tool: "select" }));
  },
  toggleMinimap: () => {
    set((s) => ({ minimapVisible: !s.minimapVisible }));
  },
  selectNotes: (ids) => {
    if (ids.length === 0) {
      set({ notes: ids });
      return;
    }
    const { nodes, edges, onNodesChange, onEdgesChange } = usePipeline.getState();
    onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: false })));
    onEdgesChange(edges.map((e) => ({ type: "select", id: e.id, selected: false })));
    set({ notes: ids, region: null });
  },
}));

/** Blocks of the selected group or frame. */
export function regionMembers(
  region: Region | null,
  groups: readonly Group[],
  frames: readonly Frame[],
): readonly string[] {
  if (region === null) return [];
  if (region.kind === "group") return groups.find((g) => g.group_id === region.id)?.node_ids ?? [];
  return frames.find((f) => f.frame_id === region.id)?.node_ids ?? [];
}

/** What Run to selected runs: the selected blocks, else the blocks of the selected group or frame. */
export function selectedTargets(
  nodes: readonly PipelineNode[],
  groups: readonly Group[],
  frames: readonly Frame[],
  region: Region | null,
): readonly string[] {
  const picked = nodes.filter((n) => n.selected === true).map((n) => n.id);
  return picked.length > 0 ? picked : regionMembers(region, groups, frames);
}

/** Selected blocks that are in no group yet; a group needs two of them. */
export function groupable(s: {
  nodes: readonly PipelineNode[];
  groups: readonly Group[];
}): string[] {
  const taken = new Set(s.groups.flatMap((g) => g.node_ids));
  return s.nodes.filter((n) => n.selected === true && !taken.has(n.id)).map((n) => n.id);
}

function selectOnly(region: Region | null): void {
  const { nodes, onNodesChange } = usePipeline.getState();
  onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: false })));
  useCanvasView.getState().select(region);
}

/** Group the selected blocks (Ctrl+G); the new group is selected. */
export function groupSelection(label: (n: number) => string): void {
  const s = usePipeline.getState();
  const id = s.group(groupable(s), label(s.groups.length + 1));
  if (id !== null) selectOnly({ kind: "group", id });
}

/** Draw a frame around the selected blocks; the new frame is selected. */
export function frameSelection(label: (n: number) => string): void {
  const s = usePipeline.getState();
  const ids = s.nodes.filter((n) => n.selected === true).map((n) => n.id);
  const id = s.addFrame(ids, label(s.frames.length + 1));
  if (id !== null) selectOnly({ kind: "frame", id });
}

/** Dissolve the selected group, or the group of the selected blocks (Ctrl+Shift+G). */
export function ungroupSelection(): void {
  const s = usePipeline.getState();
  const { region } = useCanvasView.getState();
  const picked = new Set(s.nodes.filter((n) => n.selected === true).map((n) => n.id));
  const group =
    region?.kind === "group"
      ? s.groups.find((g) => g.group_id === region.id)
      : s.groups.find((g) => g.node_ids.some((id) => picked.has(id)));
  if (group === undefined) return;
  s.ungroup(group.group_id);
  useCanvasView.getState().select(null);
}
