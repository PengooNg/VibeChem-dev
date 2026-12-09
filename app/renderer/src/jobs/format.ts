// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/format.ts — pure formatting helpers for the Jobs panel and Run HUD (T4.09/T4.09b).
import type { TFunction } from "i18next";

import { formatClock } from "@/state/execution";
import type { HudState } from "@/state/run";

/** Pure Run HUD pill text from one HUD state (unit-tested against a recorded event stream). */
export function pillText(
  hud: HudState,
  nodeTitle: string,
  elapsedS: number,
  t: TFunction,
): string | null {
  if (hud.kind === "idle") return null;
  if (hud.kind === "running") {
    const base = t("hud.running", {
      block: nodeTitle,
      done: hud.doneNodes.length,
      total: Math.max(hud.runNodes.length, hud.doneNodes.length),
      clock: formatClock(elapsedS),
    });
    return hud.etaS !== null
      ? `${base} · ${t("jobs.eta", { time: formatSeconds(hud.etaS) })}`
      : base;
  }
  if (hud.kind === "done") {
    const count = Math.max(hud.doneNodes.length, hud.runNodes.length);
    return t("hud.done", {
      count,
      clock: formatClock(hud.durationS ?? elapsedS),
    });
  }
  return t("hud.stopped_at", { block: nodeTitle });
}

/** Default "CPU cores to use" matching the engine's `default_cores(physical)` (Quan 2026-12-02). */
export function defaultCores(physicalCores: number): number {
  const p = Math.max(1, Math.floor(physicalCores));
  return p > 10 ? p - 10 : Math.max(1, Math.min(3, p));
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
