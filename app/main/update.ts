// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/update.ts — the daily update check (F-82, ARCHITECTURE.md §3.9): the app's only network
// call. It says that a newer release exists; it never downloads anything.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// The list endpoint includes pre-releases; `/releases/latest` hides them (R112 a).
export const LATEST_RELEASE_API =
  "https://api.github.com/repos/PengooNg/VibeChem/releases?per_page=20";
/** The only page the notice opens: fixed here, so nothing from the network is ever opened. */
export const RELEASE_PAGE = "https://github.com/PengooNg/VibeChem/releases";

const DAY_MS = 24 * 3_600_000;
const TIMEOUT_MS = 10_000;
const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(-[0-9A-Za-z.-]{1,40})?$/;

/** True when `latest` is a later version than `current`; false for anything that is not a version. */
export function isNewer(latest: string, current: string): boolean {
  const a = VERSION.exec(latest);
  const b = VERSION.exec(current);
  if (a === null || b === null) return false;
  for (const part of [1, 2, 3]) {
    const difference = Number(a[part]) - Number(b[part]);
    if (difference !== 0) return difference > 0;
  }
  return a[4] === undefined && b[4] !== undefined; // the release after its pre-release
}

export interface UpdateStatus {
  enabled: boolean;
  /** Version of a newer release, or null. */
  newVersion: string | null;
}

/** `update-check.json` (DATA_MODEL.md §1 "Update check"). */
interface Stored {
  enabled: boolean;
  last_check: string | null;
  latest_version: string | null;
}

export interface UpdateCheck {
  /** Asks GitHub first when the setting is on and the last try is a day old. Never rejects. */
  status(): Promise<UpdateStatus>;
  /** Rejects when the choice cannot be saved. */
  setEnabled(enabled: boolean): Promise<UpdateStatus>;
}

export function createUpdateCheck(options: {
  file: string;
  currentVersion: string;
  fetch: typeof fetch;
  /** False in development and test runs: no request is ever made. */
  allowed: boolean;
  now?: () => number;
}): UpdateCheck {
  const { file, currentVersion, allowed, now = Date.now } = options;
  const fresh: Stored = { enabled: true, last_check: null, latest_version: null };

  const read = (): Stored => {
    try {
      const stored = JSON.parse(readFileSync(file, "utf8")) as Partial<Stored> | null;
      if (typeof stored?.enabled !== "boolean") throw new Error("no `enabled` flag");
      const { enabled, last_check, latest_version } = stored;
      return {
        enabled,
        last_check: typeof last_check === "string" ? last_check : null,
        latest_version: typeof latest_version === "string" ? latest_version : null,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return fresh;
      // The user may have switched the check off: an unreadable choice means no request.
      console.warn("[update] settings file not readable; the check is off", error);
      return { ...fresh, enabled: false };
    }
  };
  const write = (stored: Stored): void => {
    mkdirSync(dirname(file), { recursive: true }); // a first start may be ahead of Electron
    writeFileSync(`${file}.tmp`, JSON.stringify(stored));
    renameSync(`${file}.tmp`, file);
  };

  /** The highest release version, or null when it cannot be learned (offline, timeout, …). */
  const ask = async (): Promise<string | null> => {
    try {
      const response = await options.fetch(LATEST_RELEASE_API, {
        headers: { Accept: "application/vnd.github+json" },
        credentials: "omit",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
      const body: unknown = await response.json();
      if (!Array.isArray(body)) throw new Error("no version in answer");
      let best: string | null = null;
      for (const entry of body as ({ draft?: unknown; tag_name?: unknown } | null)[]) {
        if (entry === null || typeof entry !== "object" || entry.draft === true) continue;
        const tag = entry.tag_name;
        if (typeof tag !== "string" || !VERSION.test(tag)) continue;
        if (best === null || isNewer(tag, best)) best = tag;
      }
      if (best === null) throw new Error("no version in answer");
      return best.replace(/^v/, "");
    } catch (error) {
      console.warn("[update] check failed", error);
      return null;
    }
  };

  const run = async (): Promise<UpdateStatus> => {
    let stored = read();
    const last = Date.parse(stored.last_check ?? "");
    // `abs`: a clock that was set back must not stop the checks for years.
    const due = Number.isNaN(last) || Math.abs(now() - last) >= DAY_MS;
    if (stored.enabled && allowed && due) {
      try {
        // Saved before the request, so a failed or interrupted try also waits a day.
        write({ ...stored, last_check: new Date(now()).toISOString() });
        const latest = await ask();
        stored = read(); // the setting may have changed while we waited
        if (latest !== null) {
          stored = { ...stored, latest_version: latest };
          if (stored.enabled) write(stored);
        }
      } catch (error) {
        console.warn("[update] settings file not writable", error);
      }
    }
    const latest = stored.latest_version;
    const newer = stored.enabled && latest !== null && isNewer(latest, currentVersion);
    return { enabled: stored.enabled, newVersion: newer ? latest : null };
  };

  let pending: Promise<UpdateStatus> | null = null;
  const status = (): Promise<UpdateStatus> =>
    (pending ??= run().finally(() => {
      pending = null;
    }));
  return {
    status,
    async setEnabled(enabled) {
      write({ ...read(), enabled });
      if (!enabled) return { enabled, newVersion: null };
      await pending; // a check started before the switch must not answer for it
      return status();
    },
  };
}
