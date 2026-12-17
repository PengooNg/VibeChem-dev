// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.lasso.ts — Lasso regression Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#lasso and the block's references metadata.
import type { LearnContent } from "../types";

const lassoLearn: LearnContent = {
  blockId: "model.lasso",
  intro: {
    summaryKey: "blocks.model.lasso.summary",
    overviewKey: "blocks.model.lasso.overview",
    intuitionKey: "blocks.model.lasso.intuition",
    popoverUseKey: "blocks.model.lasso.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{b} = \arg\min_{\mathbf{b}} \frac{1}{2n}\left\|\mathbf{y}_0 - \mathbf{X}_0\mathbf{b}\right\|_2^2 + \alpha\left\|\mathbf{b}\right\|_1, \qquad \hat{y} = \bar{y} + (\mathbf{x} - \bar{\mathbf{x}})^{\top}\mathbf{b}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{b}`,
          meaningKey: "blocks.model.lasso.sym.b",
        },
        {
          symbol: String.raw`\mathbf{y}_0`,
          meaningKey: "blocks.model.lasso.sym.y0",
        },
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.lasso.sym.X0",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.model.lasso.sym.n",
        },
        {
          symbol: String.raw`\alpha`,
          meaningKey: "blocks.model.lasso.sym.alpha",
        },
        {
          symbol: String.raw`\hat{y}`,
          meaningKey: "blocks.model.lasso.sym.yhat",
        },
        {
          symbol: String.raw`\bar{y}`,
          meaningKey: "blocks.model.lasso.sym.ybar",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.lasso.sym.x",
        },
        {
          symbol: String.raw`\bar{\mathbf{x}}`,
          meaningKey: "blocks.model.lasso.sym.xbar",
        },
      ],
    },
    {
      tex: String.raw`\frac{\mathbf{X}_0^{\top}\mathbf{X}_0}{n} = c\mathbf{I}, \quad z_j = \frac{(\mathbf{X}_0^{\top}\mathbf{y}_0)_j}{n}, \quad b_j = \frac{S(z_j, \alpha)}{c}, \quad S(z, \tau) = \operatorname{sign}(z)\max(|z| - \tau, 0)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`c`,
          meaningKey: "blocks.model.lasso.sym.c",
        },
        {
          symbol: String.raw`\mathbf{I}`,
          meaningKey: "blocks.model.lasso.sym.I",
        },
        {
          symbol: String.raw`j`,
          meaningKey: "blocks.model.lasso.sym.j",
        },
        {
          symbol: String.raw`z_j`,
          meaningKey: "blocks.model.lasso.sym.z",
        },
        {
          symbol: String.raw`b_j`,
          meaningKey: "blocks.model.lasso.sym.b_j",
        },
        {
          symbol: String.raw`S(z, \tau)`,
          meaningKey: "blocks.model.lasso.sym.S",
        },
        {
          symbol: String.raw`\tau`,
          meaningKey: "blocks.model.lasso.sym.tau",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "alpha",
      labelKey: "blocks.model.lasso.params.alpha",
      defaultText: "0.001",
      rangeKey: "blocks.model.lasso.param_alpha_range",
      effectKey: "blocks.model.lasso.param_alpha_effect",
    },
    {
      paramId: "max_iter",
      labelKey: "blocks.model.lasso.params.max_iter",
      defaultText: "10000",
      rangeKey: "blocks.model.lasso.param_max_iter_range",
      effectKey: "blocks.model.lasso.param_max_iter_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.lasso.use_nir" },
    { modality: "IR", textKey: "blocks.model.lasso.use_ir" },
    { modality: "Raman", textKey: "blocks.model.lasso.use_raman" },
  ],
  limits: [
    "blocks.model.lasso.limit_fitted",
    "blocks.model.lasso.limit_selection",
    "blocks.model.lasso.limit_scaling",
    "blocks.model.lasso.limit_linear",
  ],
  refs: ["tibshirani1996lasso", "pedregosa2011sklearn"],
};

export default lassoLearn;
