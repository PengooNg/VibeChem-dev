// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.repeated_kfold.ts — Repeated k-fold CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateRepeatedKfoldLearn: LearnContent = {
  blockId: "validate.repeated_kfold",
  intro: {
    summaryKey: "blocks.validate.repeated_kfold.summary",
    overviewKey: "blocks.validate.repeated_kfold.overview",
    intuitionKey: "blocks.validate.repeated_kfold.intuition",
    popoverUseKey: "blocks.validate.repeated_kfold.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathcal{D} = \bigsqcup_{f=1}^{k} \mathcal{V}_{r,f}, \qquad \overline{\mathrm{RMSECV}} = \frac{1}{R}\sum_{r=1}^{R} \mathrm{RMSECV}_r`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathcal{D}`,
          meaningKey: "blocks.validate.repeated_kfold.sym.D",
        },
        {
          symbol: String.raw`\mathcal{V}_{r,f}`,
          meaningKey: "blocks.validate.repeated_kfold.sym.V_rf",
        },
        {
          symbol: String.raw`R`,
          meaningKey: "blocks.validate.repeated_kfold.sym.R",
        },
        {
          symbol: String.raw`\overline{\mathrm{RMSECV}}, \mathrm{RMSECV}_r`,
          meaningKey: "blocks.validate.repeated_kfold.sym.RMSECV_bar",
        },
        {
          symbol: String.raw`k`,
          meaningKey: "blocks.validate.repeated_kfold.sym.k",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "k",
      labelKey: "blocks.validate.repeated_kfold.params.k",
      defaultText: "5",
      rangeKey: "blocks.validate.repeated_kfold.param_k_range",
      effectKey: "blocks.validate.repeated_kfold.param_k_effect",
    },
    {
      paramId: "repeats",
      labelKey: "blocks.validate.repeated_kfold.params.repeats",
      defaultText: "5",
      rangeKey: "blocks.validate.repeated_kfold.param_repeats_range",
      effectKey: "blocks.validate.repeated_kfold.param_repeats_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.validate.repeated_kfold.params.seed",
      defaultText: "0",
      rangeKey: "blocks.validate.repeated_kfold.param_seed_range",
      effectKey: "blocks.validate.repeated_kfold.param_seed_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.repeated_kfold.use_nir" },
    { modality: "IR", textKey: "blocks.validate.repeated_kfold.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.repeated_kfold.use_raman" },
  ],
  limits: [
    "blocks.validate.repeated_kfold.limit_repeat_variability",
    "blocks.validate.repeated_kfold.limit_cost",
    "blocks.validate.repeated_kfold.limit_not_grouped",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default validateRepeatedKfoldLearn;
