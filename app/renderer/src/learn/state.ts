// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/state.ts — right-dock tab (Inspector | Learn) and active Learn block.
//
// Opening the Learn tab only switches the dock overlay tab and never touches the canvas viewport
// or selection (UI_GUIDE.md §0 C11, §5).
import { create } from "zustand";

export type DockTab = "inspector" | "learn";

/** The docs index. Other pages are block ids or `overview:<id>`. */
export const HOME_PAGE = "home";

export interface LearnDockState {
  tab: DockTab;
  blockId: string | null;
  /** Incremented on explicit `openLearn` calls so a collapsed dock opens. */
  openSignal: number;
  openLearn: (blockId?: string | null) => void;
  openInspector: () => void;
  setTab: (tab: DockTab) => void;
  reset: () => void;
  /** Pages seen in the docs, kept while the panel is unmounted (another drawer tab). */
  history: readonly string[];
  historyIndex: number;
  /** The last page the host asked for, so a remount does not ask again. */
  request: string | null;
  /** Docs search text, kept so Back returns to the same results. */
  query: string;
  setQuery: (query: string) => void;
  visit: (page: string) => void;
  goBack: () => void;
  goForward: () => void;
  /** Visit `page` when `request` differs from the last one the host made. */
  syncRequest: (request: string, page: string) => void;
}

export const canBack = (s: LearnDockState) => s.historyIndex > 0;
export const canForward = (s: LearnDockState) => s.historyIndex < s.history.length - 1;

function visited(s: LearnDockState, page: string) {
  if (s.history[s.historyIndex] === page) return {};
  const history = [...s.history.slice(0, s.historyIndex + 1), page];
  return { history, historyIndex: history.length - 1 };
}

const INITIAL = {
  tab: "inspector" as DockTab,
  blockId: null as string | null,
  openSignal: 0,
  history: [] as readonly string[],
  historyIndex: -1,
  request: null as string | null,
  query: "",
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
  setQuery: (query) => {
    set({ query });
  },
  visit: (page) => {
    set((s) => visited(s, page));
  },
  goBack: () => {
    set((s) => (canBack(s) ? { historyIndex: s.historyIndex - 1 } : {}));
  },
  goForward: () => {
    set((s) => (canForward(s) ? { historyIndex: s.historyIndex + 1 } : {}));
  },
  syncRequest: (request, page) => {
    set((s) => (s.request === request ? {} : { request, ...visited(s, page) }));
  },
}));
