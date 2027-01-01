// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/drawerState.ts — the floating Right drawer (UI_GUIDE.md §5, plan_phase7.md §9):
// open or closed, its tab, its height, and the tabs that are in a window of their own.
import { create } from "zustand";

export const DRAWER_TABS = ["data", "results", "docs", "problems"] as const;
export type DrawerTab = (typeof DRAWER_TABS)[number];
/** The tabs that can go into a separate window. */
export type PopOutTab = Extract<DrawerTab, "data" | "results">;

export const MIN_HEIGHT_PCT = 25;
export const MAX_HEIGHT_PCT = 85;
export const DEFAULT_HEIGHT_PCT = 55;
/**
 * Until the user sets a height the card follows its content, from `DEFAULT_HEIGHT_PCT` up to this
 * share.
 */
export const AUTO_MAX_HEIGHT_PCT = 85;

/** A height the card can have, whole percent. */
export const clampHeightPct = (pct: number): number =>
  Math.min(MAX_HEIGHT_PCT, Math.max(MIN_HEIGHT_PCT, Math.round(pct)));

interface DrawerState {
  open: boolean;
  tab: DrawerTab;
  /** Share of the canvas height, percent; used once `resized`. */
  heightPct: number;
  /** The user has set a height, so the card no longer follows its content. */
  resized: boolean;
  poppedOut: readonly PopOutTab[];
  openTab: (tab: DrawerTab) => void;
  close: () => void;
  /** Close the drawer when it shows `tab`, else open it there. */
  toggleTab: (tab: DrawerTab) => void;
  setHeightPct: (pct: number) => void;
  /** The tab's window is open. */
  markPoppedOut: (tab: PopOutTab) => void;
  /** The tab's window is closed: the tab is back in the drawer. */
  returnPoppedOut: (tab: PopOutTab) => void;
}

export const useDrawer = create<DrawerState>()((set) => ({
  open: false,
  tab: "data",
  heightPct: DEFAULT_HEIGHT_PCT,
  resized: false,
  poppedOut: [],
  openTab: (tab) => {
    set({ open: true, tab });
  },
  close: () => {
    set({ open: false });
  },
  toggleTab: (tab) => {
    set((s) => (s.open && s.tab === tab ? { open: false } : { open: true, tab }));
  },
  setHeightPct: (pct) => {
    if (!Number.isFinite(pct)) return;
    set({ heightPct: clampHeightPct(pct), resized: true });
  },
  markPoppedOut: (tab) => {
    set((s) => (s.poppedOut.includes(tab) ? s : { poppedOut: [...s.poppedOut, tab] }));
  },
  returnPoppedOut: (tab) => {
    set((s) => ({ poppedOut: s.poppedOut.filter((other) => other !== tab) }));
  },
}));
