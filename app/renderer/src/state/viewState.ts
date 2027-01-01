// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/viewState.ts — persistent per-surface UI view state keyed by string
// (drawer tabs, viewers, plots, block panel) and mirrored bidirectionally across pop-out windows.
import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";

import { useProject } from "./project";

export type ViewStateEntry = Readonly<Record<string, unknown>>;

export interface PopoutFocusTarget {
  elementKey: string;
  title?: string | undefined;
}

export interface ViewStateStore {
  views: Readonly<Record<string, ViewStateEntry>>;
  /** Merge a partial update into one keyed view entry (shallow no-op when unchanged). */
  setView: (key: string, patch: ViewStateEntry) => void;
  /** Merge multiple keyed view entries received from another window. */
  mergeViews: (entries: Readonly<Record<string, ViewStateEntry>>) => void;
  /** Replace the full map (initial pop-out handshake). */
  replaceViews: (views: Readonly<Record<string, ViewStateEntry>>) => void;
  /** Remove a single key. */
  clearView: (key: string) => void;
  /** Drop all ephemeral view state (e.g. project closed or switched). */
  reset: () => void;
}

function sameEntry(a: ViewStateEntry | undefined, b: ViewStateEntry): boolean {
  if (a === undefined) return false;
  for (const [k, v] of Object.entries(b)) {
    if (!Object.is(a[k], v)) return false;
  }
  return true;
}

export const useViewState = create<ViewStateStore>()((set) => ({
  views: {},
  setView: (key, patch) => {
    set((state) => {
      const current = state.views[key];
      if (sameEntry(current, patch)) return state;
      return {
        views: {
          ...state.views,
          [key]: { ...current, ...patch },
        },
      };
    });
  },
  mergeViews: (entries) => {
    set((state) => {
      let changed = false;
      const next: Record<string, ViewStateEntry> = { ...state.views };
      for (const [key, patch] of Object.entries(entries)) {
        const current = next[key];
        if (!sameEntry(current, patch)) {
          next[key] = { ...current, ...patch };
          changed = true;
        }
      }
      return changed ? { views: next } : state;
    });
  },
  replaceViews: (views) => {
    set({ views: { ...views } });
  },
  clearView: (key) => {
    set((state) => {
      if (!(key in state.views)) return state;
      return {
        views: Object.fromEntries(Object.entries(state.views).filter(([k]) => k !== key)),
      };
    });
  },
  reset: () => {
    set((state) => (Object.keys(state.views).length === 0 ? state : { views: {} }));
  },
}));

// Closing or switching projects drops the previous project's ephemeral UI view state.
// Opening a project from `null` (including pop-out hydration) preserves already-synced views.
useProject.subscribe((now, before) => {
  const prevId = before.project?.project_id;
  const nextId = now.project?.project_id;
  if (prevId !== undefined && prevId !== nextId) {
    useViewState.getState().reset();
  }
});

/**
 * Persistent UI view state backed by `useViewState` when `key` is defined, or local component state
 * when `key` is omitted (e.g. standalone previews or unit tests without a key).
 */
export function usePersistentViewState<T extends Record<string, unknown>>(
  key: string | undefined,
  defaults: T,
): [T, (patch: Partial<T> | ((prev: T) => Partial<T>)) => void] {
  const stored = useViewState((s) => (key === undefined ? undefined : s.views[key]));
  const [local, setLocal] = useState<Partial<T>>({});
  const defaultsRef = useRef(defaults);
  useEffect(() => {
    defaultsRef.current = defaults;
  });

  const current: T = {
    ...defaults,
    ...(key === undefined ? local : (stored as Partial<T> | undefined)),
  };

  const update = useCallback(
    (patch: Partial<T> | ((prev: T) => Partial<T>)) => {
      if (key === undefined) {
        setLocal((prevLocal) => {
          const base = { ...defaultsRef.current, ...prevLocal };
          const next = typeof patch === "function" ? patch(base) : patch;
          return { ...prevLocal, ...next };
        });
        return;
      }
      const prevStored = (useViewState.getState().views[key] ?? {}) as Partial<T>;
      const base = { ...defaultsRef.current, ...prevStored };
      const next = typeof patch === "function" ? patch(base) : patch;
      useViewState.getState().setView(key, next);
    },
    [key],
  );

  return [current, update];
}
