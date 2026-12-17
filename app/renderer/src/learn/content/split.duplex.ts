// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/split.duplex.ts — Duplex split Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const splitDuplexLearn: LearnContent = {
  blockId: "split.duplex",
  intro: {
    summaryKey: "blocks.split.duplex.summary",
    overviewKey: "blocks.split.duplex.overview",
    intuitionKey: "blocks.split.duplex.intuition",
    popoverUseKey: "blocks.split.duplex.popover_use",
  },
  math: [
    {
      tex: String.raw`\{a_1,b_1\} = \arg\max_{i<j} d(i,j), \qquad \{a_2,b_2\} = \arg\max_{\substack{i<j \\ i,j \notin \{a_1,b_1\}}} d(i,j)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\{a_1,b_1\}`,
          meaningKey: "blocks.split.duplex.sym.a1b1",
        },
        {
          symbol: String.raw`\{a_2,b_2\}`,
          meaningKey: "blocks.split.duplex.sym.a2b2",
        },
        {
          symbol: String.raw`d(i,j)`,
          meaningKey: "blocks.split.duplex.sym.d_ij",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "size_by",
      labelKey: "blocks.split.duplex.params.size_by",
      defaultText: "fraction",
      rangeKey: "blocks.split.duplex.param_size_by_range",
      effectKey: "blocks.split.duplex.param_size_by_effect",
    },
    {
      paramId: "test_fraction",
      labelKey: "blocks.split.duplex.params.test_fraction",
      defaultText: "0.25",
      rangeKey: "blocks.split.duplex.param_test_fraction_range",
      effectKey: "blocks.split.duplex.param_test_fraction_effect",
    },
    {
      paramId: "n_test",
      labelKey: "blocks.split.duplex.params.n_test",
      defaultText: "1",
      rangeKey: "blocks.split.duplex.param_n_test_range",
      effectKey: "blocks.split.duplex.param_n_test_effect",
    },
    {
      paramId: "group_aware",
      labelKey: "blocks.split.duplex.params.group_aware",
      defaultText: "true",
      effectKey: "blocks.split.duplex.param_group_aware_effect",
    },
    {
      paramId: "space",
      labelKey: "blocks.split.duplex.params.space",
      defaultText: "x",
      rangeKey: "blocks.split.duplex.param_space_range",
      effectKey: "blocks.split.duplex.param_space_effect",
    },
    {
      paramId: "variance",
      labelKey: "blocks.split.duplex.params.variance",
      defaultText: "0.99",
      rangeKey: "blocks.split.duplex.param_variance_range",
      effectKey: "blocks.split.duplex.param_variance_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.split.duplex.use_nir" },
    { modality: "Raman", textKey: "blocks.split.duplex.use_raman" },
    { modality: "IR", textKey: "blocks.split.duplex.use_ir" },
  ],
  limits: [
    "blocks.split.duplex.limit_edge_sizes",
    "blocks.split.duplex.limit_design_only",
    "blocks.split.duplex.limit_groups",
  ],
  refs: ["snee1977duplex", "daszykowski2002", "esbensen2010validation"],
};

export default splitDuplexLearn;
