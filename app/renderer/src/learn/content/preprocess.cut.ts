// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.cut.ts — Range cut Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#cut and Cut.references.
import type { LearnContent } from "../types";

const cutLearn: LearnContent = {
  blockId: "preprocess.cut",
  intro: {
    summaryKey: "blocks.preprocess.cut.summary",
    overviewKey: "blocks.preprocess.cut.overview",
    intuitionKey: "blocks.preprocess.cut.intuition",
    popoverUseKey: "blocks.preprocess.cut.popover_use",
  },
  math: [
    {
      tex: String.raw`J_{\mathrm{keep}} = \left\{\, j \in \{1, \dots, p\} : \exists\, r,\; \mathrm{lo}_r \le \lambda_j \le \mathrm{hi}_r \,\right\}`,
      display: true,
      symbols: [
        { symbol: String.raw`J_{\mathrm{keep}}`, meaningKey: "blocks.preprocess.cut.sym.J_keep" },
        { symbol: String.raw`\lambda_j`, meaningKey: "blocks.preprocess.cut.sym.lambda_j" },
        {
          symbol: String.raw`\mathrm{lo}_r, \mathrm{hi}_r`,
          meaningKey: "blocks.preprocess.cut.sym.bounds",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "ranges",
      labelKey: "blocks.preprocess.cut.params.ranges",
      defaultText: "[[-1e9, 1e9]]",
      effectKey: "blocks.preprocess.cut.param_ranges_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.cut.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.cut.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.cut.use_raman" },
  ],
  limits: [
    "blocks.preprocess.cut.limit_empty",
    "blocks.preprocess.cut.limit_gap_derivative",
    "blocks.preprocess.cut.limit_order",
  ],
  refs: [],
};

export default cutLearn;
