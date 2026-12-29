// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/profiles.test.ts — the named profiles of this computer (plan_phase7.md §3.3).
// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProfilesStore, type ProfileSettings, readProfileFile } from "./profiles";
import { createSettingsStore } from "./settings";

const SETTINGS: ProfileSettings = {
  importSetups: {
    columnPresets: {
      "3-abc": {
        roles: { id: "sample_id", prototype: "class" },
        ranges: [{ name: null, from: "400", to: "4000" }],
      },
      "4-def": { roles: { id: "sample_id" }, types: { grade: "ordinal" }, ranges: [] },
    },
    missingValueWords: ["n/a", "-"],
    decimal: ",",
  },
  validation: { scheme: "kfold", folds: 5, seed: 7 },
  figureStyle: {
    journalSize: "single",
    font: "Arial",
    palette: "colour_blind",
    dpi: 600,
    fileType: "tiff",
  },
  reports: {
    choices: { include_figures: true, format: "pdf" },
    templates: [{ name: "Lab report", content: "# {{title}}" }],
  },
  favoriteBlocks: ["preprocess.snv"],
  recentProjects: ["/home/ann/nir", "C:\\data\\raman"],
  defaultFolder: "/home/ann",
  language: "vi",
  theme: "moonlight",
  seenHints: ["drag_from_port"],
  dismissedHints: { double_click_block: 1 },
};

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "vibechem-profiles-"));
  file = join(folder, "user", "profiles.json");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

const store = () => createProfilesStore(file);
const stored = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

describe("profiles", () => {
  it("starts with no profile and writes nothing", () => {
    expect(store().listProfiles()).toEqual([]);
    expect(store().getActiveProfile()).toBeNull();
    expect(readdirSync(folder)).toEqual([]);
  });

  it("creates, keeps for the next start and leaves no temporary file", () => {
    const made = store().createProfile("  NIR of food ", SETTINGS);
    expect(made.name).toBe("NIR of food");
    expect(made.settings).toEqual(SETTINGS);
    expect(store().listProfiles()).toEqual([made]);
    expect(store().getActiveProfile()).toEqual(made);
    expect(stored()["schema_version"]).toBe(1);
    expect(readdirSync(join(folder, "user"))).toEqual(["profiles.json"]);
  });

  it("fills what a new profile was not given with empty defaults", () => {
    const { settings } = store().createProfile("A");
    expect(settings).toEqual({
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
    });
  });

  it("changes only the settings it is given", () => {
    const made = store().createProfile("A", SETTINGS);
    const changed = store().updateProfile(made.id, { theme: "daylight", seenHints: [] });
    expect(changed.settings).toEqual({ ...SETTINGS, theme: "daylight", seenHints: [] });
    expect(store().getActiveProfile()).toEqual(changed);
  });

  it("switches between profiles and back to none", () => {
    const a = store().createProfile("A");
    const b = store().createProfile("B");
    expect(store().getActiveProfile()?.id).toBe(b.id);
    expect(store().switchProfile(a.id)?.id).toBe(a.id);
    expect(store().getActiveProfile()?.id).toBe(a.id);
    expect(store().switchProfile(null)).toBeNull();
    expect(store().getActiveProfile()).toBeNull();
    expect(store().listProfiles()).toHaveLength(2);
  });

  it("removes a profile; removing the active one leaves none active", () => {
    const a = store().createProfile("A");
    const b = store().createProfile("B");
    store().deleteProfile(a.id);
    expect(store().getActiveProfile()?.id).toBe(b.id);
    store().deleteProfile(b.id);
    expect(store().listProfiles()).toEqual([]);
    expect(store().getActiveProfile()).toBeNull();
  });

  it("refuses an id it does not have", () => {
    for (const id of ["nope", "__proto__", "constructor", "../../settings"]) {
      expect(() => store().switchProfile(id)).toThrow("no such profile");
      expect(() => store().updateProfile(id, {})).toThrow("no such profile");
      expect(() => store().deleteProfile(id)).toThrow("no such profile");
      expect(() => store().exportProfile(id)).toThrow("no such profile");
    }
  });

  it("numbers a name that is already taken", () => {
    const names = ["Ann", "ann", "Ann", "x".repeat(80), "x".repeat(80)].map(
      (name) => store().createProfile(name).name,
    );
    expect(names).toEqual(["Ann", "ann (2)", "Ann (3)", "x".repeat(80), `${"x".repeat(76)} (2)`]);
  });

  it.each([["", "   ", "x".repeat(81), "a\nb", 3, null]].flat())("refuses the name %j", (name) => {
    expect(() => store().createProfile(name as string)).toThrow("profile name");
  });

  it("keeps Chinese as the language", () => {
    const made = store().createProfile("A");
    expect(store().updateProfile(made.id, { language: "zh" }).settings.language).toBe("zh");
  });

  it.each([
    ["a computer setting", { cores_to_use: 4 }],
    ["a memory limit", { memory_budget_fraction: 0.5 }],
    ["a cache size", { cache_cap_bytes: 1 }],
    ["project data", { datasets: [] }],
    ["a wrong type", { language: "de" }],
    ["an unknown nested key", { validation: { scheme: "kfold", cores_to_use: 1 } }],
    ["too few folds", { validation: { folds: 1 } }],
    ["a relative folder", { defaultFolder: "data" }],
    ["a folder that climbs out", { recentProjects: ["/home/ann/../root"] }],
    ["something that is not an object", null],
  ])("does not keep %s", (_name, patch) => {
    const made = store().createProfile("A");
    const before = readFileSync(file, "utf8");
    expect(() => store().updateProfile(made.id, patch)).toThrow("profile");
    expect(() => store().createProfile("B", patch)).toThrow("profile");
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("never touches the computer settings or a project when it switches", () => {
    const settingsFile = join(folder, "user", "settings.json");
    const computer = { cores_to_use: 4, memory_budget_fraction: 0.5, cache_cap_bytes: 9 };
    createSettingsStore(settingsFile).save(computer);
    const projectFile = join(folder, "project.json");
    writeFileSync(projectFile, '{"default_seed":1}');
    const settingsBefore = readFileSync(settingsFile, "utf8");

    const a = store().createProfile("A", SETTINGS);
    store().createProfile("B", { validation: { seed: 99 } });
    store().switchProfile(a.id);

    expect(readFileSync(settingsFile, "utf8")).toBe(settingsBefore);
    expect(readFileSync(projectFile, "utf8")).toBe('{"default_seed":1}');
    expect(readdirSync(folder).sort()).toEqual(["project.json", "user"]);
  });
});

describe("a file to import", () => {
  it("is read up to 5 MB and refused above it, by its size on disk", () => {
    const path = join(folder, "import.json");
    writeFileSync(path, "x".repeat(5_000_000));
    expect(readProfileFile(path)).toHaveLength(5_000_000);
    writeFileSync(path, "x".repeat(5_000_001));
    expect(() => readProfileFile(path)).toThrow("too large");
  });
});

describe("profiles file", () => {
  it.each([
    ["broken JSON", "{"],
    ["another shape", "null"],
    ["a newer version", JSON.stringify({ schema_version: 2, active: null, profiles: {} })],
    [
      "a profile without a name",
      JSON.stringify({ schema_version: 1, active: null, profiles: { a: { settings: {} } } }),
    ],
  ])("starts empty on %s and keeps that file aside", (_name, text) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    store().createProfile("old");
    writeFileSync(file, text);
    expect(store().listProfiles()).toEqual([]);
    expect(store().getActiveProfile()).toBeNull();
    expect(readFileSync(file, "utf8")).toBe(text); // reading alone changes nothing
    store().createProfile("new");
    expect(
      store()
        .listProfiles()
        .map((p) => p.name),
    ).toEqual(["new"]);
    expect(readFileSync(`${file}.bak`, "utf8")).toBe(text);
  });

  it("reads one bad value as unset without losing it or the others", () => {
    const made = store().createProfile("A", SETTINGS);
    const text = readFileSync(file, "utf8").replace('"vi"', '"fr"');
    writeFileSync(file, text);
    expect(store().getActiveProfile()?.settings).toEqual({ ...SETTINGS, language: null });
    store().updateProfile(made.id, { theme: "daylight" });
    expect(readFileSync(file, "utf8")).toContain('"fr"');
  });

  it("does not move a file it merely could not read", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unreadable = createProfilesStore(folder); // a folder: EISDIR, not a broken file
    expect(unreadable.listProfiles()).toEqual([]);
    expect(() => unreadable.createProfile("A")).toThrow("EISDIR");
  });
});

