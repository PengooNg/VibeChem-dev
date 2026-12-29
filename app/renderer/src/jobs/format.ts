// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/format.ts — pure formatting helpers for the Jobs panel and Run HUD (T4.09/T4.09b).
import type { TFunction } from "i18next";

import { codedText, nodeErrorText } from "@/api/errorText";
import type { HudState, JobStatus, NodeError, SystemUsage } from "@/state/run";

const BYTES_PER_GB = 1024 ** 3;

/** Why a run failed: the failed block's reason, else the run's own, which blames no block (R124). */
export function runFailureText(failure: NodeError, blockFailed: boolean, t: TFunction): string {
  if (blockFailed) return nodeErrorText(failure, t);
  const fallback = t("run_error.run_failed");
  return failure.messageKey === null
    ? fallback
    : codedText(failure.messageKey, failure.params, t, { fallback });
}

/** What the progress pill says, one fact; `nodeTitle` is the block it is about, if there is one. */
export function pillText(hud: HudState, nodeTitle: string | null, t: TFunction): string | null {
  if (hud.kind === "idle") return null;
  if (hud.kind === "running") {
    let base: string;
    if (nodeTitle === null) base = t("tabs.run.running");
    else {
      const total = Math.max(hud.runNodes.length, hud.doneNodes.length);
      base =
        total <= 1
          ? t("hud.running_block", { block: nodeTitle })
          : t("hud.running", {
              block: nodeTitle,
              n: Math.min(hud.doneNodes.length + 1, total),
              total,
            });
    }
    // 0 s is the end of one engine stage, not of the run.
    return hud.etaS !== null && hud.etaS > 0
      ? `${base} · ${t("jobs.eta", { time: formatSeconds(hud.etaS) })}`
      : base;
  }
  if (hud.kind === "done") return doneText(hud.durationS, t);
  if (hud.failedNodeId === null && hud.failure !== null) {
    return runFailureText(hud.failure, false, t);
  }
  return nodeTitle === null ? t("jobs.status.failed") : t("hud.stopped_at", { block: nodeTitle });
}

/** "Done in 5 s"; a run that took no time worth a word is just "Done". */
export function doneText(durationS: number | null, t: TFunction): string {
  return durationS === null || durationS < 1
    ? t("hud.done")
    : t("hud.done_in", { time: formatSeconds(durationS) });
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

/** A duration in words, the two largest units: "< 1 s", "41 s", "2 min 15 s", "1 h 1 min". */
export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  if (seconds > 0 && seconds < 1) return "< 1 s";
  const rounded = Math.round(seconds);
  const [hours, mins, secs] = [
    Math.floor(rounded / 3600),
    Math.floor((rounded % 3600) / 60),
    rounded % 60,
  ];
  const parts = [hours > 0 && `${String(hours)} h`, mins > 0 && `${String(mins)} min`];
  if (hours === 0 && (secs > 0 || mins === 0)) parts.push(`${String(secs)} s`);
  return parts.filter(Boolean).join(" ");
}

/** Elapsed time of a run: "4.2 s", from a minute on "1:02", from an hour on "1:01:05". Never wider
    than the 9ch the pill keeps for it, so it moves nothing (C16). */
export function formatClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "0.0 s";
  }
  const tenths = Math.floor(seconds * 10 + 1e-6);
  if (tenths >= 600) {
    const whole = Math.floor(tenths / 10);
    const two = (n: number) => String(n).padStart(2, "0");
    const [hours, mins, secs] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
    return hours > 0
      ? `${String(hours)}:${two(mins)}:${two(secs)}`
      : `${String(mins)}:${two(secs)}`;
  }
  return `${String(Math.floor(tenths / 10))}.${String(tenths % 10)} s`;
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

/** What the computer uses now, one row per part. */
export function usageRows(usage: SystemUsage, t: TFunction): { label: string; value: string }[] {
  return [
    {
      label: t("meter.cpu"),
      value: t("meter.cpu_value", {
        percent: clampPercent(usage.cpu_percent),
        used: usage.cores_used,
        total: usage.cores_total,
      }),
    },
    {
      label: t("meter.ram"),
      value: t("meter.ram_value", {
        used: formatGb(usage.ram_used_bytes),
        total: formatGb(usage.ram_total_bytes),
      }),
    },
    ...usage.gpus.map((gpu) => ({
      label: gpu.name,
      value: t("meter.gpu_value", {
        percent: clampPercent(gpu.util_percent),
        used: formatGb(gpu.mem_used_bytes),
        total: formatGb(gpu.mem_total_bytes),
      }),
    })),
  ];
}
