// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/explore.correlation.ts — Correlation Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#correlation and Correlation.references.
import type { LearnContent } from "../types";

const correlationLearn: LearnContent = {
  blockId: "explore.correlation",
  intro: {
    summaryKey: "blocks.explore.correlation.summary",
    overviewKey: "blocks.explore.correlation.overview",
    intuitionKey: "blocks.explore.correlation.intuition",
    popoverUseKey: "blocks.explore.correlation.popover_use",
  },
  math: [
    {
      tex: String.raw`r(u, v) = \frac{\sum_{i=1}^{m} (u_i - \bar{u})(v_i - \bar{v})}{\sqrt{\sum_{i=1}^{m} (u_i - \bar{u})^2}\sqrt{\sum_{i=1}^{m} (v_i - \bar{v})^2}}`,
      display: true,
      symbols: [
        { symbol: String.raw`r(u, v)`, meaningKey: "blocks.explore.correlation.sym.r" },
        { symbol: String.raw`u_i, v_i`, meaningKey: "blocks.explore.correlation.sym.uv" },
        {
          symbol: String.raw`\bar{u}, \bar{v}`,
          meaningKey: "blocks.explore.correlation.sym.uv_bar",
        },
        { symbol: String.raw`m`, meaningKey: "blocks.explore.correlation.sym.m" },
      ],
    },
  ],
  params: [
    {
      paramId: "mode",
      labelKey: "blocks.explore.correlation.params.mode",
      defaultText: "spectrum",
      rangeKey: "blocks.explore.correlation.param_mode_range",
      effectKey: "blocks.explore.correlation.param_mode_effect",
    },
    {
      paramId: "method",
      labelKey: "blocks.explore.correlation.params.method",
      defaultText: "pearson",
      rangeKey: "blocks.explore.correlation.param_method_range",
      effectKey: "blocks.explore.correlation.param_method_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.explore.correlation.use_nir" },
    { modality: "IR", textKey: "blocks.explore.correlation.use_ir" },
    { modality: "Raman", textKey: "blocks.explore.correlation.use_raman" },
  ],
  limits: [
    "blocks.explore.correlation.limit_collinearity",
    "blocks.explore.correlation.limit_nonlinear",
    "blocks.explore.correlation.limit_constant",
  ],
  refs: ["virtanen2020scipy"],
};

export default correlationLearn;
