// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.nested_cv.ts — Nested cross-validation Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateNestedCvLearn: LearnContent = {
  blockId: "validate.nested_cv",
  intro: {
    summaryKey: "blocks.validate.nested_cv.summary",
    overviewKey: "blocks.validate.nested_cv.overview",
    intuitionKey: "blocks.validate.nested_cv.intuition",
    popoverUseKey: "blocks.validate.nested_cv.popover_use",
  },
  math: [
    {
      tex: String.raw`\hat{\theta}_f = \arg\min_{\theta \in \Theta} \mathrm{RMSECV}^{\mathrm{inner}}_{f}(\theta), \qquad \mathrm{RMSE}_{\mathrm{outer}} = \sqrt{\frac{1}{n}\sum_{f=1}^{k}\sum_{i \in \mathcal{V}_f} \left(y_i - \hat{y}_i(\hat{\theta}_f)\right)^2}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\theta, \Theta`,
          meaningKey: "blocks.validate.nested_cv.sym.theta",
        },
        {
          symbol: String.raw`\hat{\theta}_f`,
          meaningKey: "blocks.validate.nested_cv.sym.theta_f",
        },
        {
          symbol: String.raw`\mathrm{RMSECV}^{\mathrm{inner}}_{f}`,
          meaningKey: "blocks.validate.nested_cv.sym.RMSECV_inner",
        },
        {
          symbol: String.raw`\mathcal{V}_f`,
          meaningKey: "blocks.validate.nested_cv.sym.V_f",
        },
        {
          symbol: String.raw`y_i, \hat{y}_i(\hat{\theta}_f)`,
          meaningKey: "blocks.validate.nested_cv.sym.y_yhat",
        },
        {
          symbol: String.raw`n, k`,
          meaningKey: "blocks.validate.nested_cv.sym.n_k",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "aggregation",
      labelKey: "blocks.validate.nested_cv.params.aggregation",
      defaultText: "pooled",
      rangeKey: "blocks.validate.nested_cv.param_aggregation_range",
      effectKey: "blocks.validate.nested_cv.param_aggregation_effect",
    },
    {
      paramId: "lv_rule",
      labelKey: "blocks.validate.nested_cv.params.lv_rule",
      defaultText: "global_min",
      rangeKey: "blocks.validate.nested_cv.param_lv_rule_range",
      effectKey: "blocks.validate.nested_cv.param_lv_rule_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.validate.nested_cv.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.nested_cv.param_alpha_range",
      effectKey: "blocks.validate.nested_cv.param_alpha_effect",
    },
    {
      paramId: "wold_threshold",
      labelKey: "blocks.validate.nested_cv.params.wold_threshold",
      defaultText: "0.95",
      rangeKey: "blocks.validate.nested_cv.param_wold_threshold_range",
      effectKey: "blocks.validate.nested_cv.param_wold_threshold_effect",
    },
    {
      paramId: "f_alpha",
      labelKey: "blocks.validate.nested_cv.params.f_alpha",
      defaultText: "0.25",
      rangeKey: "blocks.validate.nested_cv.param_f_alpha_range",
      effectKey: "blocks.validate.nested_cv.param_f_alpha_effect",
    },
    {
      paramId: "randomisation_alpha",
      labelKey: "blocks.validate.nested_cv.params.randomisation_alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.nested_cv.param_randomisation_alpha_range",
      effectKey: "blocks.validate.nested_cv.param_randomisation_alpha_effect",
    },
    {
      paramId: "n_randomisations",
      labelKey: "blocks.validate.nested_cv.params.n_randomisations",
      defaultText: "1000",
      rangeKey: "blocks.validate.nested_cv.param_n_randomisations_range",
      effectKey: "blocks.validate.nested_cv.param_n_randomisations_effect",
    },
    {
      paramId: "micro_metrics",
      labelKey: "blocks.validate.nested_cv.params.micro_metrics",
      defaultText: "false",
      effectKey: "blocks.validate.nested_cv.param_micro_metrics_effect",
    },
    {
      paramId: "severe_imbalance_ratio",
      labelKey: "blocks.validate.nested_cv.params.severe_imbalance_ratio",
      defaultText: "20",
      rangeKey: "blocks.validate.nested_cv.param_severe_imbalance_ratio_range",
      effectKey: "blocks.validate.nested_cv.param_severe_imbalance_ratio_effect",
    },
    {
      paramId: "y_variance_ratio",
      labelKey: "blocks.validate.nested_cv.params.y_variance_ratio",
      defaultText: "10",
      rangeKey: "blocks.validate.nested_cv.param_y_variance_ratio_range",
      effectKey: "blocks.validate.nested_cv.param_y_variance_ratio_effect",
    },
    {
      paramId: "search_space",
      labelKey: "blocks.validate.nested_cv.params.search_space",
      defaultText: "SearchSpace(slots=…)",
      effectKey: "blocks.validate.nested_cv.param_search_space_effect",
    },
    {
      paramId: "n_jobs",
      labelKey: "blocks.validate.nested_cv.params.n_jobs",
      defaultText: "-10",
      rangeKey: "blocks.validate.nested_cv.param_n_jobs_range",
      effectKey: "blocks.validate.nested_cv.param_n_jobs_effect",
    },
    {
      paramId: "inner_folds",
      labelKey: "blocks.validate.nested_cv.params.inner_folds",
      defaultText: "validate.kfold",
      effectKey: "blocks.validate.nested_cv.param_inner_folds_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.nested_cv.use_nir" },
    { modality: "IR", textKey: "blocks.validate.nested_cv.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.nested_cv.use_raman" },
  ],
  limits: [
    "blocks.validate.nested_cv.limit_cost",
    "blocks.validate.nested_cv.limit_inner_folds",
    "blocks.validate.nested_cv.limit_no_nlv",
    "blocks.validate.nested_cv.limit_predictions_mix",
  ],
  refs: ["stone1974cv", "varma2006bias", "filzmoser2009repeated"],
};

export default validateNestedCvLearn;
