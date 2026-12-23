// SPDX-License-Identifier: GPL-3.0-or-later
// The job size of model and validation blocks: the counts of `vibechem_engine/api/limits.py`.
import { describe, expect, it } from "vitest";

import type { Dataset } from "@/drawer/useDatasets";
import type { BlockDetail } from "@/inspector/schema";

import { jobSizeOf } from "./useJobSize";

const DATASETS = [
  {
    dataset_id: "ds_1",
    n_samples: 60,
    n_variables: 700,
    outputs: [{ port_id: "mir", n_variables: 100 }],
  },
  { dataset_id: "ds_2", n_samples: 9000, n_variables: 9000, outputs: [] },
] as unknown as Dataset[];
const detail = (...params: object[]) => ({ params }) as unknown as Pick<BlockDetail, "params">;
const SPACE = [
  [null, { block_id: "preprocess.snv" }],
  [{}, {}, {}],
];
const edge = (source: string, target: string, targetHandle: string, sourceHandle = "spectra") => ({
  id: `${source}-${target}`,
  source,
  target,
  sourceHandle,
  targetHandle,
});

/** Data → SNV → PLS → a validation block with 4 folds. */
const size = (
  target: string,
  own?: Pick<BlockDetail, "params">,
  { params = {}, folds = { blockId: "validate.kfold", params: { k: 4 } }, port = "spectra" } = {},
) =>
  jobSizeOf(
    target === "model.pls" ? "nd_pls" : "nd_v",
    {
      nd_data: { blockId: "data.dataset", params: { dataset_id: "ds_1" } },
      nd_other: { blockId: "data.dataset", params: { dataset_id: "ds_2" } },
      nd_snv: { blockId: "preprocess.snv" },
      nd_pls: { blockId: "model.pls" },
      nd_folds: folds,
      nd_v: { blockId: target, params },
    },
    [
      edge("nd_data", "nd_snv", "spectra", port),
      edge("nd_snv", "nd_pls", "spectra"),
      edge("nd_pls", "nd_v", "model", "model"),
      edge("nd_folds", "nd_v", "folds", "folds"),
    ],
    DATASETS,
    own,
  );

describe("jobSizeOf", () => {
  it("counts one fit for a model, of the output that is wired", () => {
    expect(size("model.pls")).toEqual({ fits: 1, values: 42_000 });
    expect(size("model.pls", undefined, { port: "mir" })).toEqual({ fits: 1, values: 6000 });
  });

  it("counts the folds and the final fit of a validation", () => {
    expect(size("validate.cv", detail())).toEqual({ fits: 5, values: 210_000 });
    const fits = (blockId: string, params = {}) =>
      size("validate.cv", detail(), { folds: { blockId, params: params as { k: number } } })?.fits;
    expect(fits("validate.repeated_kfold", { k: 3 })).toBe(16);
    expect(fits("validate.monte_carlo")).toBe(21);
    expect(fits("validate.loo")).toBe(61);
  });

  it("multiplies by permutations and by searched combinations, defaults included", () => {
    const n = { param_id: "n_permutations", default: 100 };
    expect(size("validate.permutation", detail(n))?.fits).toBe(401);
    expect(size("validate.permutation", detail(n), { params: { n_permutations: 10 } })?.fits).toBe(
      41,
    );
    const space = { param_id: "search_space", default: SPACE };
    expect(size("validate.grid_search", detail(space))?.fits).toBe(25);
    const inner = { param_id: "inner_folds", default: { block_id: "validate.kfold", params: {} } };
    expect(size("validate.nested_cv", detail(space, inner))?.fits).toBe(5 * (5 * 6 + 1));
  });

  it("is unknown without folds, and for a block that fits nothing", () => {
    const folds = { blockId: "data.select", params: { k: 1 } };
    expect(size("validate.cv", detail(), { folds })).toBeNull();
    expect(size("validate.test_set", detail())).toBeNull();
    expect(
      jobSizeOf("nd_1", { nd_1: { blockId: "model.pls" } }, [], DATASETS, undefined),
    ).toBeNull();
  });
});
