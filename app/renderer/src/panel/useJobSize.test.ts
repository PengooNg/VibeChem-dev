// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useJobSize.test.ts — how far a validation runs by itself, from the counts the
// engine sends (`vibechem_engine/api/limits.py`).
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { type NodeLimits, useProject } from "@/state/project";

import { roundsWithin, useJobSize } from "./useJobSize";

/** 60 samples of 700 points: 42,000 values for each fit. */
const limits = (fits: number, rest: Partial<NodeLimits> = {}): NodeLimits => ({
  fits,
  values: fits * 42_000,
  fits_limit: 1000,
  values_limit: 100_000_000,
  memory_bytes: 1,
  free_memory: 1,
  wait_reason: null,
  ...rest,
});

describe("roundsWithin", () => {
  it("counts folds up to the first limit that is met", () => {
    const folds = [{ id: "t1", type: "kfold", params: { k: 4 } }];
    expect(roundsWithin(limits(5), folds)).toBe(999);
    // 100 million values are 2380 fits of this size, 238 of one ten times larger.
    expect(roundsWithin(limits(5, { values: 5 * 420_000 }), folds)).toBe(237);
  });

  it("counts the rounds of a permutation test, each with all its folds", () => {
    const test = { id: "t1", type: "permutation", params: { n_permutations: 10 } };
    expect(roundsWithin(limits(51, { fits_limit: 2000 }), [test])).toBe(399);
  });

  const [one, two] = [
    { id: "t1", type: "kfold", params: { k: 4 } },
    { id: "t2", type: "kfold" },
  ];

  it("counts with combinations, several models and folds inside folds", () => {
    // Two combinations: 2 fits a fold and the last one.
    expect(roundsWithin(limits(9), [one])).toBe(499);
    // Two models of one and of three combinations: 4 x 4 + 2.
    expect(roundsWithin(limits(18), [one], 2)).toBe(249);
    // (4 + 1) x (5 x 3 + 1) = 80 fits; one more outer fold is 16 more.
    expect(roundsWithin(limits(80), [{ ...one, inner: two }])).toBe(61);
    // A test set chooses with the folds inside it.
    expect(roundsWithin(limits(16), [{ id: "t1", type: "test_set", inner: two }])).toBe(333);
  });

  it("counts the test with the most fits beside the others", () => {
    // 5 fits of the first test stay, the 6 of the second one may grow.
    expect(roundsWithin(limits(11), [one, two])).toBe(994);
    // Less room than now: with 3 folds the other test had the most fits, under a limit of its own.
    expect(roundsWithin(limits(11, { fits_limit: 9 }), [one, two])).toBeNull();
  });

  it("says nothing where the data decide the fits, or nothing limits them", () => {
    expect(roundsWithin(limits(10), [one])).toBeNull(); // no whole number of combinations
    expect(roundsWithin(limits(61), [{ id: "t1", type: "loo" }])).toBeNull();
    expect(roundsWithin(limits(66), [one, { id: "t2", type: "loo" }])).toBeNull();
    expect(roundsWithin(limits(2), [{ id: "t1", type: "test_set" }])).toBeNull();
    expect(roundsWithin(limits(5, { fits_limit: null }), [one])).toBeNull();
    expect(roundsWithin(limits(5, { fits: null }), [one])).toBeNull();
  });
});

describe("useJobSize", () => {
  afterEach(() => {
    usePipeline.setState({ nodes: [] });
    useProject.setState({ checked: null });
  });
  const size = (blockId: string, counted?: NodeLimits) => {
    usePipeline.setState({
      nodes: [{ id: "nd_1", type: "library", position: { x: 0, y: 0 }, data: { blockId } }],
    });
    useProject.setState({
      checked: {
        leakageSafe: true,
        staleNodes: [],
        issues: [],
        ...(counted === undefined ? {} : { limits: { nd_1: counted } }),
      },
    });
    return renderHook(() => useJobSize("nd_1")).result.current;
  };

  it("is what the engine counted, for models and validations only", () => {
    expect(size("model.pls", limits(1))).toEqual({ fits: 1, values: 42_000, rounds: null });
    // Without tests of its own: 5 folds.
    expect(size("validate.validation", limits(6))).toMatchObject({ fits: 6, rounds: 999 });
    expect(size("preprocess.snv", limits(1))).toBeNull();
    expect(size("model.pls")).toBeNull();
    expect(size("model.pls", limits(1, { fits: null }))).toBeNull();
  });
});
