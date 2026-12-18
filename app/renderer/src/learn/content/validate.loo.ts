// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.loo.ts — Leave-one-out CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateLooLearn: LearnContent = {
  blockId: "validate.loo",
  intro: {
    summaryKey: "blocks.validate.loo.summary",
    overviewKey: "blocks.validate.loo.overview",
    intuitionKey: "blocks.validate.loo.intuition",
    popoverUseKey: "blocks.validate.loo.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathcal{V}_i = \{i\}, \qquad \mathcal{T}_i = \{1, \dots, n\} \setminus \{i\}, \qquad i = 1, \dots, n`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathcal{V}_i`,
          meaningKey: "blocks.validate.loo.sym.V_i",
        },
        {
          symbol: String.raw`\mathcal{T}_i`,
          meaningKey: "blocks.validate.loo.sym.T_i",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.validate.loo.sym.n",
        },
      ],
    },
  ],
  params: [],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.loo.use_nir" },
    { modality: "IR", textKey: "blocks.validate.loo.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.loo.use_raman" },
  ],
  limits: [
    "blocks.validate.loo.limit_optimistic",
    "blocks.validate.loo.limit_cost",
    "blocks.validate.loo.limit_fold_variance",
  ],
  refs: ["stone1974cv", "pedregosa2011sklearn"],
};

export default validateLooLearn;
