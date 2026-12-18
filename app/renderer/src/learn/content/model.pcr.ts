// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.pcr.ts — Principal Component Regression Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#pcr and the block's references metadata.
import type { LearnContent } from "../types";

const pcrLearn: LearnContent = {
  blockId: "model.pcr",
  intro: {
    summaryKey: "blocks.model.pcr.summary",
    overviewKey: "blocks.model.pcr.overview",
    intuitionKey: "blocks.model.pcr.intuition",
    popoverUseKey: "blocks.model.pcr.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{X}_0 = \mathbf{U}\mathbf{S}\mathbf{V}^{\top}, \quad \mathbf{V}_A = \mathbf{V}_{:,1:A}, \quad \mathbf{T} = \mathbf{X}_0\mathbf{V}_A, \quad \mathbf{q}_a = \frac{\mathbf{Y}_0^{\top}\mathbf{t}_a}{\mathbf{t}_a^{\top}\mathbf{t}_a}, \quad \mathbf{B} = \mathbf{V}_A\mathbf{Q}^{\top}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.pcr.sym.X0",
        },
        {
          symbol: String.raw`\mathbf{U}`,
          meaningKey: "blocks.model.pcr.sym.U",
        },
        {
          symbol: String.raw`\mathbf{S}`,
          meaningKey: "blocks.model.pcr.sym.S",
        },
        {
          symbol: String.raw`\mathbf{V}`,
          meaningKey: "blocks.model.pcr.sym.V",
        },
        {
          symbol: String.raw`\mathbf{V}_A`,
          meaningKey: "blocks.model.pcr.sym.V_A",
        },
        {
          symbol: String.raw`A`,
          meaningKey: "blocks.model.pcr.sym.A",
        },
        {
          symbol: String.raw`\mathbf{T}`,
          meaningKey: "blocks.model.pcr.sym.T",
        },
        {
          symbol: String.raw`\mathbf{t}_a`,
          meaningKey: "blocks.model.pcr.sym.t_a",
        },
        {
          symbol: String.raw`\mathbf{Y}_0`,
          meaningKey: "blocks.model.pcr.sym.Y0",
        },
        {
          symbol: String.raw`\mathbf{q}_a`,
          meaningKey: "blocks.model.pcr.sym.q_a",
        },
        {
          symbol: String.raw`a`,
          meaningKey: "blocks.model.pcr.sym.a",
        },
        {
          symbol: String.raw`\mathbf{Q}`,
          meaningKey: "blocks.model.pcr.sym.Q",
        },
        {
          symbol: String.raw`\mathbf{B}`,
          meaningKey: "blocks.model.pcr.sym.B",
        },
      ],
    },
    {
      tex: String.raw`\hat{\mathbf{Y}} = \bar{\mathbf{y}} + (\mathbf{X} - \bar{\mathbf{x}})\mathbf{B}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\hat{\mathbf{Y}}`,
          meaningKey: "blocks.model.pcr.sym.Yhat",
        },
        {
          symbol: String.raw`\bar{\mathbf{y}}`,
          meaningKey: "blocks.model.pcr.sym.ybar",
        },
        {
          symbol: String.raw`\mathbf{X}`,
          meaningKey: "blocks.model.pcr.sym.X",
        },
        {
          symbol: String.raw`\bar{\mathbf{x}}`,
          meaningKey: "blocks.model.pcr.sym.xbar",
        },
        {
          symbol: String.raw`\mathbf{B}`,
          meaningKey: "blocks.model.pcr.sym.B",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.model.pcr.params.n_components",
      defaultText: "20",
      rangeKey: "blocks.model.pcr.param_n_components_range",
      effectKey: "blocks.model.pcr.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.model.pcr.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.model.pcr.param_n_components_mode_range",
      effectKey: "blocks.model.pcr.param_n_components_mode_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.pcr.use_nir" },
    { modality: "IR", textKey: "blocks.model.pcr.use_ir" },
    { modality: "Raman", textKey: "blocks.model.pcr.use_raman" },
  ],
  limits: [
    "blocks.model.pcr.limit_unsupervised",
    "blocks.model.pcr.limit_fitted",
    "blocks.model.pcr.limit_scaling",
    "blocks.model.pcr.limit_rank",
  ],
  refs: ["massy1965pcr", "martens1989", "mevik2007pls", "pedregosa2011sklearn"],
};

export default pcrLearn;
