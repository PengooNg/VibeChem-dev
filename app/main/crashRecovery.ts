// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/crashRecovery.ts — what to restore after a crash (plan_phase7.md §12.6).
//
// `userData/session-state.json` says whether the last run of the app ended cleanly and where the user
// was. The canvas itself is in the project: the autosave writes it (DATA_MODEL.md §2.6).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { BrowserWindow } from "electron";

/** Where the user was: what a restore opens again. */
const PLACE_FIELDS = ["lastProjectPath", "lastPipelineId", "autosaveSnapshotPath"] as const;
export type Place = Record<(typeof PLACE_FIELDS)[number], string | null>;

export interface SessionState extends Place {
  cleanExit: boolean;
  /** When the crash was seen; after a crash of the whole app, at the next launch. */
  crashedAt: string | null;
}

export interface RecoveryInfo extends Place {
  crashedAt: string | null;
  /** True: restore without asking (the window crashed and was reloaded). */
  automatic: boolean;
}

export interface SessionStore {
  /** What there is to restore, or null. */
  recovery(): RecoveryInfo | null;
  /** The user restored or dismissed it. */
  dismiss(): void;
  /** Takes the known fields that are text or null; the value comes from the page. */
  update(place: unknown): void;
  markCrashed(automatic: boolean): void;
  markCleanExit(): void;
}

const emptyPlace = (): Place => ({
  lastProjectPath: null,
  lastPipelineId: null,
  autosaveSnapshotPath: null,
});

function placeOf(value: unknown, base: Place): Place {
  const given = (typeof value === "object" && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const place = { ...base };
  for (const field of PLACE_FIELDS) {
    const next = given[field];
    if (typeof next === "string" || next === null) place[field] = next;
  }
  return place;
}

const hasPlace = (place: Place): boolean => PLACE_FIELDS.some((field) => place[field] !== null);

/** The marker of the last run; null on a first launch or when the file cannot be used. */
function readState(file: string): SessionState | null {
  try {
    const stored: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
      throw new Error("not a session state file");
    }
    const { cleanExit, crashedAt } = stored as Record<string, unknown>;
    return {
      cleanExit: cleanExit !== false,
      crashedAt: typeof crashedAt === "string" ? crashedAt : null,
      ...placeOf(stored, emptyPlace()),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[recovery] session state not usable", error);
    }
    return null;
  }
}

/**
 * Starts the session: reads how the last one ended and marks this one as running. Create it only in
 * the one instance that keeps running, so a second start cannot touch the first one's marker.
 */
export function createSessionStore(file: string, now: () => Date = () => new Date()): SessionStore {
  const last = readState(file);
  const unclean = last !== null && !last.cleanExit;
  const state: SessionState = {
    ...emptyPlace(),
    crashedAt: null,
    ...(unclean ? last : {}),
    cleanExit: false,
  };
  let pending: RecoveryInfo | null = null;
  if (unclean && hasPlace(state)) {
    state.crashedAt ??= now().toISOString();
    pending = { ...placeOf(state, emptyPlace()), crashedAt: state.crashedAt, automatic: false };
  }

  const write = (): void => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      // The app must keep working; only the offer to restore is lost.
      console.error("[recovery] session state not written", error);
    }
  };
  write();

  return {
    recovery: () => (pending === null ? null : { ...pending }),
    dismiss() {
      pending = null;
      state.crashedAt = null;
      write();
    },
    update(place) {
      const next = placeOf(place, state);
      // The empty start screen or a reloaded page must not lose work that is still on offer.
      if (pending !== null && !hasPlace(next)) return;
      Object.assign(state, next);
      write();
    },
    markCrashed(automatic) {
      state.crashedAt = now().toISOString();
      if (hasPlace(state)) {
        pending = { ...placeOf(state, emptyPlace()), crashedAt: state.crashedAt, automatic };
      }
      write();
    },
    markCleanExit() {
      state.cleanExit = true;
      write();
    },
  };
}

/** Window crashes closer together than this count as one crash loop. */
export const CRASH_WINDOW_MS = 60_000;
/** The crash of a loop at which the window is no longer reloaded. */
const CRASH_GIVE_UP = 3;

/**
 * Reload `window` when its renderer is gone. The first crash restores by itself; a second one soon
 * after asks first (the restored work may be the cause); a third is left alone (`onGiveUp`).
 */
export function attachWindowCrashRecovery(
  window: BrowserWindow,
  {
    session,
    onGiveUp,
    now = Date.now,
  }: { session: SessionStore; onGiveUp?: () => void; now?: () => number },
): void {
  let crashes: number[] = [];
  window.webContents.on("render-process-gone", (_event, { reason }) => {
    if (reason === "clean-exit" || window.isDestroyed()) return;
    console.error(`[recovery] the window is gone (${reason})`);
    const at = now();
    crashes = [...crashes.filter((time) => at - time < CRASH_WINDOW_MS), at];
    session.markCrashed(crashes.length === 1);
    if (crashes.length >= CRASH_GIVE_UP) {
      onGiveUp?.();
      return;
    }
    // Not inside the event: the old renderer is still being torn down there.
    setImmediate(() => {
      if (!window.isDestroyed()) window.webContents.reload();
    });
  });
}
