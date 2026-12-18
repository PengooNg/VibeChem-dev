// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/data.interpolate.ts — Interpolate Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#interpolate and Interpolate.references.
import type { LearnContent } from "../types";

const interpolateLearn: LearnContent = {
  blockId: "data.interpolate",
  intro: {
    summaryKey: "blocks.data.interpolate.summary",
    overviewKey: "blocks.data.interpolate.overview",
    intuitionKey: "blocks.data.interpolate.intuition",
    popoverUseKey: "blocks.data.interpolate.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_i(\lambda_k') = f_s(\lambda_k'), \qquad \lambda_k' \in [\lambda_{s,\min}, \lambda_{s,\max}]`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\tilde{x}_i(\lambda_k')`,
          meaningKey: "blocks.data.interpolate.sym.x_tilde",
        },
        { symbol: String.raw`\lambda_k'`, meaningKey: "blocks.data.interpolate.sym.lambda_prime" },
        { symbol: String.raw`f_s`, meaningKey: "blocks.data.interpolate.sym.f_s" },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.data.interpolate.params.target",
      defaultText: "second_input",
      rangeKey: "blocks.data.interpolate.param_target_range",
      effectKey: "blocks.data.interpolate.param_target_effect",
    },
    {
      paramId: "start",
      labelKey: "blocks.data.interpolate.params.start",
      defaultText: "0",
      effectKey: "blocks.data.interpolate.param_start_effect",
    },
    {
      paramId: "stop",
      labelKey: "blocks.data.interpolate.params.stop",
      defaultText: "1",
      effectKey: "blocks.data.interpolate.param_stop_effect",
    },
    {
      paramId: "n_points",
      labelKey: "blocks.data.interpolate.params.n_points",
      defaultText: "2",
      rangeKey: "blocks.data.interpolate.param_n_points_range",
      effectKey: "blocks.data.interpolate.param_n_points_effect",
    },
    {
      paramId: "kind",
      labelKey: "blocks.data.interpolate.params.kind",
      defaultText: "linear",
      rangeKey: "blocks.data.interpolate.param_kind_range",
      effectKey: "blocks.data.interpolate.param_kind_effect",
    },
    {
      paramId: "fill_mode",
      labelKey: "blocks.data.interpolate.params.fill_mode",
      defaultText: "nan",
      rangeKey: "blocks.data.interpolate.param_fill_mode_range",
      effectKey: "blocks.data.interpolate.param_fill_mode_effect",
    },
  ],
  uses: [
    { modality: "General", textKey: "blocks.data.interpolate.use_general" },
    { modality: "NIR", textKey: "blocks.data.interpolate.use_nir" },
    { modality: "Raman", textKey: "blocks.data.interpolate.use_raman" },
  ],
  limits: [
    "blocks.data.interpolate.limit_extrapolate",
    "blocks.data.interpolate.limit_cubic_ringing",
    "blocks.data.interpolate.limit_unit",
  ],
  refs: [],
};

export default interpolateLearn;
