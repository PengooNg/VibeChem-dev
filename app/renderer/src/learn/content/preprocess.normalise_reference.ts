// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.normalise_reference.ts — Normalisation by reference Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#normalise-reference and NormaliseReference.references.
import type { LearnContent } from "../types";

const normaliseReferenceLearn: LearnContent = {
  blockId: "preprocess.normalise_reference",
  intro: {
    summaryKey: "blocks.preprocess.normalise_reference.summary",
    overviewKey: "blocks.preprocess.normalise_reference.overview",
    intuitionKey: "blocks.preprocess.normalise_reference.intuition",
    popoverUseKey: "blocks.preprocess.normalise_reference.popover_use",
  },
  math: [
    {
      tex: String.raw`z_{i,j} = \frac{x_{i,j}}{r_j}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`z_{i,j}`,
          meaningKey: "blocks.preprocess.normalise_reference.sym.z_ij",
        },
        {
          symbol: String.raw`x_{i,j}`,
          meaningKey: "blocks.preprocess.normalise_reference.sym.x_ij",
        },
        { symbol: String.raw`r_j`, meaningKey: "blocks.preprocess.normalise_reference.sym.r_j" },
      ],
    },
  ],
  params: [],
  uses: [
    { modality: "IR", textKey: "blocks.preprocess.normalise_reference.use_ir" },
    { modality: "NIR", textKey: "blocks.preprocess.normalise_reference.use_nir" },
    { modality: "Raman", textKey: "blocks.preprocess.normalise_reference.use_raman" },
  ],
  limits: [
    "blocks.preprocess.normalise_reference.limit_axis",
    "blocks.preprocess.normalise_reference.limit_zero",
    "blocks.preprocess.normalise_reference.limit_noise",
  ],
  refs: [],
};

export default normaliseReferenceLearn;
