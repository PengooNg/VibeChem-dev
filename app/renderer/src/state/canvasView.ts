// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/canvasView.ts — what the canvas shows beyond the pipeline itself: the group
// being entered and the group or frame selected (T4.13b). Not saved and not in undo history.
import { create } from "zustand";

export interface Region {
  kind: "group" | "frame";
  id: string;
}

interface CanvasViewState {
  /** Group whose blocks fill the canvas (double-click); `null` shows the whole pipeline. */
  entered: string | null;
  /** The group or frame the Inspector shows, when no block is selected. */
  region: Region | null;
  enter: (groupId: string) => void;
  leave: () => void;
  select: (region: Region | null) => void;
}

export const useCanvasView = create<CanvasViewState>()((set) => ({
  entered: null,
  region: null,
  enter: (groupId) => {
    set({ entered: groupId, region: null });
  },
  leave: () => {
    set({ entered: null });
  },
  select: (region) => {
    set({ region });
  },
}));
