// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.lda.ts — Linear Discriminant Analysis Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#classifiers and the block's references metadata.
import type { LearnContent } from "../types";

const ldaLearn: LearnContent = {
  blockId: "model.lda",
  intro: {
    summaryKey: "blocks.model.lda.summary",
    overviewKey: "blocks.model.lda.overview",
    intuitionKey: "blocks.model.lda.intuition",
    popoverUseKey: "blocks.model.lda.popover_use",
  },
  math: [
    {
      tex: String.raw`\delta_g(\mathbf{x}) = \mathbf{x}^{\top}\boldsymbol{\Sigma}^{-1}\boldsymbol{\mu}_g - \frac{1}{2}\boldsymbol{\mu}_g^{\top}\boldsymbol{\Sigma}^{-1}\boldsymbol{\mu}_g + \log \pi_g, \qquad \hat{c} = \arg\max_{g} \delta_g(\mathbf{x})`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\delta_g(\mathbf{x})`,
          meaningKey: "blocks.model.lda.sym.delta_g",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.lda.sym.x",
        },
        {
          symbol: String.raw`\boldsymbol{\Sigma}`,
          meaningKey: "blocks.model.lda.sym.Sigma",
        },
        {
          symbol: String.raw`\boldsymbol{\mu}_g`,
          meaningKey: "blocks.model.lda.sym.mu_g",
        },
        {
          symbol: String.raw`\pi_g`,
          meaningKey: "blocks.model.lda.sym.pi_g",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.lda.sym.g",
        },
        {
          symbol: String.raw`\hat{c}`,
          meaningKey: "blocks.model.lda.sym.c_hat",
        },
      ],
    },
    {
      tex: String.raw`\boldsymbol{\Sigma} = \frac{1}{n - G}\sum_{g=1}^{G}\sum_{i:\, y_i = g}(\mathbf{x}_i - \boldsymbol{\mu}_g)(\mathbf{x}_i - \boldsymbol{\mu}_g)^{\top}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\boldsymbol{\Sigma}`,
          meaningKey: "blocks.model.lda.sym.Sigma",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.model.lda.sym.n",
        },
        {
          symbol: String.raw`G`,
          meaningKey: "blocks.model.lda.sym.G",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.lda.sym.g",
        },
        {
          symbol: String.raw`y_i`,
          meaningKey: "blocks.model.lda.sym.y_i",
        },
        {
          symbol: String.raw`\mathbf{x}_i`,
          meaningKey: "blocks.model.lda.sym.x_i",
        },
        {
          symbol: String.raw`\boldsymbol{\mu}_g`,
          meaningKey: "blocks.model.lda.sym.mu_g",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "solver",
      labelKey: "blocks.model.lda.params.solver",
      defaultText: "svd",
      rangeKey: "blocks.model.lda.param_solver_range",
      effectKey: "blocks.model.lda.param_solver_effect",
    },
    {
      paramId: "shrinkage",
      labelKey: "blocks.model.lda.params.shrinkage",
      defaultText: "none",
      rangeKey: "blocks.model.lda.param_shrinkage_range",
      effectKey: "blocks.model.lda.param_shrinkage_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.lda.use_nir" },
    { modality: "IR", textKey: "blocks.model.lda.use_ir" },
    { modality: "Raman", textKey: "blocks.model.lda.use_raman" },
  ],
  limits: [
    "blocks.model.lda.limit_fitted",
    "blocks.model.lda.limit_collinearity",
    "blocks.model.lda.limit_linearity",
    "blocks.model.lda.limit_imbalance",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default ldaLearn;
