// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.emsc.ts — EMSC Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#emsc and EMSC.references.
import type { LearnContent } from "../types";

const emscLearn: LearnContent = {
  blockId: "preprocess.emsc",
  intro: {
    summaryKey: "blocks.preprocess.emsc.summary",
    overviewKey: "blocks.preprocess.emsc.overview",
    intuitionKey: "blocks.preprocess.emsc.intuition",
    popoverUseKey: "blocks.preprocess.emsc.popover_use",
  },
  math: [
    {
      tex: String.raw`x_i = \sum_{d=0}^{D} c_{i,d}\, u^d + b_i\, m + e_i, \qquad \tilde{x}_i = \frac{x_i - \sum_{d=0}^{D} c_{i,d}\, u^d}{b_i}`,
      display: true,
      symbols: [
        { symbol: String.raw`x_i`, meaningKey: "blocks.preprocess.emsc.sym.x_i" },
        { symbol: String.raw`m`, meaningKey: "blocks.preprocess.emsc.sym.m" },
        { symbol: String.raw`u`, meaningKey: "blocks.preprocess.emsc.sym.u" },
        { symbol: String.raw`D`, meaningKey: "blocks.preprocess.emsc.sym.D" },
        { symbol: String.raw`c_{i,d}`, meaningKey: "blocks.preprocess.emsc.sym.c_id" },
        { symbol: String.raw`b_i`, meaningKey: "blocks.preprocess.emsc.sym.b_i" },
        { symbol: String.raw`\tilde{x}_i`, meaningKey: "blocks.preprocess.emsc.sym.x_tilde" },
      ],
    },
  ],
  params: [
    {
      paramId: "order",
      labelKey: "blocks.preprocess.emsc.params.order",
      defaultText: "2",
      rangeKey: "blocks.preprocess.emsc.param_order_range",
      effectKey: "blocks.preprocess.emsc.param_order_effect",
    },
    {
      paramId: "scaling",
      labelKey: "blocks.preprocess.emsc.params.scaling",
      defaultText: "true",
      rangeKey: "blocks.preprocess.emsc.param_scaling_range",
      effectKey: "blocks.preprocess.emsc.param_scaling_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.preprocess.emsc.use_nir" },
    { modality: "IR", textKey: "blocks.preprocess.emsc.use_ir" },
    { modality: "Raman", textKey: "blocks.preprocess.emsc.use_raman" },
  ],
  limits: [
    "blocks.preprocess.emsc.limit_fitted",
    "blocks.preprocess.emsc.limit_slope",
    "blocks.preprocess.emsc.limit_poly_ref",
  ],
  refs: ["martens1991emsc", "afseth2012emsc"],
};

export default emscLearn;
