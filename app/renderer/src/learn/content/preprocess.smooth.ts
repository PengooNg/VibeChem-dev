// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.smooth.ts — Smoothing Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#smooth and Smooth.references.
import type { LearnContent } from "../types";

const smoothLearn: LearnContent = {
  blockId: "preprocess.smooth",
  intro: {
    summaryKey: "blocks.preprocess.smooth.summary",
    overviewKey: "blocks.preprocess.smooth.overview",
    intuitionKey: "blocks.preprocess.smooth.intuition",
    popoverUseKey: "blocks.preprocess.smooth.popover_use",
  },
  math: [
    {
      tex: String.raw`z_{i,j} = \sum_{k=-r}^{r} g_k\, x_{i, j-k}, \qquad g_k = \frac{\exp(-k^2 / (2\sigma^2))}{\sum_{l=-r}^{r} \exp(-l^2 / (2\sigma^2))}, \qquad r = \lfloor 4\sigma + \tfrac{1}{2} \rfloor`,
      display: true,
      symbols: [
        { symbol: String.raw`z_{i,j}`, meaningKey: "blocks.preprocess.smooth.sym.z_ij" },
        { symbol: String.raw`g_k`, meaningKey: "blocks.preprocess.smooth.sym.g_k" },
        { symbol: String.raw`\sigma`, meaningKey: "blocks.preprocess.smooth.sym.sigma" },
        { symbol: String.raw`r`, meaningKey: "blocks.preprocess.smooth.sym.r" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.preprocess.smooth.params.method",
      defaultText: "gaussian",
      rangeKey: "blocks.preprocess.smooth.param_method_range",
      effectKey: "blocks.preprocess.smooth.param_method_effect",
    },
    {
      paramId: "sigma",
      labelKey: "blocks.preprocess.smooth.params.sigma",
      defaultText: "10",
      rangeKey: "blocks.preprocess.smooth.param_sigma_range",
      unitKey: "blocks.preprocess.smooth.param_sigma_unit",
      effectKey: "blocks.preprocess.smooth.param_sigma_effect",
    },
    {
      paramId: "window",
      labelKey: "blocks.preprocess.smooth.params.window",
      defaultText: "5",
      rangeKey: "blocks.preprocess.smooth.param_window_range",
      unitKey: "blocks.preprocess.smooth.param_window_unit",
      effectKey: "blocks.preprocess.smooth.param_window_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.smooth.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.smooth.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.smooth.use_raman" },
  ],
  limits: [
    "blocks.preprocess.smooth.limit_broadening",
    "blocks.preprocess.smooth.limit_points_not_units",
    "blocks.preprocess.smooth.limit_median_flat",
  ],
  refs: ["virtanen2020scipy"],
};

export default smoothLearn;
