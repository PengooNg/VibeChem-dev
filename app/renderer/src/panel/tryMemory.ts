// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/tryMemory.ts — in-memory Tune UI state and misclick state memory.
//
// Keyed by `${nodeId}:${scopeKey}:${paramId}` (where `scopeKey` is "" for flat params or
// `${parentParamId}=${parentValue}` for scoped `try["when"]` sub-params):
// - `open`: whether the row is currently morphed into Tune mode (even with 0 or 1 selections).
// - `draftChoices`: partial (< 2) multi-select choices while Tune is open, so macro sub-groups and
//   toggles stay reactive without writing invalid 1-value sweeps into `node.try`.
// - `memory`: last non-empty `TryValues` (plus optional `when` sub-branches for controller params)
//   stashed when the user clicks `× Stop tune`, so a misclick followed by `+ Tune` restores it
//   immediately instead of losing work.
import { create } from "zustand";

import type { TryValues } from "@/state/pipeline";

export type TuneChoice = string | number | boolean;

export interface StashedTune {
  values: TryValues;
  /** Controller-only: stashed `try["when"][paramId]` map so re-enabling Tune restores method grids. */
  whenBranches?: Readonly<Record<string, Readonly<Record<string, TryValues>>>>;
}

export function tryMemoryKey(nodeId: string, scopeKey: string, paramId: string): string {
  return `${nodeId}:${scopeKey}:${paramId}`;
}

interface TryMemoryState {
  open: Readonly<Record<string, boolean>>;
  draftChoices: Readonly<Record<string, readonly TuneChoice[]>>;
  memory: Readonly<Record<string, StashedTune>>;
  setOpen: (key: string, isOpen: boolean) => void;
  setDraftChoices: (key: string, choices: readonly TuneChoice[] | null) => void;
  stash: (key: string, entry: StashedTune) => void;
  forget: (key: string) => void;
  resetAll: () => void;
}

const omit = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

export const useTryMemory = create<TryMemoryState>()((set) => ({
  open: {},
  draftChoices: {},
  memory: {},
  setOpen: (key, isOpen) => {
    set((s) => {
      if (isOpen) return { open: { ...s.open, [key]: true } };
      if (!(key in s.open) && !(key in s.draftChoices)) return s;
      return { open: omit(s.open, key), draftChoices: omit(s.draftChoices, key) };
    });
  },
  setDraftChoices: (key, choices) => {
    set((s) => {
      if (choices === null) {
        if (!(key in s.draftChoices)) return s;
        return { draftChoices: omit(s.draftChoices, key) };
      }
      // Too few values to store: the row stays open, also when its values came from a file.
      return {
        open: { ...s.open, [key]: true },
        draftChoices: { ...s.draftChoices, [key]: choices },
      };
    });
  },
  stash: (key, entry) => {
    set((s) => ({ memory: { ...s.memory, [key]: entry } }));
  },
  forget: (key) => {
    set((s) => {
      if (!(key in s.memory)) return s;
      return { memory: omit(s.memory, key) };
    });
  },
  resetAll: () => {
    set({ open: {}, draftChoices: {}, memory: {} });
  },
}));