describe("export and import", () => {
  it("round-trips through one file on another computer", () => {
    const made = store().createProfile("Ann", SETTINGS);
    const payload = store().exportProfile(made.id);
    expect(payload).toEqual({
      kind: "vibechem-profile",
      schema_version: 1,
      profile: { name: "Ann", settings: SETTINGS },
    });
    const other = createProfilesStore(join(folder, "other", "profiles.json"));
    const imported = other.importProfile(JSON.stringify(payload));
    expect(imported.settings).toEqual(SETTINGS);
    expect(imported.name).toBe("Ann");
    expect(other.getActiveProfile()).toBeNull(); // importing does not switch
  });

  it("keeps both of two profiles with the same name", () => {
    const made = store().createProfile("Ann", SETTINGS);
    const imported = store().importProfile(JSON.stringify(store().exportProfile(made.id)));
    expect(imported.name).toBe("Ann (2)");
    expect(imported.id).not.toBe(made.id);
    expect(store().getActiveProfile()?.id).toBe(made.id);
  });

  const payload = (profile: unknown, extra: object = {}) =>
    JSON.stringify({ kind: "vibechem-profile", schema_version: 1, profile, ...extra });

  it.each([
    ["not JSON", "{"],
    ["not an object", "[]"],
    ["another kind", JSON.stringify({ schema_version: 1, profile: {} })],
    ["a newer version", payload({ name: "A", settings: {} }, { schema_version: 2 })],
    ["an extra key", payload({ name: "A", settings: {} }, { data: [] })],
    ["an extra profile key", payload({ name: "A", settings: {}, id: "../x" })],
    ["no name", payload({ settings: {} })],
    ["no settings", payload({ name: "A" })],
    ["a computer setting", payload({ name: "A", settings: { cores_to_use: 64 } })],
    ["a template path", payload({ name: "A", settings: { recentProjects: ["../../etc"] } })],
    [
      "__proto__ at the top",
      '{"kind":"vibechem-profile","schema_version":1,"__proto__":{"x":1},"profile":{"name":"A","settings":{}}}',
    ],
    [
      "__proto__ deep inside",
      payload({ name: "A", settings: {} }).replace(
        '"settings":{}',
        '"settings":{"dismissedHints":{"__proto__":{"polluted":true}}}',
      ),
    ],
    ["a huge file", payload({ name: "A", settings: {} }) + " ".repeat(5_000_000)],
  ])("refuses %s", (_name, text) => {
    expect(() => store().importProfile(text)).toThrow("profile");
    expect(store().listProfiles()).toEqual([]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});
