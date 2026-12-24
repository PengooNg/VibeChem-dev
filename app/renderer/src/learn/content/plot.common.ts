// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/plot.common.ts — the short Learn page every plot block shares (plan_phase7.md §11.1).
import type { LearnContent, LearnUse } from "../types";

/**
 * A plot block draws data and estimates no model, so its page is short: what it shows, two uses and
 * two ways to misread it. `refs` must equal the block's `references`.
 */
const LIMITS_BY_PLOT: Readonly<Record<string, readonly [string, string]>> = {
  bar: ["limit_error", "limit_scale"],
  box: ["limit_outliers", "limit_small"],
  combine: ["limit_shared_units", "limit_small_grid"],
  distribution: ["limit_bins", "limit_curve"],
  heatmap: ["limit_clustering", "limit_missing"],
  line: ["limit_error_curve", "limit_x"],
  linear_projection: ["limit_rank", "limit_vectors"],
  scatter: ["limit_missing", "limit_overplot"],
  spectra: ["limit_dense", "limit_gaps"],
  spectral_map: ["limit_grid", "limit_size"],
  violin: ["limit_bandwidth", "limit_kde"],
};

export function plotLearn(
  name: string,
  refs: readonly string[] = [],
  modality: LearnUse["modality"] = "NIR",
): LearnContent {
  const key = (part: string) => `blocks.plot.${name}.${part}`;
  const modKey = modality === "IR" ? "use_ir" : modality === "Raman" ? "use_raman" : "use_nir";
  const [limA, limB] = LIMITS_BY_PLOT[name] ?? ["limit_reading", "limit_data"];
  return {
    blockId: `plot.${name}`,
    intro: {
      summaryKey: key("summary"),
      overviewKey: key("overview"),
      intuitionKey: key("intuition"),
      popoverUseKey: key("popover_use"),
    },
    math: [],
    params: [],
    uses: [
      { modality: "General", textKey: key("use_general") },
      { modality, textKey: key(modKey) },
    ],
    limits: [key(limA), key(limB)],
    refs,
  };
}
