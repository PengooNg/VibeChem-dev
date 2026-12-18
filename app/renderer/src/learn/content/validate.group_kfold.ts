// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.group_kfold.ts — Group k-fold CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateGroupKfoldLearn: LearnContent = {
  blockId: "validate.group_kfold",
  intro: {
    summaryKey: "blocks.validate.group_kfold.summary",
    overviewKey: "blocks.validate.group_kfold.overview",
    intuitionKey: "blocks.validate.group_kfold.intuition",
    popoverUseKey: "blocks.validate.group_kfold.popover_use",
  },
  math: [
    {
      tex: String.raw`\bigsqcup_{f=1}^{k} G_f = G, \qquad \mathcal{V}_f = \bigcup_{g \in G_f} \{i : g_i = g\}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`G`,
          meaningKey: "blocks.validate.group_kfold.sym.G",
        },
        {
          symbol: String.raw`G_f`,
          meaningKey: "blocks.validate.group_kfold.sym.G_f",
        },
        {
          symbol: String.raw`k`,
          meaningKey: "blocks.validate.group_kfold.sym.k",
        },
        {
          symbol: String.raw`\mathcal{V}_f`,
          meaningKey: "blocks.validate.group_kfold.sym.V_f",
        },
        {
          symbol: String.raw`g_i`,
          meaningKey: "blocks.validate.group_kfold.sym.g_i",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "k",
      labelKey: "blocks.validate.group_kfold.params.k",
      defaultText: "5",
      rangeKey: "blocks.validate.group_kfold.param_k_range",
      effectKey: "blocks.validate.group_kfold.param_k_effect",
    },
    {
      paramId: "shuffle",
      labelKey: "blocks.validate.group_kfold.params.shuffle",
      defaultText: "true",
      effectKey: "blocks.validate.group_kfold.param_shuffle_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.validate.group_kfold.params.seed",
      defaultText: "0",
      rangeKey: "blocks.validate.group_kfold.param_seed_range",
      effectKey: "blocks.validate.group_kfold.param_seed_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.group_kfold.use_nir" },
    { modality: "Raman", textKey: "blocks.validate.group_kfold.use_raman" },
    { modality: "IR", textKey: "blocks.validate.group_kfold.use_ir" },
  ],
  limits: [
    "blocks.validate.group_kfold.limit_missing_groups",
    "blocks.validate.group_kfold.limit_k_bound",
    "blocks.validate.group_kfold.limit_shuffle_false",
  ],
  refs: ["esbensen2010validation", "pedregosa2011sklearn"],
};

export default validateGroupKfoldLearn;
