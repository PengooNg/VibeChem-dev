// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.kfold.ts — k-fold CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateKfoldLearn: LearnContent = {
  blockId: "validate.kfold",
  intro: {
    summaryKey: "blocks.validate.kfold.summary",
    overviewKey: "blocks.validate.kfold.overview",
    intuitionKey: "blocks.validate.kfold.intuition",
    popoverUseKey: "blocks.validate.kfold.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathcal{D} = \bigsqcup_{f=1}^{k} \mathcal{V}_f, \qquad \left|\mathcal{V}_f\right| \in \left\{\left\lfloor \frac{n}{k} \right\rfloor, \left\lceil \frac{n}{k} \right\rceil\right\}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathcal{D}`,
          meaningKey: "blocks.validate.kfold.sym.D",
        },
        {
          symbol: String.raw`\mathcal{V}_f`,
          meaningKey: "blocks.validate.kfold.sym.V_f",
        },
        {
          symbol: String.raw`n, k`,
          meaningKey: "blocks.validate.kfold.sym.n_k",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "k",
      labelKey: "blocks.validate.kfold.params.k",
      defaultText: "5",
      rangeKey: "blocks.validate.kfold.param_k_range",
      effectKey: "blocks.validate.kfold.param_k_effect",
    },
    {
      paramId: "shuffle",
      labelKey: "blocks.validate.kfold.params.shuffle",
      defaultText: "true",
      effectKey: "blocks.validate.kfold.param_shuffle_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.validate.kfold.params.seed",
      defaultText: "0",
      rangeKey: "blocks.validate.kfold.param_seed_range",
      effectKey: "blocks.validate.kfold.param_seed_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.kfold.use_nir" },
    { modality: "IR", textKey: "blocks.validate.kfold.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.kfold.use_raman" },
  ],
  limits: [
    "blocks.validate.kfold.limit_replicates",
    "blocks.validate.kfold.limit_small_n",
    "blocks.validate.kfold.limit_k_bound",
  ],
  refs: ["stone1974cv", "pedregosa2011sklearn"],
};

export default validateKfoldLearn;
