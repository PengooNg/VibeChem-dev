// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/explore.pca.ts — PCA with T² and Q Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#pca and PCA.references.
import type { LearnContent } from "../types";

const pcaLearn: LearnContent = {
  blockId: "explore.pca",
  intro: {
    summaryKey: "blocks.explore.pca.summary",
    overviewKey: "blocks.explore.pca.overview",
    intuitionKey: "blocks.explore.pca.intuition",
    popoverUseKey: "blocks.explore.pca.popover_use",
  },
  math: [
    {
      tex: String.raw`X_0 = X - \mathbf{1}\bar{x}^{\top} = T P^{\top} + E, \qquad t_i = (x_i - \bar{x}) P`,
      display: true,
      symbols: [
        { symbol: String.raw`X_0`, meaningKey: "blocks.explore.pca.sym.X0" },
        { symbol: String.raw`\bar{x}`, meaningKey: "blocks.explore.pca.sym.x_bar" },
        { symbol: String.raw`T`, meaningKey: "blocks.explore.pca.sym.T" },
        { symbol: String.raw`P`, meaningKey: "blocks.explore.pca.sym.P" },
        { symbol: String.raw`E`, meaningKey: "blocks.explore.pca.sym.E" },
      ],
    },
    {
      tex: String.raw`T_i^2 = \sum_{a=1}^{A} \frac{t_{i,a}^2}{\lambda_a}, \qquad Q_i = e_i e_i^{\top}, \qquad h_i = \frac{1}{n} + \frac{T_i^2}{n - 1}`,
      display: true,
      symbols: [
        { symbol: String.raw`T_i^2`, meaningKey: "blocks.explore.pca.sym.T2" },
        { symbol: String.raw`\lambda_a`, meaningKey: "blocks.explore.pca.sym.lambda_a" },
        { symbol: String.raw`Q_i`, meaningKey: "blocks.explore.pca.sym.Q" },
        { symbol: String.raw`h_i`, meaningKey: "blocks.explore.pca.sym.h" },
        { symbol: String.raw`A`, meaningKey: "blocks.explore.pca.sym.A" },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.explore.pca.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.explore.pca.param_n_components_range",
      effectKey: "blocks.explore.pca.param_n_components_effect",
    },
    {
      paramId: "confidence",
      labelKey: "blocks.explore.pca.params.confidence",
      defaultText: "0.95",
      rangeKey: "blocks.explore.pca.param_confidence_range",
      effectKey: "blocks.explore.pca.param_confidence_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.explore.pca.use_nir" },
    { modality: "IR", textKey: "blocks.explore.pca.use_ir" },
    { modality: "Raman", textKey: "blocks.explore.pca.use_raman" },
  ],
  limits: [
    "blocks.explore.pca.limit_variance",
    "blocks.explore.pca.limit_scaling",
    "blocks.explore.pca.limit_outliers",
    "blocks.explore.pca.limit_rank",
  ],
  refs: [
    "wold1987pca",
    "jackson1979q",
    "tracy1992t2",
    "box1954",
    "nomikos1995",
    "pedregosa2011sklearn",
  ],
};

export default pcaLearn;
