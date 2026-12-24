// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/data.dataset.ts — Dataset source Learn content (TASKS.md T6.18a).
import type { LearnContent } from "../types";

const datasetLearn: LearnContent = {
  blockId: "data.dataset",
  intro: {
    summaryKey: "blocks.data.dataset.summary",
    overviewKey: "blocks.data.dataset.overview",
    popoverUseKey: "blocks.data.dataset.popover_use",
  },
  math: [
    {
      tex: String.raw`X \in \mathbb{R}^{n \times p}, \quad \lambda \in \mathbb{R}^{p}, \quad Y \in \mathbb{R}^{n \times k}`,
      display: true,
      symbols: [
        { symbol: String.raw`X`, meaningKey: "blocks.data.dataset.sym.X" },
        { symbol: String.raw`n`, meaningKey: "blocks.data.dataset.sym.n" },
        { symbol: String.raw`p`, meaningKey: "blocks.data.dataset.sym.p" },
        { symbol: String.raw`\lambda`, meaningKey: "blocks.data.dataset.sym.lambda" },
        { symbol: String.raw`Y`, meaningKey: "blocks.data.dataset.sym.Y" },
      ],
    },
  ],
  params: [
    {
      paramId: "dataset_id",
      labelKey: "blocks.data.dataset.params.dataset_id",
      defaultText: "dataset",
      effectKey: "blocks.data.dataset.param_dataset_id_effect",
    },
    {
      paramId: "output_ports",
      labelKey: "blocks.data.dataset.params.output_ports",
      defaultText: '""',
      effectKey: "blocks.data.dataset.param_output_ports_effect",
    },
  ],
  limits: [
    "blocks.data.dataset.limit_missing",
    "blocks.data.dataset.limit_axis",
    "blocks.data.dataset.limit_groups",
  ],
  refs: [],
};

export default datasetLearn;
