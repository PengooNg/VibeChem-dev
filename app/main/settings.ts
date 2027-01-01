// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/settings.ts — the settings kept on this machine (R79). The engine holds its settings
// only while it runs (DATA_MODEL.md §2.2), so those it has are sent again after every start.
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

const isBoolean = (value: unknown): boolean => typeof value === "boolean";

const oneOf =
  (...allowed: string[]) =>
  (value: unknown): boolean =>
    allowed.includes(value as string);

/** The kept `PUT /settings` fields, with the engine's own limits (DATA_MODEL.md §2.2). */
const ENGINE = {
  cores_to_use: wholeFrom(1),
  memory_budget_fraction: (value: unknown) =>
    typeof value === "number" && value >= 0.2 && value <= 0.9,
  cache_cap_bytes: wholeFrom(0),
  default_seed: wholeFrom(0),
  auto_run_limit: oneOf("low", "medium", "high", "unlimited"),
};

/** The app's own choices; never sent to the engine, which refuses unknown fields. */
const VALID = {
  ...ENGINE,
  decimal_sign: oneOf("point", "comma"),
  sig_figs: (value: unknown) => wholeFrom(2)(value) && (value as number) <= 10,
  density: oneOf("comfortable", "compact"),
  font_size: oneOf("small", "medium", "large"),
  motion: oneOf("system", "reduced"),
  /** No GPU acceleration; the main process reads it before the app is ready. */
  lowMemoryMode: isBoolean,
};

type TextSetting = "auto_run_limit" | "decimal_sign" | "density" | "font_size" | "motion";

/** Only what the user chose; a missing setting stays at its default. */
export type SavedSettings = Partial<
  Record<Exclude<keyof typeof VALID, TextSetting | "lowMemoryMode">, number> &
    Record<TextSetting, string> &
    Record<"lowMemoryMode", boolean>
>;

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
  /**
   * The profiles in the file: none without a file, null when the file is not usable. Throws when it
   * cannot be read: it may be a good file that is only locked for the moment.
   */
  const load = (): Record<string, unknown> | null => {
    let json: string;
    try {
      json = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
    try {
      const stored: unknown = JSON.parse(json);
      if (
        !isObject(stored) ||
        stored["schema_version"] !== SCHEMA_VERSION ||
        !isObject(stored["profiles"])
      ) {
        throw new Error("not a settings file of this version");
      }
      return stored["profiles"];
    } catch (error) {
      console.warn("[settings] file not usable; the defaults apply", error);
      return null;
    }
  };
  return {
    read(profile = DEFAULT_PROFILE) {
      try {
        return validSettings(load()?.[profile]);
      } catch (error) {
        console.warn("[settings] file not read; the defaults apply", error);
        return {};
      }
    },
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
  const kept = Object.fromEntries(
    Object.entries(saved).filter(([name]) => Object.hasOwn(ENGINE, name)),
  );
  if (Object.keys(kept).length === 0) return;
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
  const next: Record<string, unknown> = { ...(await call("/settings")), ...kept };
  if (saved.cores_to_use !== undefined) {
    // The engine refuses the whole PUT when the file asks for more cores than there are now.
    const logical = Number((await call("/system"))["cpu_cores_logical"]);
    next["cores_to_use"] = Math.min(saved.cores_to_use, logical);
  }
  await call("/settings", next);
}
