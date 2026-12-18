// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/libraryPrefs.ts — favourite and recently used blocks, remembered on this
// machine (TASKS.md T6.17a). Storage failures never throw, as in `settings/theme.ts`.
import { create } from "zustand";

export const FAVORITES_KEY = "vibechem.favorites";
export const RECENT_KEY = "vibechem.recentBlocks";
/** How many recently used blocks are kept (most recent first). */
export const MAX_RECENT = 6;

/** Read a saved string list; any missing, broken or non-JSON value is an empty list. */
function readList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeList(key: string, list: readonly string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Private or broken storage: keep the in-memory value and carry on.
  }
}

/** The saved favourites and recent blocks, for the store's initial state and tests. */
export function loadLibraryPrefs(): { favorites: string[]; recent: string[] } {
  return { favorites: readList(FAVORITES_KEY), recent: readList(RECENT_KEY).slice(0, MAX_RECENT) };
}

interface LibraryPrefsState {
  favorites: string[];
  /** Most recently used first, at most `MAX_RECENT`. */
  recent: string[];
  toggleFavorite: (blockId: string) => void;
  recordRecent: (blockId: string) => void;
  isFavorite: (blockId: string) => boolean;
}

export const useLibraryPrefs = create<LibraryPrefsState>()((set, get) => ({
  ...loadLibraryPrefs(),
  toggleFavorite: (blockId) => {
    const favorites = get().favorites.includes(blockId)
      ? get().favorites.filter((id) => id !== blockId)
      : [...get().favorites, blockId];
    writeList(FAVORITES_KEY, favorites);
    set({ favorites });
  },
  recordRecent: (blockId) => {
    const recent = [blockId, ...get().recent.filter((id) => id !== blockId)].slice(0, MAX_RECENT);
    writeList(RECENT_KEY, recent);
    set({ recent });
  },
  isFavorite: (blockId) => get().favorites.includes(blockId),
}));

/** Forget saved and in-memory preferences (tests). */
export function resetLibraryPrefs(): void {
  try {
    localStorage.removeItem(FAVORITES_KEY);
    localStorage.removeItem(RECENT_KEY);
  } catch {
    // Storage unavailable: resetting the in-memory state below is enough.
  }
  useLibraryPrefs.setState({ favorites: [], recent: [] });
}
