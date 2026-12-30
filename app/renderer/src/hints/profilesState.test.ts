// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/profilesState.test.ts — switching profiles puts all their settings in
// force, and what is changed while one is active goes back to it (plan_phase7.md §3.3).
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Draft } from "@/data/importData";
import { presetOf, savePreset, withPreset } from "@/data/importPresets";
import i18next, { setLanguage } from "@/i18n";
import { setTheme, useTheme } from "@/settings/theme";
import { resetLibraryPrefs, useLibraryPrefs } from "@/state/libraryPrefs";

import { bindHints, markUsed, useHints } from "./hintsState";
import {
  activeDefaultFolder,
  activeProfileSettings,
  emptySettings,
  loadProfiles,
  patchActiveProfile,
  type ProfileList,
  type ProfilesBridge,
  type ProfileSettings,
  useActiveProfileSettings,
  useProfiles,
  withProfiles,
} from "./profilesState";

const draft = (...names: string[]) =>
  ({
    columns: names.map((name) => ({ name, role: "features" })),
    ranges: [],
    touched: false,
  }) as unknown as Draft;
/** `draft` with its first column set aside: what a saved setup brings back. */
const chosen = (from: Draft): Draft => ({
  ...from,
  columns: from.columns.map((c, i) => (i === 0 ? { ...c, role: "sample_id" } : c)),
});

const annDraft = draft("id", "a", "b");
const annSettings: ProfileSettings = {
  ...emptySettings(),
  theme: "moonlight",
  language: "ja",
  favoriteBlocks: ["model.pls"],
  importSetups: {
    columnPresets: {},
    missingValueWords: ["n/a"],
    decimal: ",",
  },
  validation: { scheme: "kfold", folds: 5, seed: 1 },
  figureStyle: { dpi: 600 },
  reports: { choices: { logo: true }, templates: [] },
  defaultFolder: "/data/ann",
  seenHints: ["drag_from_port"],
};

function fakeBridge(start: ProfileList) {
  let list = start;
  const to = (activeId: string | null) => Promise.resolve((list = { ...list, activeId }));
  return {
    list: vi.fn(() => Promise.resolve(list)),
    create: vi.fn(() => to(null)),
    switchTo: vi.fn(to),
    update: vi.fn<ProfilesBridge["update"]>(() => Promise.resolve()),
    remove: vi.fn(() => to(null)),
    exportProfile: vi.fn(() => Promise.resolve()),
    importProfile: vi.fn(() => to("a")),
  } satisfies ProfilesBridge;
}

let bridge: ReturnType<typeof fakeBridge>;
const switchTo = (id: string | null) => withProfiles((b) => b.switchTo(id));
const updates = () => bridge.update.mock.calls;

beforeEach(async () => {
  localStorage.clear();
  bindHints(null);
  resetLibraryPrefs();
  useProfiles.setState({ list: null, failed: false });
  setTheme("daylight");
  setLanguage("en");
  savePreset(chosen(annDraft)); // makes the column setup of Ann's profile
  const annPresets = JSON.parse(localStorage.getItem("vibechem-import-presets") ?? "{}") as Record<
    string,
    ReturnType<typeof presetOf>
  >;
  localStorage.removeItem("vibechem-import-presets");
  const ann = {
    ...annSettings,
    importSetups: { ...annSettings.importSetups, columnPresets: annPresets },
  };
  bridge = fakeBridge({
    profiles: [
      { id: "a", name: "Ann", settings: ann },
      { id: "b", name: "Bob", settings: emptySettings() },
    ],
    activeId: null,
  });
  Object.assign(window, { vibechem: { profiles: bridge, setTheme: () => Promise.resolve() } });
  await loadProfiles();
});
afterEach(() => {
  Object.assign(window, { vibechem: undefined });
  vi.restoreAllMocks();
});

