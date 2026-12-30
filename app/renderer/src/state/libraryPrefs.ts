// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/libraryPrefs.ts — favourite and recently used blocks and collapsed library
// sections, remembered on this machine (TASKS.md T6.17a, DC-15). Storage failures never throw, as in `settings/theme.ts`.
import { create } from "zustand";

export const FAVORITES_KEY = "vibechem.favorites";
export const RECENT_KEY = "vibechem.recentBlocks";
export const COLLAPSED_KEY = "vibechem.collapsedSections";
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

/** The saved preferences, for the store's initial state and tests. */
export function loadLibraryPrefs(): Pick<
  LibraryPrefsState,
  "favorites" | "recent" | "collapsedSections"
> {
  return {
    favorites: readList(FAVORITES_KEY),
    recent: readList(RECENT_KEY).slice(0, MAX_RECENT),
    collapsedSections: readList(COLLAPSED_KEY),
  };
}

const keepLocal = (favorites: string[]) => {
  writeList(FAVORITES_KEY, favorites);
};
let keepFavorites = keepLocal;

/** Takes the favourites of a profile and how to keep them; `null` is "no profile": this machine's. */
export function bindFavorites(
  favorites: readonly string[] | null,
  keep?: (favorites: string[]) => void,
): void {
  keepFavorites = favorites === null || keep === undefined ? keepLocal : keep;
  useLibraryPrefs.setState({
    favorites: favorites === null ? readList(FAVORITES_KEY) : [...favorites],
  });
}

interface LibraryPrefsState {
  favorites: string[];
  /** Most recently used first, at most `MAX_RECENT`. */
  recent: string[];
  /** Ids (block classes) of the library sections folded by the user; all others are open. */
  collapsedSections: string[];
  toggleFavorite: (blockId: string) => void;
  recordRecent: (blockId: string) => void;
  isFavorite: (blockId: string) => boolean;
  toggleSection: (id: string) => void;
  setCollapsedSections: (ids: readonly string[]) => void;
  isSectionCollapsed: (id: string) => boolean;
}

/** `list` without `id` if it is there, else with it at the end. */
const toggled = (list: readonly string[], id: string): string[] =>
  list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

export const useLibraryPrefs = create<LibraryPrefsState>()((set, get) => ({
  ...loadLibraryPrefs(),
  toggleFavorite: (blockId) => {
    const favorites = toggled(get().favorites, blockId);
    set({ favorites });
    keepFavorites(favorites);
  },
  recordRecent: (blockId) => {
    const recent = [blockId, ...get().recent.filter((id) => id !== blockId)].slice(0, MAX_RECENT);
    writeList(RECENT_KEY, recent);
    set({ recent });
  },
  isFavorite: (blockId) => get().favorites.includes(blockId),
  toggleSection: (id) => {
    const collapsedSections = toggled(get().collapsedSections, id);
    writeList(COLLAPSED_KEY, collapsedSections);
    set({ collapsedSections });
  },
  setCollapsedSections: (ids) => {
    const collapsedSections = [...ids];
    writeList(COLLAPSED_KEY, collapsedSections);
    set({ collapsedSections });
  },
  isSectionCollapsed: (id) => get().collapsedSections.includes(id),
}));

/** Forget saved and in-memory preferences (tests). */
export function resetLibraryPrefs(): void {
  try {
    localStorage.removeItem(FAVORITES_KEY);
    localStorage.removeItem(RECENT_KEY);
    localStorage.removeItem(COLLAPSED_KEY);
  } catch {
    // Storage unavailable: resetting the in-memory state below is enough.
  }
  keepFavorites = keepLocal;
  useLibraryPrefs.setState({ favorites: [], recent: [], collapsedSections: [] });
}
