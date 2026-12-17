// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/select.jackknife.ts — Jackknife selection Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const selectJackknifeLearn: LearnContent = {
  blockId: "select.jackknife",
  intro: {
    summaryKey: "blocks.select.jackknife.summary",
    overviewKey: "blocks.select.jackknife.overview",
    intuitionKey: "blocks.select.jackknife.intuition",
    popoverUseKey: "blocks.select.jackknife.popover_use",
  },
  math: [
    {
      tex: String.raw`s_j = \sqrt{\frac{M-1}{M}\sum_{m=1}^{M}(b_{m,j}-b_j)^2}, \qquad t_j = \frac{|b_j|}{s_j}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`s_j`,
          meaningKey: "blocks.select.jackknife.sym.s_j",
        },
        {
          symbol: String.raw`M`,
          meaningKey: "blocks.select.jackknife.sym.M",
        },
        {
          symbol: String.raw`b_{m,j}`,
          meaningKey: "blocks.select.jackknife.sym.b_mj",
        },
        {
          symbol: String.raw`b_j`,
          meaningKey: "blocks.select.jackknife.sym.b_j",
        },
        {
          symbol: String.raw`t_j`,
          meaningKey: "blocks.select.jackknife.sym.t_j",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.select.jackknife.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.select.jackknife.param_n_components_range",
      effectKey: "blocks.select.jackknife.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.select.jackknife.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.select.jackknife.param_n_components_mode_range",
      effectKey: "blocks.select.jackknife.param_n_components_mode_effect",
    },
    {
      paramId: "n_segments",
      labelKey: "blocks.select.jackknife.params.n_segments",
      defaultText: "10",
      rangeKey: "blocks.select.jackknife.param_n_segments_range",
      effectKey: "blocks.select.jackknife.param_n_segments_effect",
    },
    {
      paramId: "t_threshold",
      labelKey: "blocks.select.jackknife.params.t_threshold",
      defaultText: "2",
      rangeKey: "blocks.select.jackknife.param_t_threshold_range",
      effectKey: "blocks.select.jackknife.param_t_threshold_effect",
    },
    {
      paramId: "iterative",
      labelKey: "blocks.select.jackknife.params.iterative",
      defaultText: "false",
      effectKey: "blocks.select.jackknife.param_iterative_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.select.jackknife.use_nir" },
    { modality: "IR", textKey: "blocks.select.jackknife.use_ir" },
    { modality: "Raman", textKey: "blocks.select.jackknife.use_raman" },
  ],
  limits: [
    "blocks.select.jackknife.limit_leakage",
    "blocks.select.jackknife.limit_single_target",
    "blocks.select.jackknife.limit_threshold",
    "blocks.select.jackknife.limit_iterative",
  ],
  refs: ["martens2000jackknife", "wold2001pls", "geladi1986pls"],
};

export default selectJackknifeLearn;
