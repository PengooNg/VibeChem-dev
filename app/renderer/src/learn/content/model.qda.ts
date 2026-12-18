// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.qda.ts — Quadratic Discriminant Analysis Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#classifiers and the block's references metadata.
import type { LearnContent } from "../types";

const qdaLearn: LearnContent = {
  blockId: "model.qda",
  intro: {
    summaryKey: "blocks.model.qda.summary",
    overviewKey: "blocks.model.qda.overview",
    intuitionKey: "blocks.model.qda.intuition",
    popoverUseKey: "blocks.model.qda.popover_use",
  },
  math: [
    {
      tex: String.raw`\delta_g(\mathbf{x}) = -\frac{1}{2}\left(\left\|(\mathbf{x} - \boldsymbol{\mu}_g)\mathbf{R}_g \mathbf{S}_g^{-1/2}\right\|_2^2 + \sum_{j=1}^{p} \log S_{g,j}\right) + \log \pi_g`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\delta_g(\mathbf{x})`,
          meaningKey: "blocks.model.qda.sym.delta_g",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.qda.sym.x",
        },
        {
          symbol: String.raw`\boldsymbol{\mu}_g`,
          meaningKey: "blocks.model.qda.sym.mu_g",
        },
        {
          symbol: String.raw`\mathbf{R}_g`,
          meaningKey: "blocks.model.qda.sym.R_g",
        },
        {
          symbol: String.raw`\mathbf{S}_g, S_{g,j}`,
          meaningKey: "blocks.model.qda.sym.S_g",
        },
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.model.qda.sym.p",
        },
        {
          symbol: String.raw`j`,
          meaningKey: "blocks.model.qda.sym.j",
        },
        {
          symbol: String.raw`\pi_g`,
          meaningKey: "blocks.model.qda.sym.pi_g",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.qda.sym.g",
        },
      ],
    },
    {
      tex: String.raw`\hat{c} = \arg\max_{g}\delta_g(\mathbf{x}), \qquad \boldsymbol{\Sigma}_g^{(\lambda)} = (1-\lambda)\boldsymbol{\Sigma}_g + \lambda\mathbf{I}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\hat{c}`,
          meaningKey: "blocks.model.qda.sym.c_hat",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.qda.sym.g",
        },
        {
          symbol: String.raw`\delta_g(\mathbf{x})`,
          meaningKey: "blocks.model.qda.sym.delta_g",
        },
        {
          symbol: String.raw`\boldsymbol{\Sigma}_g^{(\lambda)}`,
          meaningKey: "blocks.model.qda.sym.Sigma_g_lambda",
        },
        {
          symbol: String.raw`\lambda`,
          meaningKey: "blocks.model.qda.sym.lambda",
        },
        {
          symbol: String.raw`\boldsymbol{\Sigma}_g`,
          meaningKey: "blocks.model.qda.sym.Sigma_g",
        },
        {
          symbol: String.raw`\mathbf{I}`,
          meaningKey: "blocks.model.qda.sym.I",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "reg_param",
      labelKey: "blocks.model.qda.params.reg_param",
      defaultText: "0.0",
      rangeKey: "blocks.model.qda.param_reg_param_range",
      effectKey: "blocks.model.qda.param_reg_param_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.qda.use_nir" },
    { modality: "IR", textKey: "blocks.model.qda.use_ir" },
    { modality: "Raman", textKey: "blocks.model.qda.use_raman" },
  ],
  limits: [
    "blocks.model.qda.limit_sample_size",
    "blocks.model.qda.limit_overfit",
    "blocks.model.qda.limit_fitted",
    "blocks.model.qda.limit_imbalance",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default qdaLearn;
