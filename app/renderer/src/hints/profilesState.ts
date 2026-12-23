// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/profilesState.ts — the profiles as the page sees them. The main process
// keeps them (main/profiles.ts) behind `window.vibechem.profiles`; the hints follow the active one.
import { create } from "zustand";

import { bindHints, type HintRecord } from "./hintsState";

export interface ProfileView {
  id: string;
  name: string;
  settings: Partial<HintRecord>;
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
  update(id: string, patch: HintRecord): Promise<unknown>;
  remove(id: string): Promise<ProfileList>;
  /** The main process asks where to save the file. */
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

function adopt(list: ProfileList): void {
  const before = useProfiles.getState().list;
  useProfiles.setState({ list });
  if (before !== null && before.activeId === list.activeId) return;
  const active = list.profiles.find((p) => p.id === list.activeId);
  if (active === undefined) {
    bindHints(null);
    return;
  }
  const { seenHints = [], dismissedHints = {} } = active.settings;
  bindHints({ seenHints, dismissedHints }, (record) => {
    profilesBridge()
      ?.update(active.id, record)
      .catch((error: unknown) => {
        console.error("[profiles] hints not saved", error);
      });
  });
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

/** At start, so the active profile's hints apply before the first one could show. */
export function loadProfiles(): Promise<void> {
  return withProfiles((bridge) => bridge.list());
}
