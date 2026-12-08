// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/format.ts — pure formatting helpers for the Jobs panel (T4.09).

/** Default "CPU cores to use" (PRD F-83: all but one, minimum 1). */
export function defaultCores(logicalCores: number): number {
  return Math.max(1, Math.floor(logicalCores) - 1);
}

/** Progress percentage clamped to [0, 100]; 0 when total is 0. */
export function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

/** Compact seconds formatter for ETA and elapsed duration (e.g. "< 1 s", "41 s", "2m 15s"). */
export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  if (seconds > 0 && seconds < 1) return "< 1 s";
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${String(rounded)} s`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins < 60) return `${String(mins)}m ${String(secs).padStart(2, "0")}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${String(hours)}h ${String(remMins).padStart(2, "0")}m`;
}
