// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.describe.ts — Descriptive statistics Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#stats-describe and the block's references metadata.
import type { LearnContent } from "../types";

const statsDescribeLearn: LearnContent = {
  blockId: "stats.describe",
  intro: {
    summaryKey: "blocks.stats.describe.summary",
    overviewKey: "blocks.stats.describe.overview",
    intuitionKey: "blocks.stats.describe.intuition",
    popoverUseKey: "blocks.stats.describe.popover_use",
  },
  math: [
    {
      tex: String.raw`\bar{x} = \frac{1}{n}\sum_{i=1}^{n} x_i, \qquad s = \sqrt{\frac{1}{n - 1}\sum_{i=1}^{n}(x_i - \bar{x})^2}, \qquad \mathrm{SE} = \frac{s}{\sqrt{n}}, \qquad \mathrm{CI}_{1-c} = \bar{x} \pm t_{1-(1-c)/2,\,n-1}\,\mathrm{SE}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\bar{x}`,
          meaningKey: "blocks.stats.describe.sym.xbar",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.stats.describe.sym.n",
        },
        {
          symbol: String.raw`x_i`,
          meaningKey: "blocks.stats.describe.sym.x_i",
        },
        {
          symbol: String.raw`s`,
          meaningKey: "blocks.stats.describe.sym.s",
        },
        {
          symbol: String.raw`\mathrm{SE}`,
          meaningKey: "blocks.stats.describe.sym.SE",
        },
        {
          symbol: String.raw`\mathrm{CI}_{1-c}`,
          meaningKey: "blocks.stats.describe.sym.CI",
        },
        {
          symbol: String.raw`c`,
          meaningKey: "blocks.stats.describe.sym.c",
        },
        {
          symbol: String.raw`t_{1-(1-c)/2,\,n-1}`,
          meaningKey: "blocks.stats.describe.sym.t",
        },
      ],
    },
    {
      tex: String.raw`\mathrm{IQR} = Q_{75} - Q_{25}, \qquad g_1 = \frac{\frac{1}{n}\sum_{i=1}^{n}(x_i - \bar{x})^3}{\left(\frac{1}{n}\sum_{i=1}^{n}(x_i - \bar{x})^2\right)^{3/2}}, \qquad g_2 = \frac{\frac{1}{n}\sum_{i=1}^{n}(x_i - \bar{x})^4}{\left(\frac{1}{n}\sum_{i=1}^{n}(x_i - \bar{x})^2\right)^{2}} - 3`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathrm{IQR}`,
          meaningKey: "blocks.stats.describe.sym.IQR",
        },
        {
          symbol: String.raw`Q_{25}`,
          meaningKey: "blocks.stats.describe.sym.Q25",
        },
        {
          symbol: String.raw`Q_{75}`,
          meaningKey: "blocks.stats.describe.sym.Q75",
        },
        {
          symbol: String.raw`g_1`,
          meaningKey: "blocks.stats.describe.sym.g1",
        },
        {
          symbol: String.raw`g_2`,
          meaningKey: "blocks.stats.describe.sym.g2",
        },
        {
          symbol: String.raw`x_i`,
          meaningKey: "blocks.stats.describe.sym.x_i",
        },
        {
          symbol: String.raw`\bar{x}`,
          meaningKey: "blocks.stats.describe.sym.xbar",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.stats.describe.sym.n",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.stats.describe.params.target",
      defaultText: "y",
      rangeKey: "blocks.stats.describe.param_target_range",
      effectKey: "blocks.stats.describe.param_target_effect",
    },
    {
      paramId: "column",
      labelKey: "blocks.stats.describe.params.column",
      defaultText: '""',
      effectKey: "blocks.stats.describe.param_column_effect",
    },
    {
      paramId: "wavelength",
      labelKey: "blocks.stats.describe.params.wavelength",
      defaultText: "0.0",
      effectKey: "blocks.stats.describe.param_wavelength_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.stats.describe.params.group_by",
      defaultText: "all",
      rangeKey: "blocks.stats.describe.param_group_by_range",
      effectKey: "blocks.stats.describe.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.stats.describe.params.group_column",
      defaultText: '""',
      effectKey: "blocks.stats.describe.param_group_column_effect",
    },
    {
      paramId: "confidence",
      labelKey: "blocks.stats.describe.params.confidence",
      defaultText: "0.95",
      rangeKey: "blocks.stats.describe.param_confidence_range",
      effectKey: "blocks.stats.describe.param_confidence_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.stats.describe.use_nir" },
    { modality: "IR", textKey: "blocks.stats.describe.use_ir" },
    { modality: "General", textKey: "blocks.stats.describe.use_general" },
  ],
  limits: [
    "blocks.stats.describe.limit_small_group",
    "blocks.stats.describe.limit_outlier_sensitivity",
    "blocks.stats.describe.limit_ci_normality",
    "blocks.stats.describe.limit_grouping",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsDescribeLearn;
