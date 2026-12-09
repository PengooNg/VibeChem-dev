// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.pls.ts — PLS regression Learn pilot (TASKS.md T4.10c).
// Matches docs/METHODS.md#pls, #pls-lv-sweep, #simpls, #vip and PLS.references.
import type { LearnContent } from "../types";

const plsLearn: LearnContent = {
  blockId: "model.pls",
  intro: {
    summaryKey: "blocks.model.pls.summary",
    overviewKey: "blocks.model.pls.overview",
    intuitionKey: "blocks.model.pls.intuition",
    popoverUseKey: "blocks.model.pls.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{X}_0 = \mathbf{X} - \bar{\mathbf{x}}, \quad \mathbf{T} = \mathbf{X}_0 \mathbf{R}, \quad \hat{\mathbf{Y}} = \bar{\mathbf{y}} + (\mathbf{X} - \bar{\mathbf{x}})\mathbf{B}, \quad \mathbf{B} = \mathbf{R}\mathbf{Q}^\top`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{X}, \mathbf{X}_0, \bar{\mathbf{x}}`,
          meaningKey: "blocks.model.pls.sym.X",
        },
        {
          symbol: String.raw`\mathbf{Y}, \bar{\mathbf{y}}, \hat{\mathbf{Y}}`,
          meaningKey: "blocks.model.pls.sym.Y",
        },
        { symbol: String.raw`\mathbf{T}`, meaningKey: "blocks.model.pls.sym.T" },
        { symbol: String.raw`\mathbf{R}`, meaningKey: "blocks.model.pls.sym.R" },
        { symbol: String.raw`\mathbf{Q}`, meaningKey: "blocks.model.pls.sym.Q" },
        { symbol: String.raw`\mathbf{B}`, meaningKey: "blocks.model.pls.sym.B" },
      ],
    },
    {
      tex: String.raw`\mathbf{t}_a = \mathbf{X}_a \mathbf{w}_a, \quad \mathbf{p}_a = \frac{\mathbf{X}_a^\top \mathbf{t}_a}{\mathbf{t}_a^\top \mathbf{t}_a}, \quad \mathbf{q}_a = \frac{\mathbf{Y}_a^\top \mathbf{t}_a}{\mathbf{t}_a^\top \mathbf{t}_a}, \quad \mathbf{R} = \mathbf{W}(\mathbf{P}^\top \mathbf{W})^{-1}`,
      display: true,
      symbols: [
        { symbol: String.raw`a = 1, \dots, A`, meaningKey: "blocks.model.pls.sym.a" },
        {
          symbol: String.raw`\mathbf{X}_a, \mathbf{Y}_a`,
          meaningKey: "blocks.model.pls.sym.Xa_Ya",
        },
        { symbol: String.raw`\mathbf{w}_a, \mathbf{W}`, meaningKey: "blocks.model.pls.sym.W" },
        { symbol: String.raw`\mathbf{t}_a`, meaningKey: "blocks.model.pls.sym.t_a" },
        { symbol: String.raw`\mathbf{p}_a, \mathbf{P}`, meaningKey: "blocks.model.pls.sym.P" },
        { symbol: String.raw`\mathbf{q}_a`, meaningKey: "blocks.model.pls.sym.q_a" },
      ],
    },
    {
      tex: String.raw`\mathrm{VIP}_j = \sqrt{\frac{p \sum_{a=1}^{A} \mathrm{SS}_a \left(w_{j,a} / \|\mathbf{w}_a\|\right)^2}{\sum_{a=1}^{A} \mathrm{SS}_a}}, \quad \mathrm{SS}_a = (\mathbf{t}_a^\top \mathbf{t}_a)\sum_{m=1}^{k} q_{m,a}^2`,
      display: true,
      symbols: [
        { symbol: String.raw`\mathrm{VIP}_j`, meaningKey: "blocks.model.pls.sym.vip" },
        { symbol: String.raw`\mathrm{SS}_a`, meaningKey: "blocks.model.pls.sym.ss_a" },
        { symbol: String.raw`p, k`, meaningKey: "blocks.model.pls.sym.p_k" },
        { symbol: String.raw`w_{j,a}, q_{m,a}`, meaningKey: "blocks.model.pls.sym.w_q_elem" },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.model.pls.params.n_components",
      defaultText: "20",
      rangeKey: "blocks.model.pls.param_n_components_range",
      unitKey: "blocks.model.pls.param_n_components_unit",
      effectKey: "blocks.model.pls.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.model.pls.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.model.pls.param_n_components_mode_range",
      effectKey: "blocks.model.pls.param_n_components_mode_effect",
    },
    {
      paramId: "scale",
      labelKey: "blocks.model.pls.params.scale",
      defaultText: "false",
      rangeKey: "blocks.model.pls.param_scale_range",
      effectKey: "blocks.model.pls.param_scale_effect",
    },
    {
      paramId: "algorithm",
      labelKey: "blocks.model.pls.params.algorithm",
      defaultText: "nipals",
      rangeKey: "blocks.model.pls.param_algorithm_range",
      effectKey: "blocks.model.pls.param_algorithm_effect",
    },
  ],
  uses: [
    {
      modality: "NIR",
      textKey: "blocks.model.pls.use_nir",
    },
    {
      modality: "IR",
      textKey: "blocks.model.pls.use_ir",
    },
    {
      modality: "Raman",
      textKey: "blocks.model.pls.use_raman",
    },
  ],
  limits: [
    "blocks.model.pls.limit_fitted",
    "blocks.model.pls.limit_overfit",
    "blocks.model.pls.limit_linear",
    "blocks.model.pls.limit_pls2_simpls",
  ],
  refs: [
    "wold1984collinearity",
    "geladi1986pls",
    "hoskuldsson1988",
    "wold2001pls",
    "mevik2007pls",
    "dejong1993simpls",
    "wold1993vip",
    "pedregosa2011sklearn",
  ],
};

export default plsLearn;
