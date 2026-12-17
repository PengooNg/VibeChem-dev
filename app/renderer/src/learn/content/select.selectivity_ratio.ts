// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/select.selectivity_ratio.ts — Selectivity ratio selection Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const selectSelectivityRatioLearn: LearnContent = {
  blockId: "select.selectivity_ratio",
  intro: {
    summaryKey: "blocks.select.selectivity_ratio.summary",
    overviewKey: "blocks.select.selectivity_ratio.overview",
    intuitionKey: "blocks.select.selectivity_ratio.intuition",
    popoverUseKey: "blocks.select.selectivity_ratio.popover_use",
  },
  math: [
    {
      tex: String.raw`SR_j = \frac{\sum_{i=1}^{n}\hat{X}_{ij}^2}{\sum_{i=1}^{n}E_{ij}^2}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`SR_j`,
          meaningKey: "blocks.select.selectivity_ratio.sym.SR_j",
        },
        {
          symbol: String.raw`\hat{X}_{ij}`,
          meaningKey: "blocks.select.selectivity_ratio.sym.X_hat_ij",
        },
        {
          symbol: String.raw`E_{ij}`,
          meaningKey: "blocks.select.selectivity_ratio.sym.E_ij",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.select.selectivity_ratio.sym.n",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.select.selectivity_ratio.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.select.selectivity_ratio.param_n_components_range",
      effectKey: "blocks.select.selectivity_ratio.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.select.selectivity_ratio.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.select.selectivity_ratio.param_n_components_mode_range",
      effectKey: "blocks.select.selectivity_ratio.param_n_components_mode_effect",
    },
    {
      paramId: "n_segments",
      labelKey: "blocks.select.selectivity_ratio.params.n_segments",
      defaultText: "10",
      rangeKey: "blocks.select.selectivity_ratio.param_n_segments_range",
      effectKey: "blocks.select.selectivity_ratio.param_n_segments_effect",
    },
    {
      paramId: "criterion",
      labelKey: "blocks.select.selectivity_ratio.params.criterion",
      defaultText: "f_test",
      rangeKey: "blocks.select.selectivity_ratio.param_criterion_range",
      effectKey: "blocks.select.selectivity_ratio.param_criterion_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.select.selectivity_ratio.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.select.selectivity_ratio.param_alpha_range",
      effectKey: "blocks.select.selectivity_ratio.param_alpha_effect",
    },
    {
      paramId: "threshold",
      labelKey: "blocks.select.selectivity_ratio.params.threshold",
      defaultText: "1",
      rangeKey: "blocks.select.selectivity_ratio.param_threshold_range",
      effectKey: "blocks.select.selectivity_ratio.param_threshold_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.select.selectivity_ratio.use_nir" },
    { modality: "IR", textKey: "blocks.select.selectivity_ratio.use_ir" },
    { modality: "Raman", textKey: "blocks.select.selectivity_ratio.use_raman" },
  ],
  limits: [
    "blocks.select.selectivity_ratio.limit_single_target",
    "blocks.select.selectivity_ratio.limit_leakage",
    "blocks.select.selectivity_ratio.limit_f_test",
    "blocks.select.selectivity_ratio.limit_score_interpretation",
  ],
  refs: ["rajalahti2009selectivity", "geladi1986pls", "wold2001pls"],
};

export default selectSelectivityRatioLearn;
