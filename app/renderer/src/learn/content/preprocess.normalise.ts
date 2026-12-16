// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.normalise.ts — Normalisation Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#normalise and Normalise.references.
import type { LearnContent } from "../types";

const normaliseLearn: LearnContent = {
  blockId: "preprocess.normalise",
  intro: {
    summaryKey: "blocks.preprocess.normalise.summary",
    overviewKey: "blocks.preprocess.normalise.overview",
    intuitionKey: "blocks.preprocess.normalise.intuition",
    popoverUseKey: "blocks.preprocess.normalise.popover_use",
  },
  math: [
    {
      tex: String.raw`z_{i,j} = \frac{x_{i,j}}{\|x_i\|_2}, \qquad z_{i,j} = \frac{x_{i,j} - \min_k x_{i,k}}{\max_k x_{i,k} - \min_k x_{i,k}}, \qquad z_{i,j} = \frac{x_{i,j}}{A_i}`,
      display: true,
      symbols: [
        { symbol: String.raw`z_{i,j}`, meaningKey: "blocks.preprocess.normalise.sym.z_ij" },
        { symbol: String.raw`\|x_i\|_2`, meaningKey: "blocks.preprocess.normalise.sym.norm2" },
        { symbol: String.raw`A_i`, meaningKey: "blocks.preprocess.normalise.sym.A_i" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.preprocess.normalise.params.method",
      defaultText: "vector",
      rangeKey: "blocks.preprocess.normalise.param_method_range",
      effectKey: "blocks.preprocess.normalise.param_method_effect",
    },
    {
      paramId: "attribute",
      labelKey: "blocks.preprocess.normalise.params.attribute",
      defaultText: '""',
      effectKey: "blocks.preprocess.normalise.param_attribute_effect",
    },
  ],
  uses: [
    { modality: "IR", textKey: "blocks.preprocess.normalise.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.normalise.use_raman" },
    { modality: "NIR", textKey: "blocks.preprocess.normalise.use_nir" },
  ],
  limits: [
    "blocks.preprocess.normalise.limit_zero_divisor",
    "blocks.preprocess.normalise.limit_area_negative",
    "blocks.preprocess.normalise.limit_absolute",
  ],
  refs: [],
};

export default normaliseLearn;
