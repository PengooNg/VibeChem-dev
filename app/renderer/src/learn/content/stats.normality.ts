// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.normality.ts — Normality and variance homogeneity tests Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#stats-normality and the block's references metadata.
import type { LearnContent } from "../types";

const statsNormalityLearn: LearnContent = {
  blockId: "stats.normality",
  intro: {
    summaryKey: "blocks.stats.normality.summary",
    overviewKey: "blocks.stats.normality.overview",
    intuitionKey: "blocks.stats.normality.intuition",
    popoverUseKey: "blocks.stats.normality.popover_use",
  },
  math: [
    {
      tex: String.raw`W = \frac{\left(\sum_{i=1}^{n} a_i x_{(i)}\right)^2}{\sum_{i=1}^{n}(x_i - \bar{x})^2}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`W`,
          meaningKey: "blocks.stats.normality.sym.W",
        },
        {
          symbol: String.raw`a_i`,
          meaningKey: "blocks.stats.normality.sym.a_i",
        },
        {
          symbol: String.raw`x_{(i)}`,
          meaningKey: "blocks.stats.normality.sym.x_order",
        },
        {
          symbol: String.raw`x_i`,
          meaningKey: "blocks.stats.normality.sym.x_i",
        },
        {
          symbol: String.raw`\bar{x}`,
          meaningKey: "blocks.stats.normality.sym.xbar",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.stats.normality.sym.n",
        },
      ],
    },
    {
      tex: String.raw`L = \frac{(N - k)\sum_{g=1}^{k} n_g(\bar{z}_g - \bar{z})^2}{(k - 1)\sum_{g=1}^{k}\sum_{i=1}^{n_g}(z_{ig} - \bar{z}_g)^2}, \qquad z_{ig} = |x_{ig} - c_g|`,
      display: true,
      symbols: [
        {
          symbol: String.raw`L`,
          meaningKey: "blocks.stats.normality.sym.L",
        },
        {
          symbol: String.raw`N`,
          meaningKey: "blocks.stats.normality.sym.N",
        },
        {
          symbol: String.raw`k`,
          meaningKey: "blocks.stats.normality.sym.k",
        },
        {
          symbol: String.raw`n_g`,
          meaningKey: "blocks.stats.normality.sym.n_g",
        },
        {
          symbol: String.raw`\bar{z}_g`,
          meaningKey: "blocks.stats.normality.sym.zbar_g",
        },
        {
          symbol: String.raw`\bar{z}`,
          meaningKey: "blocks.stats.normality.sym.zbar",
        },
        {
          symbol: String.raw`z_{ig}`,
          meaningKey: "blocks.stats.normality.sym.z_ig",
        },
        {
          symbol: String.raw`x_{ig}`,
          meaningKey: "blocks.stats.normality.sym.x_ig",
        },
        {
          symbol: String.raw`c_g`,
          meaningKey: "blocks.stats.normality.sym.c_g",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "test",
      labelKey: "blocks.stats.normality.params.test",
      defaultText: "shapiro",
      rangeKey: "blocks.stats.normality.param_test_range",
      effectKey: "blocks.stats.normality.param_test_effect",
    },
    {
      paramId: "target",
      labelKey: "blocks.stats.normality.params.target",
      defaultText: "y",
      rangeKey: "blocks.stats.normality.param_target_range",
      effectKey: "blocks.stats.normality.param_target_effect",
    },
    {
      paramId: "column",
      labelKey: "blocks.stats.normality.params.column",
      defaultText: '""',
      effectKey: "blocks.stats.normality.param_column_effect",
    },
    {
      paramId: "wavelength",
      labelKey: "blocks.stats.normality.params.wavelength",
      defaultText: "0.0",
      effectKey: "blocks.stats.normality.param_wavelength_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.stats.normality.params.group_by",
      defaultText: "all",
      rangeKey: "blocks.stats.normality.param_group_by_range",
      effectKey: "blocks.stats.normality.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.stats.normality.params.group_column",
      defaultText: '""',
      effectKey: "blocks.stats.normality.param_group_column_effect",
    },
    {
      paramId: "center",
      labelKey: "blocks.stats.normality.params.center",
      defaultText: "median",
      rangeKey: "blocks.stats.normality.param_center_range",
      effectKey: "blocks.stats.normality.param_center_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.stats.normality.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.stats.normality.param_alpha_range",
      effectKey: "blocks.stats.normality.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.stats.normality.use_nir" },
    { modality: "IR", textKey: "blocks.stats.normality.use_ir" },
    { modality: "General", textKey: "blocks.stats.normality.use_general" },
  ],
  limits: [
    "blocks.stats.normality.limit_normality_power",
    "blocks.stats.normality.limit_independence",
    "blocks.stats.normality.limit_variance_centering",
    "blocks.stats.normality.limit_interpretation",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsNormalityLearn;
