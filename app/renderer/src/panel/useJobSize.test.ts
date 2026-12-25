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

  it("says nothing where the fits do not grow with one number, or nothing limits them", () => {
    const [one, two] = [
      { id: "t1", type: "kfold", params: { k: 4 } },
      { id: "t2", type: "kfold" },
    ];
    expect(roundsWithin(limits(9), [one])).toBeNull(); // two combinations
    expect(roundsWithin(limits(11), [one, two])).toBeNull();
    expect(roundsWithin(limits(5), [{ ...one, inner: two }])).toBeNull();
    expect(roundsWithin(limits(61), [{ id: "t1", type: "loo" }])).toBeNull();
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
