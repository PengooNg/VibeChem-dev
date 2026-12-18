// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/explore.snr.ts — SNR per group Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#snr and SNR.references.
import type { LearnContent } from "../types";

const snrLearn: LearnContent = {
  blockId: "explore.snr",
  intro: {
    summaryKey: "blocks.explore.snr.summary",
    overviewKey: "blocks.explore.snr.overview",
    intuitionKey: "blocks.explore.snr.intuition",
    popoverUseKey: "blocks.explore.snr.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{SNR}_{g,j} = \frac{\bar{x}_{g,j}}{s_{g,j}}, \qquad s_{g,j} = \sqrt{\frac{1}{n_g - \mathrm{ddof}}\sum_{i \in g} (x_{i,j} - \bar{x}_{g,j})^2}`,
      display: true,
      symbols: [
        { symbol: String.raw`\mathrm{SNR}_{g,j}`, meaningKey: "blocks.explore.snr.sym.snr" },
        { symbol: String.raw`\bar{x}_{g,j}`, meaningKey: "blocks.explore.snr.sym.x_bar" },
        { symbol: String.raw`s_{g,j}`, meaningKey: "blocks.explore.snr.sym.s_gj" },
        { symbol: String.raw`n_g`, meaningKey: "blocks.explore.snr.sym.n_g" },
        { symbol: String.raw`\mathrm{ddof}`, meaningKey: "blocks.explore.snr.sym.ddof" },
      ],
    },
  ],
  params: [
    {
      paramId: "output",
      labelKey: "blocks.explore.snr.params.output",
      defaultText: "snr",
      rangeKey: "blocks.explore.snr.param_output_range",
      effectKey: "blocks.explore.snr.param_output_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.explore.snr.params.group_by",
      defaultText: "group_ids",
      rangeKey: "blocks.explore.snr.param_group_by_range",
      effectKey: "blocks.explore.snr.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.explore.snr.params.group_column",
      defaultText: '""',
      effectKey: "blocks.explore.snr.param_group_column_effect",
    },
    {
      paramId: "ddof",
      labelKey: "blocks.explore.snr.params.ddof",
      defaultText: "1",
      rangeKey: "blocks.explore.snr.param_ddof_range",
      effectKey: "blocks.explore.snr.param_ddof_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.explore.snr.use_nir" },
    { modality: "IR", textKey: "blocks.explore.snr.use_ir" },
    { modality: "Raman", textKey: "blocks.explore.snr.use_raman" },
  ],
  limits: [
    "blocks.explore.snr.limit_singleton",
    "blocks.explore.snr.limit_zero_mean",
    "blocks.explore.snr.limit_replicates",
  ],
  refs: [],
};

export default snrLearn;
