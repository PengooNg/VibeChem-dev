// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/state.ts — right-dock tab (Inspector | Learn) and active Learn block.
//
// Opening the Learn tab only switches the dock overlay tab and never touches the canvas viewport
// or selection (UI_GUIDE.md §0 C11, §5).
import { create } from "zustand";

export type DockTab = "inspector" | "learn";

export interface LearnDockState {
  tab: DockTab;
  blockId: string | null;
  /** Incremented on explicit `openLearn` calls so a collapsed dock opens. */
  openSignal: number;
  openLearn: (blockId?: string | null) => void;
  openInspector: () => void;
  setTab: (tab: DockTab) => void;
  reset: () => void;
}

const INITIAL = {
  tab: "inspector" as DockTab,
  blockId: null as string | null,
  openSignal: 0,
};

export const useLearn = create<LearnDockState>((set) => ({
  ...INITIAL,
  openLearn: (blockId) => {
    set((s) => ({
      tab: "learn",
      blockId: blockId === undefined ? s.blockId : blockId,
      openSignal: s.openSignal + 1,
    }));
  },
  openInspector: () => {
    set({ tab: "inspector" });
  },
  setTab: (tab) => {
    set({ tab });
  },
  reset: () => {
    set(INITIAL);
  },
}));
