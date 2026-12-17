// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.knn.ts — k-Nearest Neighbours Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#classifiers and the block's references metadata.
import type { LearnContent } from "../types";

const knnLearn: LearnContent = {
  blockId: "model.knn",
  intro: {
    summaryKey: "blocks.model.knn.summary",
    overviewKey: "blocks.model.knn.overview",
    intuitionKey: "blocks.model.knn.intuition",
    popoverUseKey: "blocks.model.knn.popover_use",
  },
  math: [
    {
      tex: String.raw`d_{\mathrm{euclid}}(\mathbf{x}, \mathbf{x}_i) = \|\mathbf{x} - \mathbf{x}_i\|_2, \quad d_{\mathrm{manhattan}}(\mathbf{x}, \mathbf{x}_i) = \sum_{j=1}^{p}|x_j - x_{ij}|, \quad d_{\mathrm{cosine}}(\mathbf{x}, \mathbf{x}_i) = 1 - \frac{\mathbf{x}^{\top}\mathbf{x}_i}{\|\mathbf{x}\|_2\|\mathbf{x}_i\|_2}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d_{\mathrm{euclid}}, d_{\mathrm{manhattan}}, d_{\mathrm{cosine}}`,
          meaningKey: "blocks.model.knn.sym.d",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.knn.sym.x",
        },
        {
          symbol: String.raw`\mathbf{x}_i`,
          meaningKey: "blocks.model.knn.sym.x_i",
        },
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.model.knn.sym.p",
        },
        {
          symbol: String.raw`j`,
          meaningKey: "blocks.model.knn.sym.j",
        },
        {
          symbol: String.raw`x_j, x_{ij}`,
          meaningKey: "blocks.model.knn.sym.x_j",
        },
        {
          symbol: String.raw`\|\cdot\|_2`,
          meaningKey: "blocks.model.knn.sym.norm",
        },
      ],
    },
    {
      tex: String.raw`\hat{p}_g(\mathbf{x}) = \sum_{i \in \mathcal{N}_k(\mathbf{x})} w_i\,[y_i = g], \qquad \hat{c} = \arg\max_{g} \hat{p}_g(\mathbf{x})`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\hat{p}_g(\mathbf{x})`,
          meaningKey: "blocks.model.knn.sym.phat_g",
        },
        {
          symbol: String.raw`\mathcal{N}_k(\mathbf{x})`,
          meaningKey: "blocks.model.knn.sym.N_k",
        },
        {
          symbol: String.raw`w_i`,
          meaningKey: "blocks.model.knn.sym.w_i",
        },
        {
          symbol: String.raw`[y_i = g]`,
          meaningKey: "blocks.model.knn.sym.indicator",
        },
        {
          symbol: String.raw`y_i`,
          meaningKey: "blocks.model.knn.sym.y_i",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.knn.sym.g",
        },
        {
          symbol: String.raw`\hat{c}`,
          meaningKey: "blocks.model.knn.sym.c_hat",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_neighbors",
      labelKey: "blocks.model.knn.params.n_neighbors",
      defaultText: "5",
      rangeKey: "blocks.model.knn.param_n_neighbors_range",
      effectKey: "blocks.model.knn.param_n_neighbors_effect",
    },
    {
      paramId: "weights",
      labelKey: "blocks.model.knn.params.weights",
      defaultText: "uniform",
      rangeKey: "blocks.model.knn.param_weights_range",
      effectKey: "blocks.model.knn.param_weights_effect",
    },
    {
      paramId: "metric",
      labelKey: "blocks.model.knn.params.metric",
      defaultText: "euclidean",
      rangeKey: "blocks.model.knn.param_metric_range",
      effectKey: "blocks.model.knn.param_metric_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.knn.use_nir" },
    { modality: "IR", textKey: "blocks.model.knn.use_ir" },
    { modality: "Raman", textKey: "blocks.model.knn.use_raman" },
  ],
  limits: [
    "blocks.model.knn.limit_fitted",
    "blocks.model.knn.limit_preprocessing",
    "blocks.model.knn.limit_dimensionality",
    "blocks.model.knn.limit_imbalance",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default knnLearn;
