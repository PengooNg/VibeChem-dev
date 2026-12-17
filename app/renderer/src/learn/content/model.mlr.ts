// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.mlr.ts — Multiple Linear Regression Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#mlr and the block's references metadata.
import type { LearnContent } from "../types";

const mlrLearn: LearnContent = {
  blockId: "model.mlr",
  intro: {
    summaryKey: "blocks.model.mlr.summary",
    overviewKey: "blocks.model.mlr.overview",
    intuitionKey: "blocks.model.mlr.intuition",
    popoverUseKey: "blocks.model.mlr.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{B} = (\mathbf{X}_0^{\top}\mathbf{X}_0)^{-1}\mathbf{X}_0^{\top}\mathbf{Y}_0, \qquad \hat{\mathbf{y}} = \bar{\mathbf{y}} + (\mathbf{x} - \bar{\mathbf{x}})\mathbf{B}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{B}`,
          meaningKey: "blocks.model.mlr.sym.B",
        },
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.mlr.sym.X0",
        },
        {
          symbol: String.raw`\mathbf{Y}_0`,
          meaningKey: "blocks.model.mlr.sym.Y0",
        },
        {
          symbol: String.raw`\hat{\mathbf{y}}`,
          meaningKey: "blocks.model.mlr.sym.yhat",
        },
        {
          symbol: String.raw`\bar{\mathbf{y}}`,
          meaningKey: "blocks.model.mlr.sym.ybar",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.mlr.sym.x",
        },
        {
          symbol: String.raw`\bar{\mathbf{x}}`,
          meaningKey: "blocks.model.mlr.sym.xbar",
        },
      ],
    },
    {
      tex: String.raw`\mathbf{X}_0 = \mathbf{U}\mathbf{S}\mathbf{V}^{\top}, \qquad \mathbf{B} = \mathbf{V}\mathbf{S}^{-1}\mathbf{U}^{\top}\mathbf{Y}_0, \qquad \operatorname{rank}(\mathbf{X}_0) = r = p`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.mlr.sym.X0",
        },
        {
          symbol: String.raw`\mathbf{U}`,
          meaningKey: "blocks.model.mlr.sym.U",
        },
        {
          symbol: String.raw`\mathbf{S}`,
          meaningKey: "blocks.model.mlr.sym.S",
        },
        {
          symbol: String.raw`\mathbf{V}`,
          meaningKey: "blocks.model.mlr.sym.V",
        },
        {
          symbol: String.raw`\mathbf{B}`,
          meaningKey: "blocks.model.mlr.sym.B",
        },
        {
          symbol: String.raw`\mathbf{Y}_0`,
          meaningKey: "blocks.model.mlr.sym.Y0",
        },
        {
          symbol: String.raw`\operatorname{rank}(\mathbf{X}_0)`,
          meaningKey: "blocks.model.mlr.sym.rank",
        },
        {
          symbol: String.raw`r`,
          meaningKey: "blocks.model.mlr.sym.r",
        },
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.model.mlr.sym.p",
        },
      ],
    },
  ],
  params: [],
  uses: [
    { modality: "NIR", textKey: "blocks.model.mlr.use_nir" },
    { modality: "IR", textKey: "blocks.model.mlr.use_ir" },
    { modality: "General", textKey: "blocks.model.mlr.use_general" },
  ],
  limits: [
    "blocks.model.mlr.limit_underdetermined",
    "blocks.model.mlr.limit_collinearity",
    "blocks.model.mlr.limit_fitted",
    "blocks.model.mlr.limit_linear",
  ],
  refs: ["draper1998regression", "martens1989", "pedregosa2011sklearn"],
};

export default mlrLearn;
