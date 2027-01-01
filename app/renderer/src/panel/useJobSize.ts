// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useJobSize.ts — how many model fits a model or Validation block makes, how many
// values they go through, and how far it still runs by itself (DATA_MODEL.md §9.3).
//
// The engine counts and `validate` sends it (`vibechem_engine/api/limits.py`); nothing is estimated here.
import { useMemo } from "react";

import {
  branchTryCount,
  nodeTryCount,
  TEST_BLOCKS,
  testsOf,
  usePipeline,
  VALIDATION_BLOCK,
  type ValidationTest,
} from "@/state/pipeline";
import { type NodeLimits, useProject } from "@/state/project";

export { branchTryCount, nodeTryCount };

export interface JobSize {
  fits: number;
  values: number;
  /** Up to how many rounds the block runs by itself; `null` where that is not known. */
  rounds: number | null;
}

type Test = Omit<ValidationTest, "id">;

/** Folds (times repeats) of a fold test; `null` where they depend on the data. */
export function foldCount({ type, params = {} }: Test): number | null {
  const whole = (name: string, otherwise: number) => {
    const value = params[name];
    return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : otherwise;
  };
  switch (TEST_BLOCKS[type]) {
    case "validate.kfold":
    case "validate.venetian_blinds":
    case "validate.contiguous_blocks":
    case "validate.group_kfold":
      return whole("k", 5);
    case "validate.repeated_kfold":
      return whole("k", 5) * whole("repeats", 5);
    case "validate.monte_carlo":
      return whole("n_splits", 20);
    default:
      return null;
  }
}

/** Fits of a test: `each` for every combination of every model, and `once` for every model. */
interface Work {
  each: number;
  once: number;
  /** Permutation rounds, else (outer) folds; `null` for a test set alone, which has neither. */
  rounds: number | null;
}

/** As `_test_fits` of `api/estimates.py` counts, with `rounds` in place of the test's own. */
function workOf(test: ValidationTest, rounds?: number): Work | null {
  const inner = test.inner === undefined ? undefined : foldCount(test.inner);
  if (inner === null) return null;
  if (test.type === "permutation") {
    const folds = foldCount((test.params?.["folds"] as Test | undefined) ?? { type: "kfold" });
    const n = rounds ?? Number(test.params?.["n_permutations"] ?? 100);
    return folds === null ? null : { each: folds * n, once: 1, rounds: n };
  }
  if (test.type === "test_set") {
    if (inner === undefined) return { each: 1, once: 1, rounds: null };
    return { each: rounds ?? inner, once: 1, rounds: rounds ?? inner };
  }
  const folds = rounds ?? foldCount(test);
  if (folds === null) return null;
  return inner === undefined
    ? { each: folds, once: 1, rounds: folds }
    : { each: (folds + 1) * inner, once: folds + 1, rounds: folds };
}

/**
 * Up to how many rounds the block runs by itself, for the test with the most fits: its limit is the
 * one in force. The fits grow in a straight line with its rounds; how many combinations there are
 * follows from the engine's own count. `null` where a count depends on the data or nothing limits it.
 */
export function roundsWithin(
  { fits, values, fits_limit, values_limit }: NodeLimits,
  tests: readonly ValidationTest[],
  models = 1,
): number | null {
  if (fits === null || !values || fits_limit === null || values_limit === null) return null;
  const works = tests.flatMap((test) => workOf(test) ?? []);
  if (works.length === 0 || works.length < tests.length) return null;
  const sum = (part: "each" | "once") => works.reduce((all, work) => all + work[part], 0);
  const combinations = (fits - sum("once") * models) / sum("each");
  if (!Number.isInteger(combinations) || combinations < models) return null;

  const sizeOf = (work: Work | null) =>
    work === null ? 0 : work.each * combinations + work.once * models;
  const sizes = works.map(sizeOf);
  const at = sizes.indexOf(Math.max(...sizes));
  const [test, size = 0, rounds = null] = [tests[at], sizes[at], works[at]?.rounds];
  if (test === undefined || rounds === null) return null;
  const none = sizeOf(workOf(test, 0));
  const slope = sizeOf(workOf(test, 1)) - none;
  const most = Math.min(fits_limit, Math.floor((values_limit * fits) / values));
  const within = Math.floor((most - (fits - size) - none) / slope);
  if (within < 1) return null;
  // With fewer rounds another test may have the most fits, and then another limit counts.
  const others = Math.max(0, ...sizes.filter((_, i) => i !== at));
  return within < rounds && none + slope * within < others ? null : within;
}

/** `null` for a block that fits no model, and until the engine has counted. */
export function useJobSize(nodeId: string): JobSize | null {
  const data = usePipeline((s) => s.nodes.find((n) => n.id === nodeId)?.data);
  const models = usePipeline((s) => s.edges.filter((e) => e.target === nodeId).length);
  const limits = useProject((s) => s.checked?.limits?.[nodeId]);
  return useMemo(() => {
    if (data === undefined || limits === undefined) return null;
    const validates = data.blockId === VALIDATION_BLOCK;
    const { fits, values } = limits;
    if (!validates && !data.blockId.startsWith("model.")) return null;
    if (fits === null || values === null) return null;
    const rounds = validates ? roundsWithin(limits, testsOf(data), Math.max(1, models)) : null;
    return { fits, values, rounds };
  }, [data, limits, models]);
}
