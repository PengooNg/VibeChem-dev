// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/format.ts — pure formatting helpers for the Jobs panel and Run HUD (T4.09/T4.09b).
import type { TFunction } from "i18next";

import { nodeErrorText } from "@/api/errorText";
import { formatClock } from "@/state/execution";
import type { HudState, JobStatus, NodeError, SystemUsage } from "@/state/run";

const BYTES_PER_GB = 1024 ** 3;

/** Why a run failed: the failed block's reason, else the run's own, which blames no block (R124). */
export function runFailureText(failure: NodeError, blockFailed: boolean, t: TFunction): string {
  if (blockFailed) return nodeErrorText(failure, t);
  const fallback = t("run_error.run_failed", {
    code: failure.code ?? "?",
    defaultValue: "The run failed ({{code}}).",
  });
  return failure.messageKey === null
    ? fallback
    : t(failure.messageKey, { ...failure.params, defaultValue: fallback });
}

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
    // 0 s is the end of one engine stage, not of the run
    return hud.etaS !== null && hud.etaS > 0
      ? `${base} · ${t("jobs.eta", { time: formatSeconds(hud.etaS) })}`
      : base;
  }
  if (hud.kind === "done") {
    const count = Math.max(hud.doneNodes.length, hud.runNodes.length);
    const clock = formatClock(hud.durationS ?? elapsedS);
    // A run served from the cache names no block; its task count is not a block count (F-14).
    if (count === 0) return t("hud.done_clock", { clock, defaultValue: "Done · {{clock}}" });
    return t("hud.done_blocks", {
      count,
      clock,
      defaultValue_one: "Done · {{count}} block · {{clock}}",
      defaultValue_other: "Done · {{count}} blocks · {{clock}}",
    });
  }
  if (hud.failedNodeId === null && hud.failure !== null) {
    return runFailureText(hud.failure, false, t);
  }
  return t("hud.stopped_at", { block: nodeTitle });
}

/** Default "CPU cores to use" matching the engine's `default_cores(physical)` (Stage 2.3 / A10). */
export function defaultCores(physicalCores: number): number {
  const p = Math.max(1, Math.floor(physicalCores));
  return Math.max(1, Math.min(8, Math.floor(p / 3)));
}

/** Progress percentage clamped to [0, 100], rounded down; 0 when total is 0. */
export function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}

/** Progress of a job; a finished one is at 100 % also when it had nothing to compute (F-14). */
export function jobPercent(status: JobStatus, done: number, total: number): number {
  return status === "succeeded" ? 100 : progressPercent(done, total);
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

/** Clamp percentage to [0, 100] and return an integer display value. */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Format bytes as GB (integer when whole, 1 decimal otherwise, e.g. `9.1`, `32`, `3.2`, `12`). */
export function formatGb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0";
  const gb = bytes / BYTES_PER_GB;
  const rounded = Math.round(gb * 10) / 10;
  return Math.abs(rounded - Math.round(rounded)) < 0.05
    ? String(Math.round(rounded))
    : rounded.toFixed(1);
}

/** RAM usage percentage from used/total bytes, clamped to [0, 100]. */
export function ramPercent(usedBytes: number, totalBytes: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 0;
  return clampPercent((usedBytes / totalBytes) * 100);
}

/** What the machine uses now, one line per part (the chip's popover). */
export function usageLines(usage: SystemUsage | null, t: TFunction): string[] {
  if (usage === null) return [t("meter.waiting")];
  const cpuPct = clampPercent(usage.cpu_percent);
  const parts: string[] = [
    t("meter.tip_cpu", {
      percent: cpuPct,
      used: usage.cores_used,
      total: usage.cores_total,
    }),
    t("meter.tip_ram", {
      used: formatGb(usage.ram_used_bytes),
      total: formatGb(usage.ram_total_bytes),
    }),
  ];
  if (usage.gpus.length === 0) {
    parts.push(t("meter.no_gpu"));
  } else {
    for (const gpu of usage.gpus) {
      parts.push(
        t("meter.tip_gpu", {
          name: gpu.name,
          percent: clampPercent(gpu.util_percent),
          used: formatGb(gpu.mem_used_bytes),
          total: formatGb(gpu.mem_total_bytes),
        }),
      );
    }
  }
  return parts;
}

/** Build the hover label for the resource meter (TASKS.md T4.09c). */
export function formatUsageTooltip(usage: SystemUsage | null, t: TFunction): string {
  return usageLines(usage, t).join(" · ");
}
