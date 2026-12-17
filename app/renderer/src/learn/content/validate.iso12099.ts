// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.iso12099.ts — ISO 12099 bias and slope tests Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateIso12099Learn: LearnContent = {
  blockId: "validate.iso12099",
  intro: {
    summaryKey: "blocks.validate.iso12099.summary",
    overviewKey: "blocks.validate.iso12099.overview",
    intuitionKey: "blocks.validate.iso12099.intuition",
    popoverUseKey: "blocks.validate.iso12099.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{bias} = \mathrm{mean}(e), \quad \mathrm{SEP} = \mathrm{std}(e, \mathrm{ddof}=1), \quad t_{\mathrm{bias}} = \frac{\mathrm{bias}}{\mathrm{SEP}/\sqrt{n}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`e`,
          meaningKey: "blocks.validate.iso12099.sym.e",
        },
        {
          symbol: String.raw`\mathrm{bias}`,
          meaningKey: "blocks.validate.iso12099.sym.bias",
        },
        {
          symbol: String.raw`\mathrm{SEP}`,
          meaningKey: "blocks.validate.iso12099.sym.SEP",
        },
        {
          symbol: String.raw`t_{\mathrm{bias}}`,
          meaningKey: "blocks.validate.iso12099.sym.t_bias",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.validate.iso12099.sym.n",
        },
      ],
    },
    {
      tex: String.raw`y = a + b\hat{y}, \quad b = \frac{s_{py}}{s_{pp}}, \quad t_{\mathrm{slope}} = \frac{b - 1}{se_b}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`y, \hat{y}`,
          meaningKey: "blocks.validate.iso12099.sym.y_yhat",
        },
        {
          symbol: String.raw`a, b`,
          meaningKey: "blocks.validate.iso12099.sym.a_b",
        },
        {
          symbol: String.raw`s_{py}, s_{pp}`,
          meaningKey: "blocks.validate.iso12099.sym.s_py",
        },
        {
          symbol: String.raw`t_{\mathrm{slope}}`,
          meaningKey: "blocks.validate.iso12099.sym.t_slope",
        },
        {
          symbol: String.raw`se_b`,
          meaningKey: "blocks.validate.iso12099.sym.se_b",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "y_column",
      labelKey: "blocks.validate.iso12099.params.y_column",
      defaultText: '""',
      effectKey: "blocks.validate.iso12099.param_y_column_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.validate.iso12099.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.validate.iso12099.param_alpha_range",
      effectKey: "blocks.validate.iso12099.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.iso12099.use_nir" },
    { modality: "IR", textKey: "blocks.validate.iso12099.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.iso12099.use_raman" },
  ],
  limits: [
    "blocks.validate.iso12099.limit_samples",
    "blocks.validate.iso12099.limit_repeats",
    "blocks.validate.iso12099.limit_zero_variance",
    "blocks.validate.iso12099.limit_interpretation",
  ],
  refs: ["iso12099_2010", "fearn2002sep", "virtanen2020scipy"],
};

export default validateIso12099Learn;
