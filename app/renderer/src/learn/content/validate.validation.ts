// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.validation.ts — Validation Learn content (plan_phase7.md §6.3).
// Matches docs/METHODS.md and the block's references metadata. Every test is run by the blocks this
// one stands for (validation.py), so it shares their formula, settings and limits.
import type { LearnContent } from "../types";
import cv from "./validate.cv";

const validateValidationLearn: LearnContent = {
  blockId: "validate.validation",
  intro: {
    summaryKey: "blocks.validate.validation.summary",
    overviewKey: "blocks.validate.validation.overview",
    intuitionKey: "blocks.validate.validation.intuition",
    popoverUseKey: "blocks.validate.validation.popover_use",
  },
  math: cv.math,
  params: [
    {
      paramId: "tests",
      labelKey: "blocks.validate.validation.params.tests",
      defaultText: "k-fold, k = 5",
      effectKey: "blocks.validate.validation.param_tests_effect",
    },
    ...cv.params,
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.validation.use_nir" },
    { modality: "IR", textKey: "blocks.validate.validation.use_ir" },
    { modality: "Raman", textKey: "blocks.validate.validation.use_raman" },
  ],
  limits: [
    "blocks.validate.cv.limit_selection_bias",
    "blocks.validate.nested_cv.limit_cost",
    "blocks.validate.permutation.limit_resolution",
    "blocks.validate.test_set.limit_selection",
  ],
  refs: ["stone1974cv", "varma2006bias", "phipson2010permutation", "esbensen2010validation"],
};

export default validateValidationLearn;
