// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.despike.ts — Spike removal Learn content (TASKS.md T6.18a).
// Matches packages/core/src/vibechem_core/blocks/preprocess/despike.py and Despike.references.
import type { LearnContent } from "../types";

const despikeLearn: LearnContent = {
  blockId: "preprocess.despike",
  intro: {
    summaryKey: "blocks.preprocess.despike.summary",
    overviewKey: "blocks.preprocess.despike.overview",
    popoverUseKey: "blocks.preprocess.despike.popover_use",
  },
  math: [
    {
      tex: String.raw`d_k = x_{k+1} - x_k, \qquad z_k = \frac{0.6745\,(d_k - \tilde{d})}{\mathrm{MAD}(d)}`,
      display: true,
      symbols: [
        { symbol: String.raw`d_k`, meaningKey: "blocks.preprocess.despike.sym.d_k" },
        { symbol: String.raw`\tilde{d}`, meaningKey: "blocks.preprocess.despike.sym.d_med" },
        { symbol: String.raw`\mathrm{MAD}(d)`, meaningKey: "blocks.preprocess.despike.sym.mad" },
        { symbol: String.raw`z_k`, meaningKey: "blocks.preprocess.despike.sym.z_k" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.preprocess.despike.params.method",
      defaultText: "whitaker_hayes",
      rangeKey: "blocks.preprocess.despike.param_method_range",
      effectKey: "blocks.preprocess.despike.param_method_effect",
    },
    {
      paramId: "threshold",
      labelKey: "blocks.preprocess.despike.params.threshold",
      defaultText: "7",
      rangeKey: "blocks.preprocess.despike.param_threshold_range",
      unitKey: "blocks.preprocess.despike.param_threshold_unit",
      effectKey: "blocks.preprocess.despike.param_threshold_effect",
    },
    {
      paramId: "max_width",
      labelKey: "blocks.preprocess.despike.params.max_width",
      defaultText: "5",
      rangeKey: "blocks.preprocess.despike.param_max_width_range",
      unitKey: "blocks.preprocess.despike.param_window_unit",
      effectKey: "blocks.preprocess.despike.param_max_width_effect",
    },
    {
      paramId: "window",
      labelKey: "blocks.preprocess.despike.params.window",
      defaultText: "5",
      rangeKey: "blocks.preprocess.despike.param_window_range",
      unitKey: "blocks.preprocess.despike.param_window_unit",
      effectKey: "blocks.preprocess.despike.param_window_effect",
    },
    {
      paramId: "width",
      labelKey: "blocks.preprocess.despike.params.width",
      defaultText: "5",
      rangeKey: "blocks.preprocess.despike.param_width_range",
      unitKey: "blocks.preprocess.despike.param_width_unit",
      effectKey: "blocks.preprocess.despike.param_width_effect",
    },
    {
      paramId: "prominence",
      labelKey: "blocks.preprocess.despike.params.prominence",
      defaultText: "0",
      rangeKey: "blocks.preprocess.despike.param_prominence_range",
      effectKey: "blocks.preprocess.despike.param_prominence_effect",
    },
  ],
  limits: [
    "blocks.preprocess.despike.limit_sharp_bands",
    "blocks.preprocess.despike.limit_edges",
    "blocks.preprocess.despike.limit_before_smooth",
  ],
  refs: ["whitaker2018despike", "cocalopez2024spike"],
};

export default despikeLearn;
