// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/split.by_column.ts — Split by column Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const splitByColumnLearn: LearnContent = {
  blockId: "split.by_column",
  intro: {
    summaryKey: "blocks.split.by_column.summary",
    overviewKey: "blocks.split.by_column.overview",
    intuitionKey: "blocks.split.by_column.intuition",
    popoverUseKey: "blocks.split.by_column.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathcal{T} = \{i : c_i = t_{\mathrm{train}}\}, \qquad \mathcal{V} = \{i : c_i = t_{\mathrm{test}}\}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathcal{T}, \mathcal{V}`,
          meaningKey: "blocks.split.by_column.sym.T_set",
        },
        {
          symbol: String.raw`c_i`,
          meaningKey: "blocks.split.by_column.sym.c_i",
        },
        {
          symbol: String.raw`t_{\mathrm{train}}, t_{\mathrm{test}}`,
          meaningKey: "blocks.split.by_column.sym.t_train_test",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "column",
      labelKey: "blocks.split.by_column.params.column",
      defaultText: '""',
      effectKey: "blocks.split.by_column.param_column_effect",
    },
    {
      paramId: "train_value",
      labelKey: "blocks.split.by_column.params.train_value",
      defaultText: "train",
      effectKey: "blocks.split.by_column.param_train_value_effect",
    },
    {
      paramId: "test_value",
      labelKey: "blocks.split.by_column.params.test_value",
      defaultText: "test",
      effectKey: "blocks.split.by_column.param_test_value_effect",
    },
    {
      paramId: "group_aware",
      labelKey: "blocks.split.by_column.params.group_aware",
      defaultText: "true",
      effectKey: "blocks.split.by_column.param_group_aware_effect",
    },
  ],
  uses: [
    { modality: "General", textKey: "blocks.split.by_column.use_general" },
    { modality: "NIR", textKey: "blocks.split.by_column.use_nir" },
    { modality: "IR", textKey: "blocks.split.by_column.use_ir" },
  ],
  limits: [
    "blocks.split.by_column.limit_labels",
    "blocks.split.by_column.limit_leakage",
    "blocks.split.by_column.limit_balance",
  ],
  refs: ["esbensen2010validation"],
};

export default splitByColumnLearn;
