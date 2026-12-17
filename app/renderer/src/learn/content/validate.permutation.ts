// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.permutation.ts — Permutation test Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validatePermutationLearn: LearnContent = {
  blockId: "validate.permutation",
  intro: {
    summaryKey: "blocks.validate.permutation.summary",
    overviewKey: "blocks.validate.permutation.overview",
    intuitionKey: "blocks.validate.permutation.intuition",
    popoverUseKey: "blocks.validate.permutation.popover_use",
  },
  math: [
    {
      tex: String.raw`p = \frac{1 + \#\{b \in \{1, \dots, B\} : s_b \ge s_0\}}{B + 1}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.validate.permutation.sym.p",
        },
        {
          symbol: String.raw`B`,
          meaningKey: "blocks.validate.permutation.sym.B",
        },
        {
          symbol: String.raw`s_b`,
          meaningKey: "blocks.validate.permutation.sym.s_b",
        },
        {
          symbol: String.raw`s_0`,
          meaningKey: "blocks.validate.permutation.sym.s_0",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_permutations",
      labelKey: "blocks.validate.permutation.params.n_permutations",
      defaultText: "100",
      rangeKey: "blocks.validate.permutation.param_n_permutations_range",
      effectKey: "blocks.validate.permutation.param_n_permutations_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.validate.permutation.params.seed",
      defaultText: "0",
      rangeKey: "blocks.validate.permutation.param_seed_range",
      effectKey: "blocks.validate.permutation.param_seed_effect",
    },
    {
      paramId: "lv_rule",
      labelKey: "blocks.validate.permutation.params.lv_rule",
      defaultText: "global_min",
      rangeKey: "blocks.validate.permutation.param_lv_rule_range",
      effectKey: "blocks.validate.permutation.param_lv_rule_effect",
    },
    {
      paramId: "aggregation",
      labelKey: "blocks.validate.permutation.params.aggregation",
      defaultText: "pooled",
      rangeKey: "blocks.validate.permutation.param_aggregation_range",
      effectKey: "blocks.validate.permutation.param_aggregation_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.permutation.use_nir" },
    { modality: "IR", textKey: "blocks.validate.permutation.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.permutation.use_raman" },
  ],
  limits: [
    "blocks.validate.permutation.limit_resolution",
    "blocks.validate.permutation.limit_cost",
    "blocks.validate.permutation.limit_folds",
    "blocks.validate.permutation.limit_interpretation",
  ],
  refs: ["lindgren1996permutation", "phipson2010permutation", "stone1974cv"],
};

export default validatePermutationLearn;
