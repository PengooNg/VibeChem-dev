// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.mean_centre.ts — Mean-centring Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#mean-centre and MeanCentre.references.
import type { LearnContent } from "../types";

const meanCentreLearn: LearnContent = {
  blockId: "preprocess.mean_centre",
  intro: {
    summaryKey: "blocks.preprocess.mean_centre.summary",
    overviewKey: "blocks.preprocess.mean_centre.overview",
    intuitionKey: "blocks.preprocess.mean_centre.intuition",
    popoverUseKey: "blocks.preprocess.mean_centre.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_{i,j} = x_{i,j} - \bar{x}_j, \qquad \bar{x}_j = \frac{1}{n}\sum_{i=1}^{n} x_{i,j}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\tilde{x}_{i,j}`,
          meaningKey: "blocks.preprocess.mean_centre.sym.x_tilde",
        },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.mean_centre.sym.x_ij" },
        { symbol: String.raw`\bar{x}_j`, meaningKey: "blocks.preprocess.mean_centre.sym.x_bar" },
        { symbol: String.raw`n`, meaningKey: "blocks.preprocess.mean_centre.sym.n" },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.preprocess.mean_centre.params.target",
      defaultText: "X",
      rangeKey: "blocks.preprocess.mean_centre.param_target_range",
      effectKey: "blocks.preprocess.mean_centre.param_target_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.mean_centre.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.mean_centre.use_ir" },
    { modality: "General", textKey: "blocks.preprocess.mean_centre.use_general" },
  ],
  limits: [
    "blocks.preprocess.mean_centre.limit_scale",
    "blocks.preprocess.mean_centre.limit_fitted",
    "blocks.preprocess.mean_centre.limit_duplicate",
  ],
  refs: ["vandenberg2006scaling"],
};

export default meanCentreLearn;
