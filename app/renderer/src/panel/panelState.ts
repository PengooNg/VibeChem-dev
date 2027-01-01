// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/panelState.ts — which block the Block panel shows, plus user-dragged
// panel dimensions and settings/preview split ratio (plan_phase7.md §8).
import { create } from "zustand";

export interface PanelSize {
  widthPx: number;
  /** `null` until the top is dragged: the panel is then as high as its content, as without a size. */
  heightPx: number | null;
}

interface PanelState {
  open: boolean;
  nodeId: string | null;
  /** The larger size. */
  expanded: boolean;
  /** The panel is in its own window, so the main window does not draw it. */
  poppedOut: boolean;
  /** User-dragged floating panel size in px; null uses the default or expanded size. */
  customSize: PanelSize | null;
  /** User-dragged Settings column fraction (0.25–0.75); null uses the default 5/12 ratio. */
  splitRatio: number | null;
  openPanel: (nodeId: string) => void;
  /** Show the clicked block, but only while the panel is open: a click alone never opens it. */
  followNode: (nodeId: string) => void;
  closePanel: () => void;
  toggleExpanded: () => void;
  setPoppedOut: (poppedOut: boolean) => void;
  setCustomSize: (size: PanelSize | null) => void;
  setSplitRatio: (ratio: number | null) => void;
}

export const usePanel = create<PanelState>()((set) => ({
  open: false,
  nodeId: null,
  expanded: false,
  poppedOut: false,
  customSize: null,
  splitRatio: null,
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
    set((s) => ({ expanded: !s.expanded, customSize: null }));
  },
  setPoppedOut: (poppedOut) => {
    set({ poppedOut });
  },
  setCustomSize: (customSize) => {
    set((s) => ({ customSize, expanded: customSize !== null ? false : s.expanded }));
  },
  setSplitRatio: (splitRatio) => {
    set({ splitRatio });
  },
}));
