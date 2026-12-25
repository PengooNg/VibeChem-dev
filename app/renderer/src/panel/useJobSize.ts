// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useJobSize.ts — how many model fits a model or Validation block makes, how many
// values they go through, and how far it still runs by itself (DATA_MODEL.md §9.3).
//
// The engine counts and `validate` sends it (`vibechem_engine/api/limits.py`); nothing is estimated here.
import { useMemo } from "react";

import {
  TEST_BLOCKS,
  testsOf,
  usePipeline,
  VALIDATION_BLOCK,
  type ValidationTest,
} from "@/state/pipeline";
import { type NodeLimits, useProject } from "@/state/project";

export interface JobSize {
  fits: number;
  values: number;
  /** Up to how many rounds the block runs by itself; `null` where that is not known. */
  rounds: number | null;
}

type Test = Omit<ValidationTest, "id">;

/** Folds (times repeats) of a fold test; `null` where they depend on the data. */
function foldCount({ type, params = {} }: Test): number | null {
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

/**
 * Up to how many rounds the block runs by itself: permutation rounds if it has that test, else folds.
 * The fits grow in a straight line with them, so the engine's own count gives the slope. `null` where
 * it is not one line (combinations, several tests) or no limit is set.
 */
export function roundsWithin(
  { fits, values, fits_limit, values_limit }: NodeLimits,
  tests: readonly ValidationTest[],
): number | null {
  const [only, ...others] = tests;
  if (fits === null || !values || fits_limit === null || values_limit === null) return null;
  if (only === undefined || others.length > 0 || only.inner !== undefined) return null;
  const most = Math.min(fits_limit, Math.floor((values_limit * fits) / values));
  let each: number | null = 1;
  let rounds = foldCount(only);
  if (only.type === "permutation") {
    each = foldCount((only.params?.["folds"] as Test | undefined) ?? { type: "kfold" });
    rounds = Number(only.params?.["n_permutations"] ?? 100);
  }
  if (each === null || rounds === null || fits !== each * rounds + 1) return null;
  const within = Math.floor((most - 1) / each);
  return within < 1 ? null : within;
}

/** `null` for a block that fits no model, and until the engine has counted. */
export function useJobSize(nodeId: string): JobSize | null {
  const data = usePipeline((s) => s.nodes.find((n) => n.id === nodeId)?.data);
  const limits = useProject((s) => s.checked?.limits?.[nodeId]);
  return useMemo(() => {
    if (data === undefined || limits === undefined) return null;
    const validates = data.blockId === VALIDATION_BLOCK;
    const { fits, values } = limits;
    if (!validates && !data.blockId.startsWith("model.")) return null;
    if (fits === null || values === null) return null;
    return { fits, values, rounds: validates ? roundsWithin(limits, testsOf(data)) : null };
  }, [data, limits]);
}
