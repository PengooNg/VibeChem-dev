// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.cv.ts — Cross-validation Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateCvLearn: LearnContent = {
  blockId: "validate.cv",
  intro: {
    summaryKey: "blocks.validate.cv.summary",
    overviewKey: "blocks.validate.cv.overview",
    intuitionKey: "blocks.validate.cv.intuition",
    popoverUseKey: "blocks.validate.cv.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{RMSECV}(a) = \sqrt{\frac{1}{n}\sum_{r=1}^{R}\sum_{i=1}^{n} e_{i,r}(a)^2}, \qquad \mathrm{PRESS}(a) = \sum_{r=1}^{R}\sum_{i=1}^{n} e_{i,r}(a)^2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathrm{RMSECV}(a)`,
          meaningKey: "blocks.validate.cv.sym.RMSECV_a",
        },
        {
          symbol: String.raw`\mathrm{PRESS}(a)`,
          meaningKey: "blocks.validate.cv.sym.PRESS_a",
        },
        {
          symbol: String.raw`e_{i,r}(a)`,
          meaningKey: "blocks.validate.cv.sym.e_ir",
        },
        {
          symbol: String.raw`n, R`,
          meaningKey: "blocks.validate.cv.sym.n_R",
        },
        {
          symbol: String.raw`a`,
          meaningKey: "blocks.validate.cv.sym.a",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "aggregation",
      labelKey: "blocks.validate.cv.params.aggregation",
      defaultText: "pooled",
      rangeKey: "blocks.validate.cv.param_aggregation_range",
      effectKey: "blocks.validate.cv.param_aggregation_effect",
    },
    {
      paramId: "lv_rule",
      labelKey: "blocks.validate.cv.params.lv_rule",
      defaultText: "global_min",
      rangeKey: "blocks.validate.cv.param_lv_rule_range",
      effectKey: "blocks.validate.cv.param_lv_rule_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.validate.cv.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.cv.param_alpha_range",
      effectKey: "blocks.validate.cv.param_alpha_effect",
    },
    {
      paramId: "wold_threshold",
      labelKey: "blocks.validate.cv.params.wold_threshold",
      defaultText: "0.95",
      rangeKey: "blocks.validate.cv.param_wold_threshold_range",
      effectKey: "blocks.validate.cv.param_wold_threshold_effect",
    },
    {
      paramId: "f_alpha",
      labelKey: "blocks.validate.cv.params.f_alpha",
      defaultText: "0.25",
      rangeKey: "blocks.validate.cv.param_f_alpha_range",
      effectKey: "blocks.validate.cv.param_f_alpha_effect",
    },
    {
      paramId: "randomisation_alpha",
      labelKey: "blocks.validate.cv.params.randomisation_alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.cv.param_randomisation_alpha_range",
      effectKey: "blocks.validate.cv.param_randomisation_alpha_effect",
    },
    {
      paramId: "n_randomisations",
      labelKey: "blocks.validate.cv.params.n_randomisations",
      defaultText: "1000",
      rangeKey: "blocks.validate.cv.param_n_randomisations_range",
      effectKey: "blocks.validate.cv.param_n_randomisations_effect",
    },
    {
      paramId: "micro_metrics",
      labelKey: "blocks.validate.cv.params.micro_metrics",
      defaultText: "false",
      effectKey: "blocks.validate.cv.param_micro_metrics_effect",
    },
    {
      paramId: "severe_imbalance_ratio",
      labelKey: "blocks.validate.cv.params.severe_imbalance_ratio",
      defaultText: "20",
      rangeKey: "blocks.validate.cv.param_severe_imbalance_ratio_range",
      effectKey: "blocks.validate.cv.param_severe_imbalance_ratio_effect",
    },
    {
      paramId: "y_variance_ratio",
      labelKey: "blocks.validate.cv.params.y_variance_ratio",
      defaultText: "10",
      rangeKey: "blocks.validate.cv.param_y_variance_ratio_range",
      effectKey: "blocks.validate.cv.param_y_variance_ratio_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.cv.use_nir" },
    { modality: "IR", textKey: "blocks.validate.cv.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.cv.use_raman" },
  ],
  limits: [
    "blocks.validate.cv.limit_selection_bias",
    "blocks.validate.cv.limit_folds",
    "blocks.validate.cv.limit_groups",
    "blocks.validate.cv.limit_plsda_pls2",
  ],
  refs: [
    "stone1974cv",
    "martens1989",
    "mevik2007pls",
    "wold1978cv",
    "hastie2009esl",
    "haaland1988pls",
    "vandervoet1994",
    "fawcett2006roc",
    "ballabio2013plsda",
    "fernandez2008imbalanced",
  ],
};

export default validateCvLearn;
