// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/data.average.ts — Average replicates Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#average and Average.references.
import type { LearnContent } from "../types";

const averageLearn: LearnContent = {
  blockId: "data.average",
  intro: {
    summaryKey: "blocks.data.average.summary",
    overviewKey: "blocks.data.average.overview",
    intuitionKey: "blocks.data.average.intuition",
    popoverUseKey: "blocks.data.average.popover_use",
  },
  math: [
    {
      tex: String.raw`\bar{x}_{g,j} = \frac{1}{|I_{g,j}|}\sum_{i \in I_{g,j}} x_{i,j}, \qquad \tilde{x}_{g,j} = \operatorname{median}_{i \in I_{g,j}}(x_{i,j})`,
      display: true,
      symbols: [
        { symbol: String.raw`\bar{x}_{g,j}`, meaningKey: "blocks.data.average.sym.x_bar" },
        { symbol: String.raw`\tilde{x}_{g,j}`, meaningKey: "blocks.data.average.sym.x_tilde" },
        { symbol: String.raw`I_{g,j}`, meaningKey: "blocks.data.average.sym.I_gj" },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.data.average.sym.x_ij" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.data.average.params.method",
      defaultText: "mean",
      rangeKey: "blocks.data.average.param_method_range",
      effectKey: "blocks.data.average.param_method_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.data.average.params.group_by",
      defaultText: "group_ids",
      rangeKey: "blocks.data.average.param_group_by_range",
      effectKey: "blocks.data.average.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.data.average.params.group_column",
      defaultText: '""',
      effectKey: "blocks.data.average.param_group_column_effect",
    },
    {
      paramId: "class_conflict",
      labelKey: "blocks.data.average.params.class_conflict",
      defaultText: "drop",
      rangeKey: "blocks.data.average.param_class_conflict_range",
      effectKey: "blocks.data.average.param_class_conflict_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.data.average.use_nir" },
    { modality: "Raman", textKey: "blocks.data.average.use_raman" },
    { modality: "General", textKey: "blocks.data.average.use_general" },
  ],
  limits: [
    "blocks.data.average.limit_variance",
    "blocks.data.average.limit_spatial",
    "blocks.data.average.limit_conflict",
  ],
  refs: [],
};

export default averageLearn;
