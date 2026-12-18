// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/split.kennard_stone.ts — Kennard–Stone split Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const splitKennardStoneLearn: LearnContent = {
  blockId: "split.kennard_stone",
  intro: {
    summaryKey: "blocks.split.kennard_stone.summary",
    overviewKey: "blocks.split.kennard_stone.overview",
    intuitionKey: "blocks.split.kennard_stone.intuition",
    popoverUseKey: "blocks.split.kennard_stone.popover_use",
  },
  math: [
    {
      tex: String.raw`d(i,j) = \|z_i - z_j\|_2, \qquad k_{t+1} = \arg\max_{k \notin S} \min_{s \in S} d(k,s)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d(i,j)`,
          meaningKey: "blocks.split.kennard_stone.sym.d_ij",
        },
        {
          symbol: String.raw`z_i, z_j`,
          meaningKey: "blocks.split.kennard_stone.sym.z_i",
        },
        {
          symbol: String.raw`S`,
          meaningKey: "blocks.split.kennard_stone.sym.S",
        },
        {
          symbol: String.raw`k_{t+1}`,
          meaningKey: "blocks.split.kennard_stone.sym.k_next",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "size_by",
      labelKey: "blocks.split.kennard_stone.params.size_by",
      defaultText: "fraction",
      rangeKey: "blocks.split.kennard_stone.param_size_by_range",
      effectKey: "blocks.split.kennard_stone.param_size_by_effect",
    },
    {
      paramId: "test_fraction",
      labelKey: "blocks.split.kennard_stone.params.test_fraction",
      defaultText: "0.25",
      rangeKey: "blocks.split.kennard_stone.param_test_fraction_range",
      effectKey: "blocks.split.kennard_stone.param_test_fraction_effect",
    },
    {
      paramId: "n_test",
      labelKey: "blocks.split.kennard_stone.params.n_test",
      defaultText: "1",
      rangeKey: "blocks.split.kennard_stone.param_n_test_range",
      effectKey: "blocks.split.kennard_stone.param_n_test_effect",
    },
    {
      paramId: "group_aware",
      labelKey: "blocks.split.kennard_stone.params.group_aware",
      defaultText: "true",
      effectKey: "blocks.split.kennard_stone.param_group_aware_effect",
    },
    {
      paramId: "start",
      labelKey: "blocks.split.kennard_stone.params.start",
      defaultText: "most_distant",
      rangeKey: "blocks.split.kennard_stone.param_start_range",
      effectKey: "blocks.split.kennard_stone.param_start_effect",
    },
    {
      paramId: "space",
      labelKey: "blocks.split.kennard_stone.params.space",
      defaultText: "x",
      rangeKey: "blocks.split.kennard_stone.param_space_range",
      effectKey: "blocks.split.kennard_stone.param_space_effect",
    },
    {
      paramId: "variance",
      labelKey: "blocks.split.kennard_stone.params.variance",
      defaultText: "0.99",
      rangeKey: "blocks.split.kennard_stone.param_variance_range",
      effectKey: "blocks.split.kennard_stone.param_variance_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.split.kennard_stone.use_nir" },
    { modality: "IR", textKey: "blocks.split.kennard_stone.use_ir" },
    { modality: "Raman", textKey: "blocks.split.kennard_stone.use_raman" },
  ],
  limits: [
    "blocks.split.kennard_stone.limit_optimistic",
    "blocks.split.kennard_stone.limit_groups",
    "blocks.split.kennard_stone.limit_design_only",
  ],
  refs: ["kennard1969", "daszykowski2002", "esbensen2010validation"],
};

export default splitKennardStoneLearn;