describe("switching profiles", () => {
  it("applies every setting of the profile, and writes none back", async () => {
    useLibraryPrefs.getState().toggleFavorite("preprocess.snv"); // this machine's
    const active = renderHook(() => useActiveProfileSettings());
    expect(active.result.current).toBeNull();
    expect(withPreset(annDraft)).toBeNull();

    await switchTo("a");
    active.rerender();
    expect(useTheme.getState().theme).toBe("moonlight");
    expect(i18next.language).toBe("ja");
    expect(useLibraryPrefs.getState().favorites).toEqual(["model.pls"]);
    expect(withPreset(annDraft)?.columns[0]?.role).toBe("sample_id");
    expect(useHints.getState().seenHints).toEqual(["drag_from_port"]);
    expect(active.result.current).toMatchObject({
      validation: annSettings.validation,
      figureStyle: annSettings.figureStyle,
      reports: annSettings.reports,
      defaultFolder: "/data/ann",
      importSetups: { missingValueWords: ["n/a"], decimal: "," },
    });
    expect(updates()).toEqual([]);
  });

  it("keeps theme and language where a profile has none, and this machine's lists apart", async () => {
    useLibraryPrefs.getState().toggleFavorite("preprocess.snv");
    await switchTo("a");
    await switchTo("b");
    expect(useTheme.getState().theme).toBe("moonlight");
    expect(i18next.language).toBe("ja");
    expect(useLibraryPrefs.getState().favorites).toEqual([]);
    expect(withPreset(annDraft)).toBeNull();
    expect(useHints.getState().seenHints).toEqual([]);
    await switchTo(null);
    expect(useLibraryPrefs.getState().favorites).toEqual(["preprocess.snv"]);
    expect(updates()).toEqual([]);
  });

  it("exposes the active defaults and default folder without a hook", async () => {
    expect(activeProfileSettings()).toBeNull();
    expect(activeDefaultFolder()).toBeNull();
    await switchTo("a");
    expect(activeProfileSettings()?.defaultFolder).toBe("/data/ann");
    expect(activeDefaultFolder()).toBe("/data/ann");
    await switchTo(null);
    expect(activeProfileSettings()).toBeNull();
    expect(activeDefaultFolder()).toBeNull();
  });

  it("applies an imported profile that becomes the active one", async () => {
    await withProfiles((b) => b.importProfile());
    expect(useTheme.getState().theme).toBe("moonlight");
    expect(useLibraryPrefs.getState().favorites).toEqual(["model.pls"]);
  });
});

describe("changes while a profile is active", () => {
  it("go back to it, one field at a time", async () => {
    await switchTo("b");
    setTheme("moonlight");
    setLanguage("vi");
    useLibraryPrefs.getState().toggleFavorite("model.pls");
    markUsed("block_waiting");
    expect(updates()).toEqual([
      ["b", { theme: "moonlight" }],
      ["b", { language: "vi" }],
      ["b", { favoriteBlocks: ["model.pls"] }],
      ["b", { seenHints: ["block_waiting"], dismissedHints: {} }],
    ]);
    expect(renderHook(() => useActiveProfileSettings()).result.current?.theme).toBe("moonlight");
  });

  it("keep a saved column setup in the profile, without the other setups of this machine", async () => {
    savePreset(chosen(draft("machine", "x")));
    await switchTo("b");
    const mine = draft("sample", "y");
    savePreset(chosen(mine));
    savePreset(chosen(draft("other", "z")));
    const [id, patch] = updates().at(-1) ?? [];
    expect(id).toBe("b");
    expect(Object.values(patch?.importSetups?.columnPresets ?? {})).toEqual([
      presetOf(chosen(mine)),
      presetOf(chosen(draft("other", "z"))),
    ]);
    expect(patch?.importSetups).toMatchObject({ missingValueWords: [], decimal: null });
  });

  it("are not sent without a profile", () => {
    patchActiveProfile({ defaultFolder: "/data" });
    setTheme("moonlight");
    useLibraryPrefs.getState().toggleFavorite("model.pls");
    expect(updates()).toEqual([]);
  });

  it("never throw when they cannot be saved", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await switchTo("b");
    bridge.update.mockRejectedValueOnce(new Error("disk full"));
    patchActiveProfile({ defaultFolder: "/data" });
    expect(updates()).toEqual([["b", { defaultFolder: "/data" }]]);
    await Promise.resolve();
    bridge.update.mockImplementationOnce(() => {
      throw new Error("no bridge");
    });
    expect(() => {
      patchActiveProfile({ defaultFolder: null });
    }).not.toThrow();
    expect(error).toHaveBeenCalledTimes(2);
  });
});
