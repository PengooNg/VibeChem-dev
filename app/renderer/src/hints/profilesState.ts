// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/profilesState.ts — the profiles as the page sees them. The main process
// keeps them (main/profiles.ts) behind `window.vibechem.profiles`; the page follows the active one
// and writes back what the user changes while it is active.
import { create } from "zustand";

import { bindPresets } from "@/data/importPresets";
import i18next, { LANGUAGES, setLanguage } from "@/i18n";
import { setTheme, useTheme } from "@/settings/theme";
import { bindFavorites } from "@/state/libraryPrefs";
import { bindRecentProjects } from "@/state/recents";

import { bindHints } from "./hintsState";

/** As `ProfileSettings` of main/profiles.ts, which checks every value. */
export interface ProfileSettings {
  importSetups: {
    columnPresets: Parameters<typeof bindPresets>[0] & object;
    missingValueWords: string[];
    decimal: "." | "," | null;
  };
  /** An absent field means the app's default. */
  validation: { scheme?: string; folds?: number; seed?: number };
  figureStyle: {
    journalSize?: string;
    font?: string;
    palette?: string;
    dpi?: number;
    fileType?: string;
  };
  reports: {
    choices: Record<string, string | number | boolean>;
    templates: { name: string; content: string }[];
  };
  favoriteBlocks: string[];
  recentProjects: string[];
  defaultFolder: string | null;
  /** `null`: whatever this computer is set to. */
  language: "en" | "ja" | "vi" | "zh" | null;
  theme: "daylight" | "moonlight" | null;
  seenHints: string[];
  dismissedHints: Record<string, number>;
}

export function emptySettings(): ProfileSettings {
  return {
    importSetups: { columnPresets: {}, missingValueWords: [], decimal: null },
    validation: {},
    figureStyle: {},
    reports: { choices: {}, templates: [] },
    favoriteBlocks: [],
    recentProjects: [],
    defaultFolder: null,
    language: null,
    theme: null,
    seenHints: [],
    dismissedHints: {},
  };
}

export interface ProfileView {
  id: string;
  name: string;
  settings: ProfileSettings;
}

export interface ProfileList {
  profiles: ProfileView[];
  activeId: string | null;
}

/** What the preload offers. Each change answers with the list as it is afterwards. */
export interface ProfilesBridge {
  list(): Promise<ProfileList>;
  create(name: string): Promise<ProfileList>;
  switchTo(id: string | null): Promise<ProfileList>;
  update(id: string, patch: Partial<ProfileSettings>): Promise<unknown>;
  remove(id: string): Promise<ProfileList>;
  /** The main process keeps a renamed profile under a new id. */
  rename?(id: string, name: string): Promise<ProfileList>;
  /** The main process asks where to save the file; `false` when the user cancels. */
  exportProfile(id: string): Promise<unknown>;
  /** The main process asks for the file; `null` when the user cancels. */
  importProfile(): Promise<ProfileList | null>;
}

/** Absent in a plain browser: then there are no profiles. */
export function profilesBridge(): ProfilesBridge | undefined {
  return (window.vibechem as { profiles?: ProfilesBridge } | undefined)?.profiles;
}

export const useProfiles = create<{ list: ProfileList | null; failed: boolean }>(() => ({
  list: null,
  failed: false,
}));

const activeOf = (list: ProfileList | null) => list?.profiles.find((p) => p.id === list.activeId);

/** The active profile's settings as they are now; `null` without a profile. */
export function activeProfileSettings(): ProfileSettings | null {
  return activeOf(useProfiles.getState().list)?.settings ?? null;
}

/** The active profile's defaults (validation, figure style, …); `null` without a profile. */
export function useActiveProfileSettings(): ProfileSettings | null {
  return useProfiles((s) => activeOf(s.list)?.settings ?? null);
}

/** The default folder of the active profile, for pickers that have one; `null` when unset. */
export function activeDefaultFolder(): string | null {
  return activeProfileSettings()?.defaultFolder ?? null;
}

/** Keeps a change in profile `id`, here and in the main process. Never throws. */
function patchProfile(id: string, patch: Partial<ProfileSettings>): void {
  const { list } = useProfiles.getState();
  if (list !== null) {
    const profiles = list.profiles.map((p) =>
      p.id === id ? { ...p, settings: { ...p.settings, ...patch } } : p,
    );
    useProfiles.setState({ list: { ...list, profiles } });
  }
  const failed = (error: unknown) => {
    console.error("[profiles] settings not saved", error);
  };
  try {
    profilesBridge()?.update(id, patch).catch(failed);
  } catch (error) {
    failed(error);
  }
}

/** Keeps a change in the active profile; does nothing without one. */
export function patchActiveProfile(patch: Partial<ProfileSettings>): void {
  const id = useProfiles.getState().list?.activeId;
  if (id != null) patchProfile(id, patch);
}

/** Puts the settings of the newly active profile in force; `undefined`: this machine's again. */
function apply(active: ProfileView | undefined): void {
  if (active === undefined) {
    bindHints(null);
    bindFavorites(null);
    bindRecentProjects(null);
    bindPresets(null);
    return;
  }
  const { id } = active;
  const settings = { ...emptySettings(), ...active.settings };
  const { theme, language, seenHints, dismissedHints, importSetups } = settings;
  bindHints({ seenHints, dismissedHints }, (record) => {
    patchProfile(id, record);
  });
  bindRecentProjects(settings.recentProjects, (recentProjects) => {
    patchProfile(id, { recentProjects });
  });
  bindFavorites(settings.favoriteBlocks, (favoriteBlocks) => {
    patchProfile(id, { favoriteBlocks });
  });
  bindPresets(importSetups.columnPresets, (columnPresets) => {
    const held = useProfiles.getState().list?.profiles.find((p) => p.id === id);
    patchProfile(id, {
      importSetups: { ...importSetups, ...held?.settings.importSetups, columnPresets },
    });
  });
  if (theme !== null && theme !== useTheme.getState().theme) setTheme(theme);
  if (language !== null && LANGUAGES.includes(language) && language !== i18next.language) {
    setLanguage(language);
  }
}

// The theme and the language are changed from several places: follow the value, not the control.
useTheme.subscribe(({ theme }, before) => {
  const active = activeOf(useProfiles.getState().list);
  if (theme !== before.theme && active !== undefined && active.settings.theme !== theme) {
    patchActiveProfile({ theme });
  }
});
i18next.on("languageChanged", (lng) => {
  const language = LANGUAGES.find((l) => l === lng);
  const active = activeOf(useProfiles.getState().list);
  if (language !== undefined && active !== undefined && active.settings.language !== language) {
    patchActiveProfile({ language });
  }
});

function adopt(list: ProfileList): void {
  const before = useProfiles.getState().list;
  useProfiles.setState({ list });
  if (before === null || before.activeId !== list.activeId) apply(activeOf(list));
}

/** Runs one call to the main process; a failure is shown, never thrown. */
export async function withProfiles(
  call: (bridge: ProfilesBridge) => Promise<ProfileList | null>,
): Promise<void> {
  const bridge = profilesBridge();
  if (bridge === undefined) return;
  useProfiles.setState({ failed: false });
  try {
    const list = await call(bridge);
    if (list !== null) adopt(list);
  } catch (error) {
    console.error("[profiles]", error);
    useProfiles.setState({ failed: true });
  }
}

/** At start, so the active profile applies before the first hint could show. */
export function loadProfiles(): Promise<void> {
  return withProfiles((bridge) => bridge.list());
}
