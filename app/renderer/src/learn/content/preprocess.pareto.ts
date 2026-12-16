// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.pareto.ts — Pareto scaling Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#pareto and Pareto.references.
import type { LearnContent } from "../types";

const paretoLearn: LearnContent = {
  blockId: "preprocess.pareto",
  intro: {
    summaryKey: "blocks.preprocess.pareto.summary",
    overviewKey: "blocks.preprocess.pareto.overview",
    intuitionKey: "blocks.preprocess.pareto.intuition",
    popoverUseKey: "blocks.preprocess.pareto.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_{i,j} = \frac{x_{i,j} - \bar{x}_j}{\sqrt{s_j}}, \qquad s_j = \sqrt{\frac{1}{n - 1}\sum_{i=1}^{n}(x_{i,j} - \bar{x}_j)^2}`,
      display: true,
      symbols: [
        { symbol: String.raw`\tilde{x}_{i,j}`, meaningKey: "blocks.preprocess.pareto.sym.x_tilde" },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.pareto.sym.x_ij" },
        { symbol: String.raw`\bar{x}_j`, meaningKey: "blocks.preprocess.pareto.sym.x_bar" },
        { symbol: String.raw`s_j`, meaningKey: "blocks.preprocess.pareto.sym.s_j" },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.preprocess.pareto.params.target",
      defaultText: "X",
      rangeKey: "blocks.preprocess.pareto.param_target_range",
      effectKey: "blocks.preprocess.pareto.param_target_effect",
    },
  ],
  uses: [
    { modality: "IR", textKey: "blocks.preprocess.pareto.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.pareto.use_raman" },
    { modality: "NIR", textKey: "blocks.preprocess.pareto.use_nir" },
  ],
  limits: [
    "blocks.preprocess.pareto.limit_units",
    "blocks.preprocess.pareto.limit_large_folds",
    "blocks.preprocess.pareto.limit_fitted",
  ],
  refs: ["vandenberg2006scaling"],
};

export default paretoLearn;
