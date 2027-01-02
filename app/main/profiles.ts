// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/profiles.ts — named sets of a user's defaults, kept in `userData/profiles.json`
// (plan_phase7.md §3.3). No password and no lock. Data, results, models, project settings and the
// computer's own settings (cores, memory, cache: settings.ts) are never part of a profile: every
// key that is not listed here is refused.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, posix, win32 } from "node:path";

const SCHEMA_VERSION = 1;
const EXPORT_KIND = "vibechem-profile";
const MAX_NAME = 80;
/** Far above any real profile; keeps a wrong file from being parsed. */
const MAX_IMPORT_CHARS = 5_000_000;

export interface ProfileSettings {
  /** Import setups: column roles by signature (renderer `data/importPresets.ts`), reading rules. */
  importSetups: {
    columnPresets: Record<
      string,
      {
        roles: Record<string, string>;
        types?: Record<string, string>;
        axisUnit?: string;
        ranges: { name: string | null; from: string; to: string }[];
      }
    >;
    missingValueWords: string[];
    decimal: "." | "," | null;
  };
  /** Default validation; an absent field means the app's default. */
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
  /** How often each hint was ignored. */
  dismissedHints: Record<string, number>;
}

export interface Profile {
  id: string;
  name: string;
  settings: ProfileSettings;
}

/** One profile as a portable file. */
export interface ProfilePayload {
  kind: typeof EXPORT_KIND;
  schema_version: typeof SCHEMA_VERSION;
  profile: { name: string; settings: ProfileSettings };
}

type Check = (value: unknown) => boolean;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text: Check = (value) => typeof value === "string";
const whole =
  (least: number): Check =>
  (value) =>
    Number.isSafeInteger(value) && (value as number) >= least;
const oneOf =
  (...choices: unknown[]): Check =>
  (value) =>
    choices.includes(value);
const either =
  (...checks: Check[]): Check =>
  (value) =>
    checks.some((check) => check(value));
const listOf =
  (item: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(item);
const mapOf =
  (item: Check): Check =>
  (value) =>
    isObject(value) && !Object.hasOwn(value, "__proto__") && Object.values(value).every(item);
/** An object with no other keys than these; `required` asks for all of them. */
const shape =
  (fields: Record<string, Check>, required = true): Check =>
  (value) =>
    isObject(value) &&
    Object.keys(value).every((key) => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, check]) =>
      Object.hasOwn(value, key) ? check(value[key]) : !required,
    );
/** A full path on any system (the file may come from another computer), with no `..` in it. */
const folderPath: Check = (value) =>
  typeof value === "string" &&
  (posix.isAbsolute(value) || win32.isAbsolute(value)) &&
  !value.split(/[\\/]/).includes("..");

const COLUMN_SETUP = {
  roles: mapOf(text),
  ranges: listOf(shape({ name: either(text, oneOf(null)), from: text, to: text })),
};

const AXIS_UNIT = oneOf(
  "index",
  "nm",
  "cm-1",
  "um",
  "ppm",
  "raman_cm-1",
  "min",
  "s",
  "mz",
  "2theta",
  "degC",
  "eV",
);

const FIELDS: Record<keyof ProfileSettings, Check> = {
  importSetups: shape({
    // `types` and `axisUnit` are there only when the user changed one.
    columnPresets: mapOf(
      either(
        shape(COLUMN_SETUP),
        shape({ ...COLUMN_SETUP, types: mapOf(text) }),
        shape({ ...COLUMN_SETUP, axisUnit: AXIS_UNIT }),
        shape({ ...COLUMN_SETUP, types: mapOf(text), axisUnit: AXIS_UNIT }),
      ),
    ),
    missingValueWords: listOf(text),
    decimal: oneOf(".", ",", null),
  }),
  validation: shape({ scheme: text, folds: whole(2), seed: whole(0) }, false),
  figureStyle: shape(
    { journalSize: text, font: text, palette: text, dpi: whole(1), fileType: text },
    false,
  ),
  reports: shape({
    choices: mapOf((v) => ["string", "number", "boolean"].includes(typeof v)),
    templates: listOf(shape({ name: text, content: text })),
  }),
  favoriteBlocks: listOf(text),
  recentProjects: listOf(folderPath),
  defaultFolder: either(folderPath, oneOf(null)),
  language: oneOf("en", "ja", "vi", "zh", null),
  theme: oneOf("daylight", "moonlight", null),
  seenHints: listOf(text),
  dismissedHints: mapOf(whole(0)),
};

