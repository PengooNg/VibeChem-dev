// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/settings.ts — the computing settings kept on this machine (R79). The engine holds its
// settings only while it runs (DATA_MODEL.md §2.2), so they are sent again after every start.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { EngineConnection } from "./engine";

const SCHEMA_VERSION = 1;
const DEFAULT_PROFILE = "default";
const REPLAY_TIMEOUT_MS = 10_000;

const wholeFrom =
  (least: number) =>
  (value: unknown): boolean =>
    Number.isSafeInteger(value) && (value as number) >= least;

/** The kept `PUT /settings` fields, with the engine's own limits (DATA_MODEL.md §2.2). */
const VALID = {
  cores_to_use: wholeFrom(1),
  memory_budget_fraction: (value: unknown) =>
    typeof value === "number" && value >= 0.2 && value <= 0.9,
  cache_cap_bytes: wholeFrom(0),
  default_seed: wholeFrom(0),
};

/** Only what the user chose; a missing setting stays at the engine's default. */
export type SavedSettings = Partial<Record<keyof typeof VALID, number>>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The known settings with a valid value: one bad value must not cost the others. */
function validSettings(values: unknown): SavedSettings {
  const known = Object.entries(isObject(values) ? values : {});
  const valid = known.filter(([name, value]) =>
    Object.hasOwn(VALID, name) ? VALID[name as keyof typeof VALID](value) : false,
  );
  if (valid.length < known.length) console.warn("[settings] ignored unknown or invalid values");
  return Object.fromEntries(valid);
}

export interface SettingsStore {
  /** The saved settings; empty when there are none or the file cannot be used. Never throws. */
  read(profile?: string): SavedSettings;
  /** Changes the given settings and keeps the others. Throws when the file cannot be written. */
  save(values: unknown, profile?: string): void;
}

/** `settings.json`: `{"schema_version": 1, "profiles": {"default": {…}}}`. */
export function createSettingsStore(file: string): SettingsStore {
  /** The profiles in the file: none without a file, null when the file is not usable. */
  const load = (): Record<string, unknown> | null => {
    try {
      const stored: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (
        !isObject(stored) ||
        stored["schema_version"] !== SCHEMA_VERSION ||
        !isObject(stored["profiles"])
      ) {
        throw new Error("not a settings file of this version");
      }
      return stored["profiles"];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      console.warn("[settings] file not usable; the defaults apply", error);
      return null;
    }
  };
  return {
    read: (profile = DEFAULT_PROFILE) => validSettings(load()?.[profile]),
    save(values, profile = DEFAULT_PROFILE) {
      mkdirSync(dirname(file), { recursive: true });
      let profiles = load();
      if (profiles === null) {
        renameSync(file, `${file}.bak`); // may be from a newer version: never overwrite it
        profiles = {};
      }
      profiles[profile] = { ...validSettings(profiles[profile]), ...validSettings(values) };
      writeFileSync(
        `${file}.tmp`,
        JSON.stringify({ schema_version: SCHEMA_VERSION, profiles }, null, 2),
      );
      renameSync(`${file}.tmp`, file);
    },
  };
}

/** Sends the saved settings to a new engine; rejects when it does not take them in time. */
export async function replaySettings(
  { port, token }: EngineConnection,
  saved: SavedSettings,
): Promise<void> {
  if (Object.keys(saved).length === 0) return;
  const signal = AbortSignal.timeout(REPLAY_TIMEOUT_MS);
  const call = async (path: string, body?: object): Promise<Record<string, unknown>> => {
    const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1${path}`, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal,
      ...(body === undefined ? {} : { method: "PUT", body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${String(response.status)}`);
    return (await response.json()) as Record<string, unknown>;
  };
  const next: Record<string, unknown> = { ...(await call("/settings")), ...saved };
  if (saved.cores_to_use !== undefined) {
    // The engine refuses the whole PUT when the file asks for more cores than there are now.
    const logical = Number((await call("/system"))["cpu_cores_logical"]);
    next["cores_to_use"] = Math.min(saved.cores_to_use, logical);
  }
  await call("/settings", next);
}
