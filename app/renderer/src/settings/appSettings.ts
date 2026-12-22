// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/appSettings.ts — the settings the renderer owns: the student-tips
// switch, saved on this machine like the theme, and the push of both to the engine, whose settings
// live only for the process (DATA_MODEL.md §2.2). Changed computing settings go to the main process,
// which keeps them and sends them to every new engine (R79, main/settings.ts).
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";

import { getEngineConnection, request, type Schemas } from "@/api/client";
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

const COMPUTING = [
  "cores_to_use",
  "memory_budget_fraction",
  "cache_cap_bytes",
  "default_seed",
] as const;
type EngineSettings = Schemas["Settings"];
type ComputingSettings = Partial<Pick<EngineSettings, (typeof COMPUTING)[number]>>;

/** The engine's settings as last seen: what differs from them in a PUT answer is the user's change. */
let known: EngineSettings | undefined;

function saveComputingSettings(changed: ComputingSettings): void {
  // Absent in a plain browser: the settings then last as long as the engine.
  const bridge = window.vibechem as
    { saveSettings?: (values: ComputingSettings) => Promise<unknown> } | undefined;
  bridge?.saveSettings?.(changed).catch((error: unknown) => {
    console.error("[settings] could not keep the computing settings", error);
  });
}

/**
 * Keeps the computing settings the user changes. Every PUT writes its answer into the ["settings"]
 * cache (`setQueryData`, a `manual` update), so this sees all of them; answers to a GET are only
 * remembered, so the engine's defaults are never saved as a choice. Returns the way to stop it.
 */
export function keepComputingSettings(queries: QueryClient): () => void {
  known = queries.getQueryData<EngineSettings>(["settings"]);
  return queries.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    if (event.query.queryKey[0] !== "settings") return;
    const before = known;
    const now = event.query.state.data as EngineSettings;
    known = now;
    if (event.action.manual !== true || before === undefined) return;
    const changed = COMPUTING.filter((name) => now[name] !== before[name]);
    if (changed.length > 0) {
      saveComputingSettings(Object.fromEntries(changed.map((name) => [name, now[name]])));
    }
  });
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
    known = updated; // the values of this engine, not a change by the user
    queries?.setQueryData(["settings"], updated);
  } catch (error) {
    console.error("[settings] could not push the saved choices to the engine", error);
  }
}

/**
 * The one wiring (App): sync when the engine is ready at start, again after every restart
 * (`generation`, state/engineStatus.ts), and after each theme or tips change; computing settings
 * are kept as the user changes them.
 */
export function useSettingsSync(): void {
  const queries = useQueryClient();
  const generation = useEngineStatus((s) => s.generation);
  useEffect(() => keepComputingSettings(queries), [queries]);
  useEffect(() => {
    const sync = (): void => void syncSettingsToEngine(queries);
    sync();
    const stop = [useTheme.subscribe(sync), useShowTips.subscribe(sync)];
    return () => {
      for (const off of stop) off();
    };
  }, [queries, generation]);
}
