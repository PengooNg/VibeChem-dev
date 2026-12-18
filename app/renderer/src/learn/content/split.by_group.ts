// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/split.by_group.ts — Split by group Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const splitByGroupLearn: LearnContent = {
  blockId: "split.by_group",
  intro: {
    summaryKey: "blocks.split.by_group.summary",
    overviewKey: "blocks.split.by_group.overview",
    intuitionKey: "blocks.split.by_group.intuition",
    popoverUseKey: "blocks.split.by_group.popover_use",
  },
  math: [
    {
      tex: String.raw`G = \{g_1, \dots, g_K\}, \qquad \mathcal{V} = \bigcup_{g \in G_{\mathrm{test}}} \{i : g_i = g\}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`G`,
          meaningKey: "blocks.split.by_group.sym.G",
        },
        {
          symbol: String.raw`K`,
          meaningKey: "blocks.split.by_group.sym.K",
        },
        {
          symbol: String.raw`\mathcal{V}`,
          meaningKey: "blocks.split.by_group.sym.V",
        },
        {
          symbol: String.raw`G_{\mathrm{test}}`,
          meaningKey: "blocks.split.by_group.sym.G_test",
        },
        {
          symbol: String.raw`g_i`,
          meaningKey: "blocks.split.by_group.sym.g_i",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "group_by",
      labelKey: "blocks.split.by_group.params.group_by",
      defaultText: "group_ids",
      rangeKey: "blocks.split.by_group.param_group_by_range",
      effectKey: "blocks.split.by_group.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.split.by_group.params.group_column",
      defaultText: '""',
      effectKey: "blocks.split.by_group.param_group_column_effect",
    },
    {
      paramId: "select_by",
      labelKey: "blocks.split.by_group.params.select_by",
      defaultText: "groups",
      rangeKey: "blocks.split.by_group.param_select_by_range",
      effectKey: "blocks.split.by_group.param_select_by_effect",
    },
    {
      paramId: "test_groups",
      labelKey: "blocks.split.by_group.params.test_groups",
      defaultText: '""',
      effectKey: "blocks.split.by_group.param_test_groups_effect",
    },
    {
      paramId: "test_fraction",
      labelKey: "blocks.split.by_group.params.test_fraction",
      defaultText: "0.25",
      rangeKey: "blocks.split.by_group.param_test_fraction_range",
      effectKey: "blocks.split.by_group.param_test_fraction_effect",
    },
    {
      paramId: "n_test",
      labelKey: "blocks.split.by_group.params.n_test",
      defaultText: "1",
      rangeKey: "blocks.split.by_group.param_n_test_range",
      effectKey: "blocks.split.by_group.param_n_test_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.split.by_group.params.seed",
      defaultText: "0",
      rangeKey: "blocks.split.by_group.param_seed_range",
      effectKey: "blocks.split.by_group.param_seed_effect",
    },
  ],
  uses: [
    { modality: "General", textKey: "blocks.split.by_group.use_general" },
    { modality: "NIR", textKey: "blocks.split.by_group.use_nir" },
    { modality: "IR", textKey: "blocks.split.by_group.use_ir" },
  ],
  limits: [
    "blocks.split.by_group.limit_group_source",
    "blocks.split.by_group.limit_group_count",
    "blocks.split.by_group.limit_imbalance",
  ],
  refs: ["esbensen2010validation"],
};

export default splitByGroupLearn;
