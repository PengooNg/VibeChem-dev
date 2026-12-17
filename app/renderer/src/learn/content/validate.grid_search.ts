// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.grid_search.ts — Preprocessing grid search Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateGridSearchLearn: LearnContent = {
  blockId: "validate.grid_search",
  intro: {
    summaryKey: "blocks.validate.grid_search.summary",
    overviewKey: "blocks.validate.grid_search.overview",
    intuitionKey: "blocks.validate.grid_search.intuition",
    popoverUseKey: "blocks.validate.grid_search.popover_use",
  },
  math: [
    {
      tex: String.raw`N = \prod_{s=1}^{S} m_s, \qquad c^{*} = \arg\min_{c \in \mathcal{C}} \mathrm{RMSECV}_{c}(\hat{a}_{c})`,
      display: true,
      symbols: [
        {
          symbol: String.raw`N`,
          meaningKey: "blocks.validate.grid_search.sym.N",
        },
        {
          symbol: String.raw`S`,
          meaningKey: "blocks.validate.grid_search.sym.S",
        },
        {
          symbol: String.raw`m_s`,
          meaningKey: "blocks.validate.grid_search.sym.m_s",
        },
        {
          symbol: String.raw`c, c^{*}`,
          meaningKey: "blocks.validate.grid_search.sym.c",
        },
        {
          symbol: String.raw`\hat{a}_{c}`,
          meaningKey: "blocks.validate.grid_search.sym.a_hat",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "aggregation",
      labelKey: "blocks.validate.grid_search.params.aggregation",
      defaultText: "pooled",
      rangeKey: "blocks.validate.grid_search.param_aggregation_range",
      effectKey: "blocks.validate.grid_search.param_aggregation_effect",
    },
    {
      paramId: "lv_rule",
      labelKey: "blocks.validate.grid_search.params.lv_rule",
      defaultText: "global_min",
      rangeKey: "blocks.validate.grid_search.param_lv_rule_range",
      effectKey: "blocks.validate.grid_search.param_lv_rule_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.validate.grid_search.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.grid_search.param_alpha_range",
      effectKey: "blocks.validate.grid_search.param_alpha_effect",
    },
    {
      paramId: "wold_threshold",
      labelKey: "blocks.validate.grid_search.params.wold_threshold",
      defaultText: "0.95",
      rangeKey: "blocks.validate.grid_search.param_wold_threshold_range",
      effectKey: "blocks.validate.grid_search.param_wold_threshold_effect",
    },
    {
      paramId: "f_alpha",
      labelKey: "blocks.validate.grid_search.params.f_alpha",
      defaultText: "0.25",
      rangeKey: "blocks.validate.grid_search.param_f_alpha_range",
      effectKey: "blocks.validate.grid_search.param_f_alpha_effect",
    },
    {
      paramId: "randomisation_alpha",
      labelKey: "blocks.validate.grid_search.params.randomisation_alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.grid_search.param_randomisation_alpha_range",
      effectKey: "blocks.validate.grid_search.param_randomisation_alpha_effect",
    },
    {
      paramId: "n_randomisations",
      labelKey: "blocks.validate.grid_search.params.n_randomisations",
      defaultText: "1000",
      rangeKey: "blocks.validate.grid_search.param_n_randomisations_range",
      effectKey: "blocks.validate.grid_search.param_n_randomisations_effect",
    },
    {
      paramId: "micro_metrics",
      labelKey: "blocks.validate.grid_search.params.micro_metrics",
      defaultText: "false",
      effectKey: "blocks.validate.grid_search.param_micro_metrics_effect",
    },
    {
      paramId: "severe_imbalance_ratio",
      labelKey: "blocks.validate.grid_search.params.severe_imbalance_ratio",
      defaultText: "20",
      rangeKey: "blocks.validate.grid_search.param_severe_imbalance_ratio_range",
      effectKey: "blocks.validate.grid_search.param_severe_imbalance_ratio_effect",
    },
    {
      paramId: "y_variance_ratio",
      labelKey: "blocks.validate.grid_search.params.y_variance_ratio",
      defaultText: "10",
      rangeKey: "blocks.validate.grid_search.param_y_variance_ratio_range",
      effectKey: "blocks.validate.grid_search.param_y_variance_ratio_effect",
    },
    {
      paramId: "search_space",
      labelKey: "blocks.validate.grid_search.params.search_space",
      defaultText: "SearchSpace(slots=…)",
      effectKey: "blocks.validate.grid_search.param_search_space_effect",
    },
    {
      paramId: "n_jobs",
      labelKey: "blocks.validate.grid_search.params.n_jobs",
      defaultText: "-10",
      rangeKey: "blocks.validate.grid_search.param_n_jobs_range",
      effectKey: "blocks.validate.grid_search.param_n_jobs_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.grid_search.use_nir" },
    { modality: "IR", textKey: "blocks.validate.grid_search.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.grid_search.use_raman" },
  ],
  limits: [
    "blocks.validate.grid_search.limit_selection_bias",
    "blocks.validate.grid_search.limit_caps",
    "blocks.validate.grid_search.limit_no_model",
    "blocks.validate.grid_search.limit_failed_candidate",
  ],
  refs: ["engel2013preprocessing", "stone1974cv"],
};

export default validateGridSearchLearn;
