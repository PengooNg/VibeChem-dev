// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.detrend.ts — Detrend Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#detrend and Detrend.references.
import type { LearnContent } from "../types";

const detrendLearn: LearnContent = {
  blockId: "preprocess.detrend",
  intro: {
    summaryKey: "blocks.preprocess.detrend.summary",
    overviewKey: "blocks.preprocess.detrend.overview",
    intuitionKey: "blocks.preprocess.detrend.intuition",
    popoverUseKey: "blocks.preprocess.detrend.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_{i,j} = x_{i,j} - \sum_{d=0}^{D} c_{i,d}\, u_j^d, \qquad c_i = \arg\min_{c} \sum_{j=1}^{p} \left(x_{i,j} - \sum_{d=0}^{D} c_d\, u_j^d\right)^2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\tilde{x}_{i,j}`,
          meaningKey: "blocks.preprocess.detrend.sym.x_tilde",
        },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.detrend.sym.x_ij" },
        { symbol: String.raw`u_j`, meaningKey: "blocks.preprocess.detrend.sym.u_j" },
        { symbol: String.raw`D`, meaningKey: "blocks.preprocess.detrend.sym.D" },
        { symbol: String.raw`c_{i,d}`, meaningKey: "blocks.preprocess.detrend.sym.c_id" },
      ],
    },
  ],
  params: [
    {
      paramId: "degree",
      labelKey: "blocks.preprocess.detrend.params.degree",
      defaultText: "2",
      rangeKey: "blocks.preprocess.detrend.param_degree_range",
      effectKey: "blocks.preprocess.detrend.param_degree_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.detrend.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.detrend.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.detrend.use_raman" },
  ],
  limits: [
    "blocks.preprocess.detrend.limit_broad_bands",
    "blocks.preprocess.detrend.limit_degree",
    "blocks.preprocess.detrend.limit_order_with_snv",
  ],
  refs: ["barnes1989snv"],
};

export default detrendLearn;