function emptySettings(): ProfileSettings {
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

/** Settings from outside (the page, an imported file): all of it valid, or none of it is taken. */
function checkedSettings(values: unknown): Partial<ProfileSettings> {
  if (!isObject(values)) throw new Error("profile settings: not an object");
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(FIELDS, key) || !FIELDS[key as keyof ProfileSettings](value)) {
      throw new Error(`profile settings: "${key}" is not allowed or not valid`);
    }
  }
  return values as Partial<ProfileSettings>;
}

function checkedName(name: unknown): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed === "" || trimmed.length > MAX_NAME || /\p{Cc}/u.test(trimmed)) {
    throw new Error(`profile name: 1 to ${String(MAX_NAME)} characters on one line`);
  }
  return trimmed;
}

/** A profile as it is in the file; `settings` may hold values this version does not know. */
interface Stored {
  name: string;
  settings: Record<string, unknown>;
}

interface Contents {
  active: string | null;
  profiles: Map<string, Stored>;
}

function parseContents(json: string): Contents {
  const file: unknown = JSON.parse(json);
  if (!isObject(file) || file["schema_version"] !== SCHEMA_VERSION || !isObject(file["profiles"])) {
    throw new Error("not a profiles file of this version");
  }
  const profiles = new Map<string, Stored>();
  for (const [id, entry] of Object.entries(file["profiles"])) {
    if (!isObject(entry) || typeof entry["name"] !== "string" || !isObject(entry["settings"])) {
      throw new Error("a profile in the file is not usable");
    }
    profiles.set(id, { name: entry["name"], settings: entry["settings"] });
  }
  const active = file["active"];
  return { active: typeof active === "string" && profiles.has(active) ? active : null, profiles };
}

/** The profile as the app uses it: a value that is missing or not valid reads as unset. */
function toProfile(id: string, { name, settings }: Stored): Profile {
  const valid = Object.entries(settings).filter(
    ([key, value]) => Object.hasOwn(FIELDS, key) && FIELDS[key as keyof ProfileSettings](value),
  );
  return { id, name, settings: { ...emptySettings(), ...Object.fromEntries(valid) } };
}

function entryOf({ profiles }: Contents, id: string): Stored {
  const entry = profiles.get(id);
  if (entry === undefined) throw new Error("no such profile");
  return entry;
}

/** Adds a profile under a name no other profile has ("Ann (2)") and returns it. */
function add(contents: Contents, name: string, settings: Partial<ProfileSettings>): Profile {
  const taken = new Set([...contents.profiles.values()].map((p) => p.name.toLowerCase()));
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n += 1) {
    const suffix = ` (${String(n)})`;
    free = `${name.slice(0, MAX_NAME - suffix.length)}${suffix}`;
  }
  const id = randomUUID();
  const entry = { name: free, settings: { ...emptySettings(), ...settings } };
  contents.profiles.set(id, entry);
  return toProfile(id, entry);
}

export interface ProfilesStore {
  /** Empty when there are none or the file cannot be used. Never throws. */
  listProfiles(): Profile[];
  /** `null` until a profile is created or switched to. Never throws. */
  getActiveProfile(): Profile | null;
  /** Creates a profile and makes it the active one. */
  createProfile(name: string, seed?: unknown): Profile;
  /** `null` is "no profile". Changes only which profile is active: no project, no computer setting. */
  switchProfile(id: string | null): Profile | null;
  /** Replaces the given settings and keeps the others. */
  updateProfile(id: string, patch: unknown): Profile;
  deleteProfile(id: string): void;
  exportProfile(id: string): ProfilePayload;
  /** Adds the profile of an exported file (`json` is its text) without switching to it. */
  importProfile(json: string): Profile;
}

