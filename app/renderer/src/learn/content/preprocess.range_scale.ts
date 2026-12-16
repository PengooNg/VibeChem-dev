// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.range_scale.ts — Range scaling Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#range-scale and RangeScale.references.
import type { LearnContent } from "../types";

const rangeScaleLearn: LearnContent = {
  blockId: "preprocess.range_scale",
  intro: {
    summaryKey: "blocks.preprocess.range_scale.summary",
    overviewKey: "blocks.preprocess.range_scale.overview",
    intuitionKey: "blocks.preprocess.range_scale.intuition",
    popoverUseKey: "blocks.preprocess.range_scale.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_{i,j} = \frac{x_{i,j} - \bar{x}_j}{\max_i x_{i,j} - \min_i x_{i,j}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\tilde{x}_{i,j}`,
          meaningKey: "blocks.preprocess.range_scale.sym.x_tilde",
        },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.range_scale.sym.x_ij" },
        { symbol: String.raw`\bar{x}_j`, meaningKey: "blocks.preprocess.range_scale.sym.x_bar" },
        {
          symbol: String.raw`\max_i x_{i,j} - \min_i x_{i,j}`,
          meaningKey: "blocks.preprocess.range_scale.sym.range",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.preprocess.range_scale.params.target",
      defaultText: "X",
      rangeKey: "blocks.preprocess.range_scale.param_target_range",
      effectKey: "blocks.preprocess.range_scale.param_target_effect",
    },
  ],
  uses: [
    { modality: "General", textKey: "blocks.preprocess.range_scale.use_general" },
    { modality: "NIR", textKey: "blocks.preprocess.range_scale.use_nir" },
  ],
  limits: [
    "blocks.preprocess.range_scale.limit_outliers",
    "blocks.preprocess.range_scale.limit_new_data",
    "blocks.preprocess.range_scale.limit_constant",
  ],
  refs: ["vandenberg2006scaling"],
};

export default rangeScaleLearn;
