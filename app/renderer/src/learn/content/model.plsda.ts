// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.plsda.ts — PLS-DA Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#plsda and the block's references metadata.
import type { LearnContent } from "../types";

const plsdaLearn: LearnContent = {
  blockId: "model.plsda",
  intro: {
    summaryKey: "blocks.model.plsda.summary",
    overviewKey: "blocks.model.plsda.overview",
    intuitionKey: "blocks.model.plsda.intuition",
    popoverUseKey: "blocks.model.plsda.popover_use",
  },
  math: [
    {
      tex: String.raw`y_{ig} = [c_i = g], \qquad \hat{\mathbf{Y}} = \bar{\mathbf{y}} + (\mathbf{X} - \bar{\mathbf{x}})\mathbf{B}_{\mathrm{PLS}}, \qquad \hat{c}_i = \arg\max_{g} \hat{y}_{ig}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`y_{ig}`,
          meaningKey: "blocks.model.plsda.sym.y_ig",
        },
        {
          symbol: String.raw`[c_i = g]`,
          meaningKey: "blocks.model.plsda.sym.indicator",
        },
        {
          symbol: String.raw`c_i`,
          meaningKey: "blocks.model.plsda.sym.c_i",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.plsda.sym.g",
        },
        {
          symbol: String.raw`\hat{\mathbf{Y}}`,
          meaningKey: "blocks.model.plsda.sym.Yhat",
        },
        {
          symbol: String.raw`\bar{\mathbf{y}}`,
          meaningKey: "blocks.model.plsda.sym.ybar",
        },
        {
          symbol: String.raw`\mathbf{X}`,
          meaningKey: "blocks.model.plsda.sym.X",
        },
        {
          symbol: String.raw`\bar{\mathbf{x}}`,
          meaningKey: "blocks.model.plsda.sym.xbar",
        },
        {
          symbol: String.raw`\mathbf{B}_{\mathrm{PLS}}`,
          meaningKey: "blocks.model.plsda.sym.B_PLS",
        },
        {
          symbol: String.raw`\hat{c}_i`,
          meaningKey: "blocks.model.plsda.sym.c_hat_i",
        },
        {
          symbol: String.raw`\hat{y}_{ig}`,
          meaningKey: "blocks.model.plsda.sym.yhat_ig",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.model.plsda.params.n_components",
      defaultText: "20",
      rangeKey: "blocks.model.plsda.param_n_components_range",
      effectKey: "blocks.model.plsda.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.model.plsda.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.model.plsda.param_n_components_mode_range",
      effectKey: "blocks.model.plsda.param_n_components_mode_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.plsda.use_nir" },
    { modality: "IR", textKey: "blocks.model.plsda.use_ir" },
    { modality: "Raman", textKey: "blocks.model.plsda.use_raman" },
  ],
  limits: [
    "blocks.model.plsda.limit_fitted",
    "blocks.model.plsda.limit_dummy_coding",
    "blocks.model.plsda.limit_missing_class",
    "blocks.model.plsda.limit_linear",
  ],
  refs: ["barker2003plsda", "ballabio2013plsda", "pedregosa2011sklearn"],
};

export default plsdaLearn;
