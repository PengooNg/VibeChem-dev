// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/peekSparkline.ts — pure per-type sparkline values for near-zoom nodes.
import type { Schemas } from "@/api/client";
import { selectionStabilityFrequencies } from "@/plots/diagnosticSpec";

export type PeekSparklineKind =
  "spectra" | "cv_curve" | "variance" | "permutation" | "stability" | "metrics";

export interface PeekSparkline {
  kind: PeekSparklineKind;
  values: number[];
}

/** i18n aria-label keys of each sparkline kind (UI_GUIDE §0 C15). */
export const PEEK_ARIA_KEYS: Record<PeekSparklineKind, string> = {
  spectra: "canvas.peek.spectra",
  cv_curve: "canvas.peek.cv_curve",
  variance: "canvas.peek.variance",
  permutation: "canvas.peek.permutation",
  stability: "canvas.peek.stability",
  metrics: "canvas.peek.metrics",
};

const MAX_POINTS = 32;

function finiteValues(values: readonly (number | null | undefined)[]): number[] {
  const out: number[] = [];
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) out.push(value);
  }
  return out;
}

function finish(kind: PeekSparklineKind, values: number[]): PeekSparkline | null {
  return values.length >= 2 ? { kind, values } : null;
}

/** Evenly decimate a finite series to at most `maxPoints`, keeping both ends. */
function decimate(values: readonly number[], maxPoints = MAX_POINTS): number[] {
  if (values.length <= maxPoints) return [...values];
  const out: number[] = [];
  const step = (values.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const value = values[Math.round(i * step)];
    if (value !== undefined) out.push(value);
  }
  return out;
}

function stabilityProfile(selections: readonly Schemas["SelectionFoldEntry"][]): number[] {
  const frequencies = selectionStabilityFrequencies(selections);
  if (frequencies.length <= MAX_POINTS) return frequencies.map((entry) => entry.frequency);
  const first = frequencies[0];
  const last = frequencies[frequencies.length - 1];
  const min = first?.axis ?? 0;
  const max = last?.axis ?? 0;
  const span = max - min;
  const sums = new Array<number>(MAX_POINTS).fill(0);
  const counts = new Array<number>(MAX_POINTS).fill(0);
  for (const entry of frequencies) {
    const index =
      span > 0 ? Math.min(MAX_POINTS - 1, Math.floor(((entry.axis - min) / span) * MAX_POINTS)) : 0;
    sums[index] = (sums[index] ?? 0) + entry.frequency;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return sums.map((sum, index) => {
    const count = counts[index] ?? 0;
    return count > 0 ? sum / count : 0;
  });
}

/**
 * Extract a small honest sparkline from the node's stored outputs (UI_GUIDE §0 C15):
 * diagnostic `Results` curves first, then model variance ratios, then a decimated mean spectrum.
 * Returns `null` when fewer than two finite points exist.
 */
export function extractPeekSparkline(
  outputs: readonly Schemas["NodeOutput"][],
  previewMean?: readonly number[] | null,
): PeekSparkline | null {
  const results: Schemas["ResultsSummary"][] = [];
  let hasSpectra = false;
  for (const output of outputs) {
    const summary = output.summary;
    if ("metrics" in summary || "kind" in summary)
      results.push(summary as Schemas["ResultsSummary"]);
    if (output.port_type === "Spectra") hasSpectra = true;
  }

  for (const summary of results) {
    if (summary.cv_curve != null) {
      const candidate = finish("cv_curve", finiteValues(summary.cv_curve.rmsecv));
      if (candidate !== null) return candidate;
    }
  }
  for (const summary of results) {
    if (summary.outer != null) {
      const candidate = finish(
        "cv_curve",
        finiteValues(summary.outer.map((entry) => entry.inner_rmsecv)),
      );
      if (candidate !== null) return candidate;
    }
  }
  for (const summary of results) {
    const permutation = summary.permutation;
    if (permutation == null) continue;
    const paired: { correlation: number; score: number }[] = [];
    const count = Math.min(permutation.correlations.length, permutation.scores_cv.length);
    for (let i = 0; i < count; i++) {
      const correlation = permutation.correlations[i];
      const score = permutation.scores_cv[i];
      if (correlation == null || !Number.isFinite(correlation)) continue;
      if (score == null || !Number.isFinite(score)) continue;
      paired.push({ correlation, score });
    }
    paired.sort((left, right) => left.correlation - right.correlation);
    const candidate = finish(
      "permutation",
      paired.map((entry) => entry.score),
    );
    if (candidate !== null) return candidate;
  }
  for (const summary of results) {
    if (summary.selections != null && summary.selections.length > 0) {
      const candidate = finish("stability", stabilityProfile(summary.selections));
      if (candidate !== null) return candidate;
    }
  }
  for (const output of outputs) {
    if (output.port_type !== "Model") continue;
    const summary = output.summary;
    if (!("projection" in summary)) continue;
    const projection = summary.projection;
    if (projection == null) continue;
    const candidate = finish("variance", finiteValues(projection.explained_variance_ratio));
    if (candidate !== null) return candidate;
  }
  if (previewMean != null && hasSpectra) {
    const finite = finiteValues(previewMean);
    if (finite.length >= 2) return finish("spectra", decimate(finite));
  }
  return null;
}
