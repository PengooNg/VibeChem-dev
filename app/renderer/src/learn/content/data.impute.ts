// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/data.impute.ts — Missing values Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#impute and Impute.references.
import type { LearnContent } from "../types";

const imputeLearn: LearnContent = {
  blockId: "data.impute",
  intro: {
    summaryKey: "blocks.data.impute.summary",
    overviewKey: "blocks.data.impute.overview",
    intuitionKey: "blocks.data.impute.intuition",
    popoverUseKey: "blocks.data.impute.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_{i,j} = \begin{cases} s_j & \text{if } x_{i,j} \text{ is NaN} \\ x_{i,j} & \text{otherwise} \end{cases}`,
      display: true,
      symbols: [
        { symbol: String.raw`\tilde{x}_{i,j}`, meaningKey: "blocks.data.impute.sym.x_tilde" },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.data.impute.sym.x_ij" },
        { symbol: String.raw`s_j`, meaningKey: "blocks.data.impute.sym.s_j" },
      ],
    },
  ],
  params: [
    {
      paramId: "action",
      labelKey: "blocks.data.impute.params.action",
      defaultText: "impute",
      rangeKey: "blocks.data.impute.param_action_range",
      effectKey: "blocks.data.impute.param_action_effect",
    },
    {
      paramId: "strategy",
      labelKey: "blocks.data.impute.params.strategy",
      defaultText: "mean",
      rangeKey: "blocks.data.impute.param_strategy_range",
      effectKey: "blocks.data.impute.param_strategy_effect",
    },
    {
      paramId: "fill_value",
      labelKey: "blocks.data.impute.params.fill_value",
      defaultText: "0",
      effectKey: "blocks.data.impute.param_fill_value_effect",
    },
  ],
  uses: [
    { modality: "General", textKey: "blocks.data.impute.use_general" },
    { modality: "IR", textKey: "blocks.data.impute.use_ir" },
  ],
  limits: [
    "blocks.data.impute.limit_all_nan",
    "blocks.data.impute.limit_spectral",
    "blocks.data.impute.limit_placement",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default imputeLearn;