/** The text of a file to import; a too large one is refused before it is read. */
export function readProfileFile(path: string): string {
  if (statSync(path).size > MAX_IMPORT_CHARS) throw new Error("profile file: too large");
  return readFileSync(path, "utf8");
}

/**
 * `profiles.json`: `{"schema_version": 1, "active": id | null, "profiles": {id: {name, settings}}}`.
 * Every change throws when it is not allowed or the file cannot be written.
 */
export function createProfilesStore(file: string): ProfilesStore {
  /** `null` when there is a file that is broken or of another version. Throws when it cannot be read. */
  const load = (): Contents | null => {
    let json: string;
    try {
      json = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { active: null, profiles: new Map() };
      }
      throw error;
    }
    try {
      return parseContents(json);
    } catch (error) {
      console.warn("[profiles] file not usable", error);
      return null;
    }
  };
  const read = (): Contents => {
    try {
      return load() ?? { active: null, profiles: new Map() };
    } catch (error) {
      console.warn("[profiles] file not read", error);
      return { active: null, profiles: new Map() };
    }
  };
  /** Reads, changes and writes (temporary file, then rename). Nothing is written if `edit` throws. */
  const change = <T>(edit: (contents: Contents) => T): T => {
    const loaded = load();
    const contents = loaded ?? { active: null, profiles: new Map<string, Stored>() };
    const result = edit(contents);
    mkdirSync(dirname(file), { recursive: true });
    if (loaded === null) renameSync(file, `${file}.bak`); // may be from a newer version
    writeFileSync(
      `${file}.tmp`,
      JSON.stringify(
        {
          schema_version: SCHEMA_VERSION,
          active: contents.active,
          profiles: Object.fromEntries(contents.profiles),
        },
        null,
        2,
      ),
    );
    renameSync(`${file}.tmp`, file);
    return result;
  };

  return {
    listProfiles: () => [...read().profiles].map(([id, entry]) => toProfile(id, entry)),
    getActiveProfile() {
      const contents = read();
      return contents.active === null
        ? null
        : toProfile(contents.active, entryOf(contents, contents.active));
    },
    createProfile(name, seed = {}) {
      const checked = checkedName(name);
      const settings = checkedSettings(seed);
      return change((contents) => {
        const profile = add(contents, checked, settings);
        contents.active = profile.id;
        return profile;
      });
    },
    switchProfile: (id) =>
      change((contents) => {
        const profile = id === null ? null : toProfile(id, entryOf(contents, id));
        contents.active = id;
        return profile;
      }),
    updateProfile(id, patch) {
      const settings = checkedSettings(patch);
      return change((contents) => {
        const entry = entryOf(contents, id);
        entry.settings = { ...entry.settings, ...settings };
        return toProfile(id, entry);
      });
    },
    deleteProfile: (id) => {
      change((contents) => {
        entryOf(contents, id);
        contents.profiles.delete(id);
        if (contents.active === id) contents.active = null;
      });
    },
    exportProfile(id) {
      const { name, settings } = toProfile(id, entryOf(read(), id));
      return { kind: EXPORT_KIND, schema_version: SCHEMA_VERSION, profile: { name, settings } };
    },
    importProfile(json) {
      if (json.length > MAX_IMPORT_CHARS) throw new Error("profile file: too large");
      let payload: unknown;
      try {
        payload = JSON.parse(json, (key, value: unknown) => {
          if (key === "__proto__") throw new Error("forbidden key");
          return value;
        });
      } catch (error) {
        throw new Error("profile file: not readable", { cause: error });
      }
      const profile = isObject(payload) ? payload["profile"] : undefined;
      const known = shape({
        kind: oneOf(EXPORT_KIND),
        schema_version: oneOf(SCHEMA_VERSION),
        profile: shape({ name: text, settings: isObject }),
      });
      if (!known(payload) || !isObject(profile)) {
        throw new Error("profile file: not a VibeChem profile of this version");
      }
      const name = checkedName(profile["name"]);
      const settings = checkedSettings(profile["settings"]);
      return change((contents) => add(contents, name, settings));
    },
  };
}
