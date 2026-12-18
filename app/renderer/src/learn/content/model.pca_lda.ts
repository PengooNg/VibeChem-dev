// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.pca_lda.ts — PCA-LDA Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#classifiers and the block's references metadata.
import type { LearnContent } from "../types";

const pcaLdaLearn: LearnContent = {
  blockId: "model.pca_lda",
  intro: {
    summaryKey: "blocks.model.pca_lda.summary",
    overviewKey: "blocks.model.pca_lda.overview",
    intuitionKey: "blocks.model.pca_lda.intuition",
    popoverUseKey: "blocks.model.pca_lda.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{X}_0 = \mathbf{U}\mathbf{S}\mathbf{V}^{\top}, \qquad \mathbf{T}_k = \mathbf{X}_0\mathbf{V}_{:,1:k}, \qquad \hat{c}_k = \arg\max_{g}\delta_{k,g}(\mathbf{T}_k)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.pca_lda.sym.X0",
        },
        {
          symbol: String.raw`\mathbf{U}`,
          meaningKey: "blocks.model.pca_lda.sym.U",
        },
        {
          symbol: String.raw`\mathbf{S}`,
          meaningKey: "blocks.model.pca_lda.sym.S",
        },
        {
          symbol: String.raw`\mathbf{V}`,
          meaningKey: "blocks.model.pca_lda.sym.V",
        },
        {
          symbol: String.raw`\mathbf{T}_k`,
          meaningKey: "blocks.model.pca_lda.sym.T_k",
        },
        {
          symbol: String.raw`k`,
          meaningKey: "blocks.model.pca_lda.sym.k",
        },
        {
          symbol: String.raw`\hat{c}_k`,
          meaningKey: "blocks.model.pca_lda.sym.c_hat_k",
        },
        {
          symbol: String.raw`\delta_{k,g}(\mathbf{T}_k)`,
          meaningKey: "blocks.model.pca_lda.sym.delta_k_g",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.pca_lda.sym.g",
        },
      ],
    },
    {
      tex: String.raw`\delta_{k,g}(\mathbf{t}) = \mathbf{t}^{\top}\boldsymbol{\Sigma}_k^{-1}\boldsymbol{\mu}_{k,g} - \frac{1}{2}\boldsymbol{\mu}_{k,g}^{\top}\boldsymbol{\Sigma}_k^{-1}\boldsymbol{\mu}_{k,g} + \log \pi_g`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\delta_{k,g}(\mathbf{t})`,
          meaningKey: "blocks.model.pca_lda.sym.delta_k_g",
        },
        {
          symbol: String.raw`\mathbf{t}`,
          meaningKey: "blocks.model.pca_lda.sym.t",
        },
        {
          symbol: String.raw`\boldsymbol{\Sigma}_k`,
          meaningKey: "blocks.model.pca_lda.sym.Sigma_k",
        },
        {
          symbol: String.raw`\boldsymbol{\mu}_{k,g}`,
          meaningKey: "blocks.model.pca_lda.sym.mu_k_g",
        },
        {
          symbol: String.raw`\pi_g`,
          meaningKey: "blocks.model.pca_lda.sym.pi_g",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.pca_lda.sym.g",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.model.pca_lda.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.model.pca_lda.param_n_components_range",
      effectKey: "blocks.model.pca_lda.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.model.pca_lda.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.model.pca_lda.param_n_components_mode_range",
      effectKey: "blocks.model.pca_lda.param_n_components_mode_effect",
    },
    {
      paramId: "solver",
      labelKey: "blocks.model.pca_lda.params.solver",
      defaultText: "svd",
      rangeKey: "blocks.model.pca_lda.param_solver_range",
      effectKey: "blocks.model.pca_lda.param_solver_effect",
    },
    {
      paramId: "shrinkage",
      labelKey: "blocks.model.pca_lda.params.shrinkage",
      defaultText: "none",
      rangeKey: "blocks.model.pca_lda.param_shrinkage_range",
      effectKey: "blocks.model.pca_lda.param_shrinkage_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.pca_lda.use_nir" },
    { modality: "IR", textKey: "blocks.model.pca_lda.use_ir" },
    { modality: "Raman", textKey: "blocks.model.pca_lda.use_raman" },
  ],
  limits: [
    "blocks.model.pca_lda.limit_fitted",
    "blocks.model.pca_lda.limit_unsupervised",
    "blocks.model.pca_lda.limit_collinearity",
    "blocks.model.pca_lda.limit_imbalance",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default pcaLdaLearn;
