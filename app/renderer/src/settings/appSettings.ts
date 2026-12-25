// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/appSettings.ts — the settings the renderer owns: the student-tips
// switch and the app preferences of "All settings", saved on this machine like the theme, and the
// push of theme and tips to the engine, whose settings live only for the process (DATA_MODEL.md
// §2.2). Changed computing settings and preferences go to the main process, which keeps them and
// sends the engine's ones to every new engine (R79, main/settings.ts).
import "./appearance.css";

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { MotionGlobalConfig } from "motion/react";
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

/** The "All settings" dialog: closed, open, or open with the focus in its Profile section. */
export const useAllSettings = create<{ open: false | "top" | "profile" }>(() => ({ open: false }));

/** The values each app preference can take; main/settings.ts checks the same ones. */
export const PREF_OPTIONS = {
  decimal_sign: ["point", "comma"],
  sig_figs: [2, 3, 4, 5, 6, 8],
  density: ["comfortable", "compact"],
  font_size: ["small", "medium", "large"],
  motion: ["system", "reduced"],
} as const;

export type Prefs = {
  [K in keyof typeof PREF_OPTIONS]: (typeof PREF_OPTIONS)[K][number];
};

const DEFAULT_PREFS: Prefs = {
  decimal_sign: "point",
  sig_figs: 4,
  density: "comfortable",
  font_size: "medium",
  motion: "system",
};

const PREFS_KEY = "vibechem.prefs";

/** The saved preferences; anything missing or unknown is the default. */
function initialPrefs(): Prefs {
  let saved: Record<string, unknown> = {};
  try {
    saved = Object(JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "{}")) as typeof saved;
  } catch {
    // Private, broken or hand-edited storage: the defaults apply.
  }
  return Object.fromEntries(
    Object.entries(PREF_OPTIONS).map(([name, options]) => [
      name,
      (options as readonly unknown[]).includes(saved[name])
        ? saved[name]
        : DEFAULT_PREFS[name as keyof Prefs],
    ]),
  ) as Prefs;
}

export const useAppPrefs = create<Prefs>()(() => initialPrefs());

export function setPref<K extends keyof Prefs>(name: K, value: Prefs[K]): void {
  useAppPrefs.setState({ [name]: value } as Partial<Prefs>);
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(useAppPrefs.getState()));
  } catch {
    // Private or broken storage: keep the in-memory value and carry on.
  }
  keepOnThisMachine({ [name]: value });
}

/**
 * Takes the preferences kept in `settings.json`, which outlives this window's storage. One the user
 * changes while the file is read keeps the new value.
 */
export async function hydratePrefs(): Promise<void> {
  const before = useAppPrefs.getState();
  try {
    const saved = await window.vibechem?.readSettings?.();
    if (saved === undefined) return;
    const now = useAppPrefs.getState();
    const kept = Object.entries(PREF_OPTIONS).filter(
      ([name, options]) =>
        (options as readonly unknown[]).includes(saved[name]) &&
        now[name as keyof Prefs] === before[name as keyof Prefs],
    );
    useAppPrefs.setState(Object.fromEntries(kept.map(([name]) => [name, saved[name]])));
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(useAppPrefs.getState()));
  } catch (error) {
    console.error("[settings] could not read the kept settings", error);
  }
}

/** Text sizes scale with the root font size (`rem`); the default leaves the browser's. */
const FONT_SIZE: Record<Prefs["font_size"], string> = {
  small: "87.5%",
  medium: "",
  large: "112.5%",
};

/** Text size, motion and density act on the whole page, through its root element. */
function applyAppearance(): void {
  const { font_size, motion, density } = useAppPrefs.getState();
  const root = document.documentElement;
  root.style.fontSize = FONT_SIZE[font_size];
  root.dataset["motion"] = motion;
  root.dataset["density"] = density;
  MotionGlobalConfig.skipAnimations = motion === "reduced";
}

// When the module loads, so that pop-out windows get it too; they follow later changes through
// `storage`, which the browser sends to the other windows.
applyAppearance();
useAppPrefs.subscribe(applyAppearance);
window.addEventListener("storage", (event) => {
  if (event.key === PREFS_KEY) useAppPrefs.setState(initialPrefs());
});

const COMPUTING = [
  "cores_to_use",
  "memory_budget_fraction",
  "cache_cap_bytes",
  "default_seed",
  "auto_run_limit",
] as const;
export type AutoRunLimit = "low" | "medium" | "high" | "unlimited";
export type EngineSettings = Schemas["Settings"] & { auto_run_limit?: AutoRunLimit };
type ComputingSettings = Partial<Pick<EngineSettings, (typeof COMPUTING)[number]>>;

/** The engine's settings as last seen: what differs from them in a PUT answer is the user's change. */
let known: EngineSettings | undefined;

function keepOnThisMachine(changed: ComputingSettings | Partial<Prefs>): void {
  // Absent in a plain browser: computing settings then last as long as the engine.
  window.vibechem?.saveSettings?.(changed).catch((error: unknown) => {
    console.error("[settings] could not keep the settings", error);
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
      keepOnThisMachine(Object.fromEntries(changed.map((name) => [name, now[name]])));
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
 * The one wiring (App): take the kept preferences at start; sync when the engine is ready at start, again after every restart
 * (`generation`, state/engineStatus.ts), and after each theme or tips change; computing settings
 * are kept as the user changes them.
 */
export function useSettingsSync(): void {
  const queries = useQueryClient();
  const generation = useEngineStatus((s) => s.generation);
  useEffect(() => void hydratePrefs(), []);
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
