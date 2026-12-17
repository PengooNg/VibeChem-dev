// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.correlation.ts — Correlation tests Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#stats-correlation and the block's references metadata.
import type { LearnContent } from "../types";

const statsCorrelationLearn: LearnContent = {
  blockId: "stats.correlation",
  intro: {
    summaryKey: "blocks.stats.correlation.summary",
    overviewKey: "blocks.stats.correlation.overview",
    intuitionKey: "blocks.stats.correlation.intuition",
    popoverUseKey: "blocks.stats.correlation.popover_use",
  },
  math: [
    {
      tex: String.raw`r = \frac{\sum_{i=1}^{n}(x_i - \bar{x})(y_i - \bar{y})}{\sqrt{\sum_{i=1}^{n}(x_i - \bar{x})^2}\sqrt{\sum_{i=1}^{n}(y_i - \bar{y})^2}}, \qquad t = r\sqrt{\frac{n - 2}{1 - r^2}}, \qquad \mathrm{df} = n - 2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`r`,
          meaningKey: "blocks.stats.correlation.sym.r",
        },
        {
          symbol: String.raw`x_i`,
          meaningKey: "blocks.stats.correlation.sym.x_i",
        },
        {
          symbol: String.raw`y_i`,
          meaningKey: "blocks.stats.correlation.sym.y_i",
        },
        {
          symbol: String.raw`\bar{x}`,
          meaningKey: "blocks.stats.correlation.sym.xbar",
        },
        {
          symbol: String.raw`\bar{y}`,
          meaningKey: "blocks.stats.correlation.sym.ybar",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.stats.correlation.sym.n",
        },
        {
          symbol: String.raw`t`,
          meaningKey: "blocks.stats.correlation.sym.t",
        },
        {
          symbol: String.raw`\mathrm{df}`,
          meaningKey: "blocks.stats.correlation.sym.df",
        },
      ],
    },
    {
      tex: String.raw`r_{\mathrm{s}} = r\!\left(\operatorname{rank}(x), \operatorname{rank}(y)\right)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`r_{\mathrm{s}}`,
          meaningKey: "blocks.stats.correlation.sym.r_s",
        },
        {
          symbol: String.raw`\operatorname{rank}(x), \operatorname{rank}(y)`,
          meaningKey: "blocks.stats.correlation.sym.rank",
        },
        {
          symbol: String.raw`x, y`,
          meaningKey: "blocks.stats.correlation.sym.x_y",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.stats.correlation.params.method",
      defaultText: "pearson",
      rangeKey: "blocks.stats.correlation.param_method_range",
      effectKey: "blocks.stats.correlation.param_method_effect",
    },
    {
      paramId: "x_target",
      labelKey: "blocks.stats.correlation.params.x_target",
      defaultText: "y",
      rangeKey: "blocks.stats.correlation.param_x_target_range",
      effectKey: "blocks.stats.correlation.param_x_target_effect",
    },
    {
      paramId: "x_column",
      labelKey: "blocks.stats.correlation.params.x_column",
      defaultText: '""',
      effectKey: "blocks.stats.correlation.param_x_column_effect",
    },
    {
      paramId: "x_wavelength",
      labelKey: "blocks.stats.correlation.params.x_wavelength",
      defaultText: "0.0",
      effectKey: "blocks.stats.correlation.param_x_wavelength_effect",
    },
    {
      paramId: "y_target",
      labelKey: "blocks.stats.correlation.params.y_target",
      defaultText: "metadata",
      rangeKey: "blocks.stats.correlation.param_y_target_range",
      effectKey: "blocks.stats.correlation.param_y_target_effect",
    },
    {
      paramId: "y_column",
      labelKey: "blocks.stats.correlation.params.y_column",
      defaultText: '""',
      effectKey: "blocks.stats.correlation.param_y_column_effect",
    },
    {
      paramId: "y_wavelength",
      labelKey: "blocks.stats.correlation.params.y_wavelength",
      defaultText: "0.0",
      effectKey: "blocks.stats.correlation.param_y_wavelength_effect",
    },
    {
      paramId: "alternative",
      labelKey: "blocks.stats.correlation.params.alternative",
      defaultText: "two-sided",
      rangeKey: "blocks.stats.correlation.param_alternative_range",
      effectKey: "blocks.stats.correlation.param_alternative_effect",
    },
    {
      paramId: "confidence",
      labelKey: "blocks.stats.correlation.params.confidence",
      defaultText: "0.95",
      rangeKey: "blocks.stats.correlation.param_confidence_range",
      effectKey: "blocks.stats.correlation.param_confidence_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.stats.correlation.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.stats.correlation.param_alpha_range",
      effectKey: "blocks.stats.correlation.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.stats.correlation.use_nir" },
    { modality: "IR", textKey: "blocks.stats.correlation.use_ir" },
    { modality: "General", textKey: "blocks.stats.correlation.use_general" },
  ],
  limits: [
    "blocks.stats.correlation.limit_linear",
    "blocks.stats.correlation.limit_small_n",
    "blocks.stats.correlation.limit_independence",
    "blocks.stats.correlation.limit_causality",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsCorrelationLearn;
