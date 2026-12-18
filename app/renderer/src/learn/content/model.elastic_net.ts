// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.elastic_net.ts — Elastic Net regression Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#elastic-net and the block's references metadata.
import type { LearnContent } from "../types";

const elasticNetLearn: LearnContent = {
  blockId: "model.elastic_net",
  intro: {
    summaryKey: "blocks.model.elastic_net.summary",
    overviewKey: "blocks.model.elastic_net.overview",
    intuitionKey: "blocks.model.elastic_net.intuition",
    popoverUseKey: "blocks.model.elastic_net.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{b} = \arg\min_{\mathbf{b}} \frac{1}{2n}\left\|\mathbf{y}_0 - \mathbf{X}_0\mathbf{b}\right\|_2^2 + \alpha\rho\left\|\mathbf{b}\right\|_1 + \frac{\alpha(1-\rho)}{2}\left\|\mathbf{b}\right\|_2^2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{b}`,
          meaningKey: "blocks.model.elastic_net.sym.b",
        },
        {
          symbol: String.raw`\mathbf{y}_0`,
          meaningKey: "blocks.model.elastic_net.sym.y0",
        },
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.model.elastic_net.sym.X0",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.model.elastic_net.sym.n",
        },
        {
          symbol: String.raw`\alpha`,
          meaningKey: "blocks.model.elastic_net.sym.alpha",
        },
        {
          symbol: String.raw`\rho`,
          meaningKey: "blocks.model.elastic_net.sym.rho",
        },
      ],
    },
    {
      tex: String.raw`\frac{\mathbf{X}_0^{\top}\mathbf{X}_0}{n} = c\mathbf{I}, \quad z_j = \frac{(\mathbf{X}_0^{\top}\mathbf{y}_0)_j}{n}, \quad b_j = \frac{S(z_j, \alpha\rho)}{c + \alpha(1-\rho)}, \quad S(z, \tau) = \operatorname{sign}(z)\max(|z| - \tau, 0)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`c`,
          meaningKey: "blocks.model.elastic_net.sym.c",
        },
        {
          symbol: String.raw`\mathbf{I}`,
          meaningKey: "blocks.model.elastic_net.sym.I",
        },
        {
          symbol: String.raw`j`,
          meaningKey: "blocks.model.elastic_net.sym.j",
        },
        {
          symbol: String.raw`z_j`,
          meaningKey: "blocks.model.elastic_net.sym.z",
        },
        {
          symbol: String.raw`b_j`,
          meaningKey: "blocks.model.elastic_net.sym.b_j",
        },
        {
          symbol: String.raw`S(z, \tau)`,
          meaningKey: "blocks.model.elastic_net.sym.S",
        },
        {
          symbol: String.raw`\tau`,
          meaningKey: "blocks.model.elastic_net.sym.tau",
        },
      ],
    },
    {
      tex: String.raw`\hat{y} = \bar{y} + (\mathbf{x} - \bar{\mathbf{x}})^{\top}\mathbf{b}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\hat{y}`,
          meaningKey: "blocks.model.elastic_net.sym.yhat",
        },
        {
          symbol: String.raw`\bar{y}`,
          meaningKey: "blocks.model.elastic_net.sym.ybar",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.elastic_net.sym.x",
        },
        {
          symbol: String.raw`\bar{\mathbf{x}}`,
          meaningKey: "blocks.model.elastic_net.sym.xbar",
        },
        {
          symbol: String.raw`\mathbf{b}`,
          meaningKey: "blocks.model.elastic_net.sym.b",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "alpha",
      labelKey: "blocks.model.elastic_net.params.alpha",
      defaultText: "0.001",
      rangeKey: "blocks.model.elastic_net.param_alpha_range",
      effectKey: "blocks.model.elastic_net.param_alpha_effect",
    },
    {
      paramId: "l1_ratio",
      labelKey: "blocks.model.elastic_net.params.l1_ratio",
      defaultText: "0.5",
      rangeKey: "blocks.model.elastic_net.param_l1_ratio_range",
      effectKey: "blocks.model.elastic_net.param_l1_ratio_effect",
    },
    {
      paramId: "max_iter",
      labelKey: "blocks.model.elastic_net.params.max_iter",
      defaultText: "10000",
      rangeKey: "blocks.model.elastic_net.param_max_iter_range",
      effectKey: "blocks.model.elastic_net.param_max_iter_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.elastic_net.use_nir" },
    { modality: "IR", textKey: "blocks.model.elastic_net.use_ir" },
    { modality: "Raman", textKey: "blocks.model.elastic_net.use_raman" },
  ],
  limits: [
    "blocks.model.elastic_net.limit_fitted",
    "blocks.model.elastic_net.limit_scaling",
    "blocks.model.elastic_net.limit_collinearity",
    "blocks.model.elastic_net.limit_linear",
  ],
  refs: ["zou2005elasticnet", "pedregosa2011sklearn"],
};

export default elasticNetLearn;
