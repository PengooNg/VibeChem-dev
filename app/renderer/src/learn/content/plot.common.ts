// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/plot.common.ts — the short Learn page every plot block shares (plan_phase7.md §11.1).
import type { LearnContent, LearnUse } from "../types";

/**
 * A plot block draws data and estimates no model, so its page is short: what it shows, two uses and
 * two ways to misread it. `refs` must equal the block's `references`.
 */
export function plotLearn(
  name: string,
  refs: readonly string[] = [],
  modality: LearnUse["modality"] = "NIR",
): LearnContent {
  const key = (part: string) => `blocks.plot.${name}.${part}`;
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
      { modality, textKey: key("use_spectra") },
    ],
    limits: [key("limit_reading"), key("limit_data")],
    refs,
  };
}
