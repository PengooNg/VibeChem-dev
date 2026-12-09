// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.snv.ts — SNV Learn content (framework entry; expanded
// and reviewed with Quan in T4.10c). Matches docs/METHODS.md#snv and SNV.references.
import type { LearnContent } from "../types";

const snvLearn: LearnContent = {
  blockId: "preprocess.snv",
  intro: {
    summaryKey: "blocks.preprocess.snv.summary",
    overviewKey: "blocks.preprocess.snv.overview",
    intuitionKey: "blocks.preprocess.snv.intuition",
    popoverUseKey: "blocks.preprocess.snv.popover_use",
  },
  math: [
    {
      tex: String.raw`x_{i,j}^{\text{SNV}} = \frac{x_{i,j} - \bar{x}_i}{s_i}`,
      display: true,
      symbols: [
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.snv.sym.x_ij" },
        { symbol: String.raw`\bar{x}_i`, meaningKey: "blocks.preprocess.snv.sym.x_bar" },
        { symbol: String.raw`s_i`, meaningKey: "blocks.preprocess.snv.sym.s_i" },
      ],
    },
  ],
  params: [
    {
      paramId: "ddof",
      labelKey: "blocks.preprocess.snv.params.ddof",
      defaultText: "1",
      rangeKey: "blocks.preprocess.snv.param_ddof_range",
      effectKey: "blocks.preprocess.snv.param_ddof_effect",
    },
  ],
  uses: [
    {
      modality: "NIR",
      textKey: "blocks.preprocess.snv.use_nir",
    },
  ],
  limits: ["blocks.preprocess.snv.limit_flat", "blocks.preprocess.snv.limit_noise"],
  refs: ["barnes1989snv"],
};

export default snvLearn;
