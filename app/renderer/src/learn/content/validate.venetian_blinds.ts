// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.venetian_blinds.ts — Venetian blinds CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateVenetianBlindsLearn: LearnContent = {
  blockId: "validate.venetian_blinds",
  intro: {
    summaryKey: "blocks.validate.venetian_blinds.summary",
    overviewKey: "blocks.validate.venetian_blinds.overview",
    intuitionKey: "blocks.validate.venetian_blinds.intuition",
    popoverUseKey: "blocks.validate.venetian_blinds.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{fold}(i) = i \bmod k, \qquad i = 0, 1, \dots, n - 1`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathrm{fold}(i)`,
          meaningKey: "blocks.validate.venetian_blinds.sym.fold_i",
        },
        {
          symbol: String.raw`i`,
          meaningKey: "blocks.validate.venetian_blinds.sym.i",
        },
        {
          symbol: String.raw`k`,
          meaningKey: "blocks.validate.venetian_blinds.sym.k",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.validate.venetian_blinds.sym.n",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "k",
      labelKey: "blocks.validate.venetian_blinds.params.k",
      defaultText: "5",
      rangeKey: "blocks.validate.venetian_blinds.param_k_range",
      effectKey: "blocks.validate.venetian_blinds.param_k_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.venetian_blinds.use_nir" },
    { modality: "General", textKey: "blocks.validate.venetian_blinds.use_general" },
    { modality: "IR", textKey: "blocks.validate.venetian_blinds.use_ir" },
  ],
  limits: [
    "blocks.validate.venetian_blinds.limit_order",
    "blocks.validate.venetian_blinds.limit_groups",
    "blocks.validate.venetian_blinds.limit_k",
  ],
  refs: ["eigenvector_cv"],
};

export default validateVenetianBlindsLearn;
