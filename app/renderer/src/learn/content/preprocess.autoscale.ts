// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.autoscale.ts — Autoscaling Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#autoscale and Autoscale.references.
import type { LearnContent } from "../types";

const autoscaleLearn: LearnContent = {
  blockId: "preprocess.autoscale",
  intro: {
    summaryKey: "blocks.preprocess.autoscale.summary",
    overviewKey: "blocks.preprocess.autoscale.overview",
    intuitionKey: "blocks.preprocess.autoscale.intuition",
    popoverUseKey: "blocks.preprocess.autoscale.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_{i,j} = \frac{x_{i,j} - \bar{x}_j}{s_j}, \qquad s_j = \sqrt{\frac{1}{n - 1}\sum_{i=1}^{n}(x_{i,j} - \bar{x}_j)^2}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\tilde{x}_{i,j}`,
          meaningKey: "blocks.preprocess.autoscale.sym.x_tilde",
        },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.autoscale.sym.x_ij" },
        { symbol: String.raw`\bar{x}_j`, meaningKey: "blocks.preprocess.autoscale.sym.x_bar" },
        { symbol: String.raw`s_j`, meaningKey: "blocks.preprocess.autoscale.sym.s_j" },
        { symbol: String.raw`n`, meaningKey: "blocks.preprocess.autoscale.sym.n" },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.preprocess.autoscale.params.target",
      defaultText: "X",
      rangeKey: "blocks.preprocess.autoscale.param_target_range",
      effectKey: "blocks.preprocess.autoscale.param_target_effect",
    },
  ],
  uses: [
    { modality: "General", textKey: "blocks.preprocess.autoscale.use_general" },
    { modality: "NIR", textKey: "blocks.preprocess.autoscale.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.autoscale.use_ir" },
  ],
  limits: [
    "blocks.preprocess.autoscale.limit_noise",
    "blocks.preprocess.autoscale.limit_constant",
    "blocks.preprocess.autoscale.limit_fitted",
  ],
  refs: ["vandenberg2006scaling"],
};

export default autoscaleLearn;
