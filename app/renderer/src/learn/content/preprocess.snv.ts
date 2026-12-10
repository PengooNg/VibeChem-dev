// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.snv.ts — SNV Learn pilot (TASKS.md T4.10c).
// Matches docs/METHODS.md#snv and SNV.references.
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
      tex: String.raw`z_{i,j} = \frac{x_{i,j} - \bar{x}_i}{s_i}`,
      display: true,
      symbols: [
        { symbol: String.raw`z_{i,j}`, meaningKey: "blocks.preprocess.snv.sym.z_ij" },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.snv.sym.x_ij" },
        { symbol: String.raw`\bar{x}_i`, meaningKey: "blocks.preprocess.snv.sym.x_bar" },
        { symbol: String.raw`s_i`, meaningKey: "blocks.preprocess.snv.sym.s_i" },
      ],
    },
    {
      tex: String.raw`\bar{x}_i = \frac{1}{p}\sum_{j=1}^{p} x_{i,j}, \quad s_i = \sqrt{\frac{1}{p - \mathrm{ddof}}\sum_{j=1}^{p}(x_{i,j} - \bar{x}_i)^2}`,
      display: true,
      symbols: [
        { symbol: String.raw`p`, meaningKey: "blocks.preprocess.snv.sym.p" },
        { symbol: String.raw`\mathrm{ddof}`, meaningKey: "blocks.preprocess.snv.sym.ddof" },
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
    {
      modality: "IR",
      textKey: "blocks.preprocess.snv.use_ir",
    },
    {
      modality: "Raman",
      textKey: "blocks.preprocess.snv.use_raman",
    },
  ],
  limits: [
    "blocks.preprocess.snv.limit_flat",
    "blocks.preprocess.snv.limit_noise",
    "blocks.preprocess.snv.limit_curved",
    "blocks.preprocess.snv.limit_intensity",
  ],
  refs: ["barnes1989snv"],
};

export default snvLearn;
