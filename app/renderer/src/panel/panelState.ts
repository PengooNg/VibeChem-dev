// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/panelState.ts — which block the Block panel shows (plan_phase7.md §8).
import { create } from "zustand";

interface PanelState {
  open: boolean;
  nodeId: string | null;
  /** The larger size. */
  expanded: boolean;
  /** The panel is in its own window, so the main window does not draw it. */
  poppedOut: boolean;
  openPanel: (nodeId: string) => void;
  /** Show the clicked block, but only while the panel is open: a click alone never opens it. */
  followNode: (nodeId: string) => void;
  closePanel: () => void;
  toggleExpanded: () => void;
  setPoppedOut: (poppedOut: boolean) => void;
}

export const usePanel = create<PanelState>()((set) => ({
  open: false,
  nodeId: null,
  expanded: false,
  poppedOut: false,
  openPanel: (nodeId) => {
    set({ open: true, nodeId });
  },
  followNode: (nodeId) => {
    set((s) => (s.open ? { nodeId } : s));
  },
  closePanel: () => {
    set({ open: false, nodeId: null });
  },
  toggleExpanded: () => {
    set((s) => ({ expanded: !s.expanded }));
  },
  setPoppedOut: (poppedOut) => {
    set({ poppedOut });
  },
}));
