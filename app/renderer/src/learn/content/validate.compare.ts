// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.compare.ts — Model comparison Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateCompareLearn: LearnContent = {
  blockId: "validate.compare",
  intro: {
    summaryKey: "blocks.validate.compare.summary",
    overviewKey: "blocks.validate.compare.overview",
    intuitionKey: "blocks.validate.compare.intuition",
    popoverUseKey: "blocks.validate.compare.popover_use",
  },
  math: [
    {
      tex: String.raw`d_i = e_{a,i}^2 - e_{b,i}^2, \quad t_{\mathrm{obs}} = \left|\mathrm{mean}(d)\right|, \quad p_{\mathrm{voet}} = \frac{\#\{s \in \{-1,+1\}^n : |\mathrm{mean}(s \odot d)| \ge t_{\mathrm{obs}} - \varepsilon\}}{2^n}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d_i`,
          meaningKey: "blocks.validate.compare.sym.d_i",
        },
        {
          symbol: String.raw`e_{a,i}, e_{b,i}`,
          meaningKey: "blocks.validate.compare.sym.e_a_e_b",
        },
        {
          symbol: String.raw`t_{\mathrm{obs}}`,
          meaningKey: "blocks.validate.compare.sym.t_obs",
        },
        {
          symbol: String.raw`s`,
          meaningKey: "blocks.validate.compare.sym.s",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.validate.compare.sym.n",
        },
        {
          symbol: String.raw`p_{\mathrm{voet}}`,
          meaningKey: "blocks.validate.compare.sym.p_voet",
        },
        {
          symbol: String.raw`\varepsilon`,
          meaningKey: "blocks.validate.compare.sym.epsilon",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "y_column",
      labelKey: "blocks.validate.compare.params.y_column",
      defaultText: '""',
      effectKey: "blocks.validate.compare.param_y_column_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.validate.compare.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.compare.param_alpha_range",
      effectKey: "blocks.validate.compare.param_alpha_effect",
    },
    {
      paramId: "n_perm",
      labelKey: "blocks.validate.compare.params.n_perm",
      defaultText: "9999",
      rangeKey: "blocks.validate.compare.param_n_perm_range",
      effectKey: "blocks.validate.compare.param_n_perm_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.validate.compare.params.seed",
      defaultText: "0",
      rangeKey: "blocks.validate.compare.param_seed_range",
      effectKey: "blocks.validate.compare.param_seed_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.compare.use_nir" },
    { modality: "IR", textKey: "blocks.validate.compare.use_ir" },
    { modality: "General", textKey: "blocks.validate.compare.use_general" },
  ],
  limits: [
    "blocks.validate.compare.limit_pairs",
    "blocks.validate.compare.limit_common_samples",
    "blocks.validate.compare.limit_repeats",
  ],
  refs: ["vandervoet1994", "virtanen2020scipy"],
};

export default validateCompareLearn;
