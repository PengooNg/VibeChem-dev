// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.scale.ts — Scale Learn content (TASKS.md T7.06).
// Matches docs/METHODS.md#scale and Scale.references.
import type { LearnContent } from "../types";

const scaleLearn: LearnContent = {
  blockId: "preprocess.scale",
  intro: {
    summaryKey: "blocks.preprocess.scale.summary",
    overviewKey: "blocks.preprocess.scale.overview",
    intuitionKey: "blocks.preprocess.scale.intuition",
    popoverUseKey: "blocks.preprocess.scale.popover_use",
  },
  math: [
    {
      tex: String.raw`z_{i,j} = \frac{v_{i,j} - \bar{v}_j}{d_j}, \qquad d_j = \begin{cases} 1 & \text{mean\_centre} \\ s_j & \text{autoscale} \\ \sqrt{s_j} & \text{pareto} \\ r_j & \text{range\_scale} \end{cases}`,
      display: true,
      symbols: [
        { symbol: String.raw`z_{i,j}`, meaningKey: "blocks.preprocess.scale.sym.z_ij" },
        { symbol: String.raw`v_{i,j}`, meaningKey: "blocks.preprocess.scale.sym.v_ij" },
        { symbol: String.raw`\bar{v}_j`, meaningKey: "blocks.preprocess.scale.sym.v_bar" },
        { symbol: String.raw`d_j`, meaningKey: "blocks.preprocess.scale.sym.d_j" },
        { symbol: String.raw`s_j`, meaningKey: "blocks.preprocess.scale.sym.s_j" },
        { symbol: String.raw`r_j`, meaningKey: "blocks.preprocess.scale.sym.r_j" },
      ],
    },
    {
      tex: String.raw`z_{i,j} = \mathrm{scale} \cdot v_{i,j} + \mathrm{offset} \qquad \text{(shift\_scale)}`,
      display: true,
      symbols: [
        { symbol: String.raw`\mathrm{scale}`, meaningKey: "blocks.preprocess.scale.sym.scale" },
        { symbol: String.raw`\mathrm{offset}`, meaningKey: "blocks.preprocess.scale.sym.offset" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.preprocess.scale.params.method",
      defaultText: "autoscale",
      rangeKey: "blocks.preprocess.scale.param_method_range",
      effectKey: "blocks.preprocess.scale.param_method_effect",
    },
    {
      paramId: "target",
      labelKey: "blocks.preprocess.scale.params.target",
      defaultText: "X",
      rangeKey: "blocks.preprocess.scale.param_target_range",
      effectKey: "blocks.preprocess.scale.param_target_effect",
    },
    {
      paramId: "offset",
      labelKey: "blocks.preprocess.scale.params.offset",
      defaultText: "0",
      effectKey: "blocks.preprocess.scale.param_offset_effect",
    },
    {
      paramId: "scale",
      labelKey: "blocks.preprocess.scale.params.scale",
      defaultText: "1",
      effectKey: "blocks.preprocess.scale.param_scale_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.scale.use_nir" },
    { modality: "Raman", textKey: "blocks.preprocess.scale.use_raman" },
    { modality: "General", textKey: "blocks.preprocess.scale.use_general" },
  ],
  limits: [
    "blocks.preprocess.scale.limit_noise",
    "blocks.preprocess.scale.limit_outliers",
    "blocks.preprocess.scale.limit_constant",
    "blocks.preprocess.scale.limit_fitted",
    "blocks.preprocess.scale.limit_rows",
  ],
  refs: ["vandenberg2006scaling"],
};

export default scaleLearn;
