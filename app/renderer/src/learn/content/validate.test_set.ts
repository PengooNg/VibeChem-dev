// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.test_set.ts — External test set Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateTestSetLearn: LearnContent = {
  blockId: "validate.test_set",
  intro: {
    summaryKey: "blocks.validate.test_set.summary",
    overviewKey: "blocks.validate.test_set.overview",
    intuitionKey: "blocks.validate.test_set.intuition",
    popoverUseKey: "blocks.validate.test_set.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{RMSEP} = \sqrt{\frac{1}{n}\sum_{i=1}^{n}(\hat{y}_i - y_i)^2}, \qquad \mathrm{RPD}_p = \frac{\mathrm{SD}(y)}{\mathrm{RMSEP}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathrm{RMSEP}`,
          meaningKey: "blocks.validate.test_set.sym.RMSEP",
        },
        {
          symbol: String.raw`y_i, \hat{y}_i`,
          meaningKey: "blocks.validate.test_set.sym.y_yhat",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.validate.test_set.sym.n",
        },
        {
          symbol: String.raw`\mathrm{RPD}_p`,
          meaningKey: "blocks.validate.test_set.sym.RPD_p",
        },
        {
          symbol: String.raw`\mathrm{SD}(y)`,
          meaningKey: "blocks.validate.test_set.sym.SD_y",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "micro_metrics",
      labelKey: "blocks.validate.test_set.params.micro_metrics",
      defaultText: "false",
      effectKey: "blocks.validate.test_set.param_micro_metrics_effect",
    },
    {
      paramId: "severe_imbalance_ratio",
      labelKey: "blocks.validate.test_set.params.severe_imbalance_ratio",
      defaultText: "20",
      rangeKey: "blocks.validate.test_set.param_severe_imbalance_ratio_range",
      effectKey: "blocks.validate.test_set.param_severe_imbalance_ratio_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.test_set.use_nir" },
    { modality: "IR", textKey: "blocks.validate.test_set.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.test_set.use_raman" },
  ],
  limits: [
    "blocks.validate.test_set.limit_leakage",
    "blocks.validate.test_set.limit_no_refit",
    "blocks.validate.test_set.limit_representativeness",
    "blocks.validate.test_set.limit_selection",
  ],
  refs: ["iso12099_2010", "fearn2002sep", "bellonmaurel2010rpiq", "fawcett2006roc"],
};

export default validateTestSetLearn;
