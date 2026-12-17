// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.ridge.ts — Ridge regression Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#ridge and the block's references metadata.
import type { LearnContent } from "../types";

const ridgeLearn: LearnContent = {
  blockId: "model.ridge",
  intro: {
    summaryKey: "blocks.model.ridge.summary",
    overviewKey: "blocks.model.ridge.overview",
    intuitionKey: "blocks.model.ridge.intuition",
    popoverUseKey: "blocks.model.ridge.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{B} = \arg\min_{\mathbf{B}} \left\|\mathbf{Y}_0 - \mathbf{X}_0\mathbf{B}\right\|_F^2 + \alpha\left\|\mathbf{B}\right\|_F^2 = (\mathbf{X}_0^{\top}\mathbf{X}_0 + \alpha\mathbf{I})^{-1}\mathbf{X}_0^{\top}\mathbf{Y}_0`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{B}`,
          meaningKey: "blocks.model.ridge.sym.B",
        },
        {
          symbol: String.raw`\mathbf{Y}_0`,
          meaningKey: "blocks.model.ridge.sym.Y0",
        },
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.ridge.sym.X0",
        },
        {
          symbol: String.raw`\|\cdot\|_F`,
          meaningKey: "blocks.model.ridge.sym.normF",
        },
        {
          symbol: String.raw`\alpha`,
          meaningKey: "blocks.model.ridge.sym.alpha",
        },
        {
          symbol: String.raw`\mathbf{I}`,
          meaningKey: "blocks.model.ridge.sym.I",
        },
      ],
    },
    {
      tex: String.raw`\hat{\mathbf{Y}} = \bar{\mathbf{y}} + (\mathbf{X} - \bar{\mathbf{x}})\mathbf{B}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\hat{\mathbf{Y}}`,
          meaningKey: "blocks.model.ridge.sym.Yhat",
        },
        {
          symbol: String.raw`\bar{\mathbf{y}}`,
          meaningKey: "blocks.model.ridge.sym.ybar",
        },
        {
          symbol: String.raw`\mathbf{X}`,
          meaningKey: "blocks.model.ridge.sym.X",
        },
        {
          symbol: String.raw`\bar{\mathbf{x}}`,
          meaningKey: "blocks.model.ridge.sym.xbar",
        },
        {
          symbol: String.raw`\mathbf{B}`,
          meaningKey: "blocks.model.ridge.sym.B",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "alpha",
      labelKey: "blocks.model.ridge.params.alpha",
      defaultText: "0.001",
      rangeKey: "blocks.model.ridge.param_alpha_range",
      effectKey: "blocks.model.ridge.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.ridge.use_nir" },
    { modality: "IR", textKey: "blocks.model.ridge.use_ir" },
    { modality: "Raman", textKey: "blocks.model.ridge.use_raman" },
  ],
  limits: [
    "blocks.model.ridge.limit_fitted",
    "blocks.model.ridge.limit_scaling",
    "blocks.model.ridge.limit_collinearity",
    "blocks.model.ridge.limit_linear",
  ],
  refs: ["hoerl1970ridge", "pedregosa2011sklearn"],
};

export default ridgeLearn;
