// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.convert.ts — Signal conversion Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#convert and Convert.references.
import type { LearnContent } from "../types";

const convertLearn: LearnContent = {
  blockId: "preprocess.convert",
  intro: {
    summaryKey: "blocks.preprocess.convert.summary",
    overviewKey: "blocks.preprocess.convert.overview",
    intuitionKey: "blocks.preprocess.convert.intuition",
    popoverUseKey: "blocks.preprocess.convert.popover_use",
  },
  math: [
    {
      tex: String.raw`A = -\log_{10}(T), \qquad T = 10^{-A}, \qquad \log(1/R) = -\log_{10}(R), \qquad f(R) = \frac{(1 - R)^2}{2R}`,
      display: true,
      symbols: [
        { symbol: String.raw`A`, meaningKey: "blocks.preprocess.convert.sym.A" },
        { symbol: String.raw`T`, meaningKey: "blocks.preprocess.convert.sym.T" },
        { symbol: String.raw`R`, meaningKey: "blocks.preprocess.convert.sym.R" },
        { symbol: String.raw`f(R)`, meaningKey: "blocks.preprocess.convert.sym.fR" },
      ],
    },
  ],
  params: [
    {
      paramId: "conversion",
      labelKey: "blocks.preprocess.convert.params.conversion",
      defaultText: "transmittance_to_absorbance",
      rangeKey: "blocks.preprocess.convert.param_conversion_range",
      effectKey: "blocks.preprocess.convert.param_conversion_effect",
    },
  ],
  uses: [
    { modality: "IR", textKey: "blocks.preprocess.convert.use_ir" },
    { modality: "NIR", textKey: "blocks.preprocess.convert.use_nir" },
  ],
  limits: [
    "blocks.preprocess.convert.limit_percent",
    "blocks.preprocess.convert.limit_nonpositive",
    "blocks.preprocess.convert.limit_km_assumptions",
  ],
  refs: ["kubelka1931"],
};

export default convertLearn;
