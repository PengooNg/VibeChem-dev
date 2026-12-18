// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/appSettings.ts — the settings the renderer owns: the student-tips
// switch, saved on this machine like the theme, and the push of both to the engine, whose settings
// live only for the process (DATA_MODEL.md §2.2).
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";

import { getEngineConnection, request } from "@/api/client";
import { useEngineStatus } from "@/state/engineStatus";

import { useTheme } from "./theme";

const KEY = "vibechem.showStudentTips";

/** The saved switch; on first start the tips are on (they explain the blocks to students). */
function initialShowTips(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "false";
  } catch {
    return true; // private or broken storage: the tips simply stay on
  }
}

export const useShowTips = create<{ showStudentTips: boolean }>(() => ({
  showStudentTips: initialShowTips(),
}));

/** The user's pick in settings: kept for the next start (localStorage is the restart store). */
export function setShowStudentTips(showStudentTips: boolean): void {
  useShowTips.setState({ showStudentTips });
  try {
    window.localStorage.setItem(KEY, showStudentTips ? "true" : "false");
  } catch {
    // Private or broken storage: keep the in-memory value and carry on.
  }
}

/**
 * Pushes the saved theme and tips to the engine: it starts from defaults after every start, so the
 * app sends them again (fire and forget — a failure is logged, never blocks the UI or throws).
 * `queries` writes the answer into the ["settings"] cache, so a later core change in
 * `useCoresSetting` never PUTs stale theme or tips back to the engine.
 */
export async function syncSettingsToEngine(queries?: QueryClient): Promise<void> {
  try {
    const c = await getEngineConnection();
    const current = await request(c, "get", "/api/v1/settings");
    const updated = await request(c, "put", "/api/v1/settings", {
      body: {
        ...current,
        theme: useTheme.getState().theme,
        show_student_tips: useShowTips.getState().showStudentTips,
      },
    });
    queries?.setQueryData(["settings"], updated);
  } catch (error) {
    console.error("[settings] could not push the saved choices to the engine", error);
  }
}

/**
 * The one wiring (App): sync when the engine is ready at start, again after every restart
 * (`generation`, state/engineStatus.ts), and after each theme or tips change.
 */
export function useSettingsSync(): void {
  const queries = useQueryClient();
  const generation = useEngineStatus((s) => s.generation);
  useEffect(() => {
    const sync = (): void => void syncSettingsToEngine(queries);
    sync();
    const stop = [useTheme.subscribe(sync), useShowTips.subscribe(sync)];
    return () => {
      for (const off of stop) off();
    };
  }, [queries, generation]);
}
