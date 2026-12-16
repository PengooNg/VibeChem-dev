// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.msc.ts — MSC Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#msc and MSC.references.
import type { LearnContent } from "../types";

const mscLearn: LearnContent = {
  blockId: "preprocess.msc",
  intro: {
    summaryKey: "blocks.preprocess.msc.summary",
    overviewKey: "blocks.preprocess.msc.overview",
    intuitionKey: "blocks.preprocess.msc.intuition",
    popoverUseKey: "blocks.preprocess.msc.popover_use",
  },
  math: [
    {
      tex: String.raw`x_i = a_i + b_i\, m + e_i, \qquad \tilde{x}_i = \frac{x_i - a_i}{b_i}`,
      display: true,
      symbols: [
        { symbol: String.raw`x_i`, meaningKey: "blocks.preprocess.msc.sym.x_i" },
        { symbol: String.raw`m`, meaningKey: "blocks.preprocess.msc.sym.m" },
        { symbol: String.raw`a_i`, meaningKey: "blocks.preprocess.msc.sym.a_i" },
        { symbol: String.raw`b_i`, meaningKey: "blocks.preprocess.msc.sym.b_i" },
        { symbol: String.raw`\tilde{x}_i`, meaningKey: "blocks.preprocess.msc.sym.x_tilde" },
      ],
    },
  ],
  params: [],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.msc.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.msc.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.msc.use_raman" },
  ],
  limits: [
    "blocks.preprocess.msc.limit_fitted",
    "blocks.preprocess.msc.limit_slope",
    "blocks.preprocess.msc.limit_curved",
  ],
  refs: ["geladi1985msc"],
};

export default mscLearn;
