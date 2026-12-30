// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/modelTarget.test.ts — what the tags under a card say.
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";
import type { ExecGroup, PipelineNode } from "@/state/pipeline";

import { feedingDatasetIds, modelTask, readsTestPart, targetNames } from "./modelTarget";

const node = (id: string, blockId: string, params?: Record<string, unknown>): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId, params: params as PipelineNode["data"]["params"] },
});
const wire = (source: string, target: string, targetHandle = "spectra"): Edge => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  sourceHandle: "spectra",
  target,
  targetHandle,
});
const block = (blockId: string, requires: string[], blockClass = "model") =>
  ({
    block_id: blockId,
    block_class: blockClass,
    inputs: [{ port_id: "spectra", requires }],
  }) as unknown as Pick<BlockSummary, "block_class" | "inputs">;

describe("modelTask", () => {
  it("tells a regression model, a classifier and a non-model apart", () => {
    expect(modelTask(block("model.pls", ["y"]))).toBe("regression");
    expect(modelTask(block("model.plsda", ["classes"]))).toBe("classification");
    expect(modelTask(block("model.simca", ["classes"]))).toBe("classification");
    expect(modelTask(block("preprocess.snv", ["y"], "preprocess"))).toBeNull();
    expect(modelTask(block("model.unknown", []))).toBeNull();
    expect(modelTask(undefined)).toBeNull();
  });
});

describe("feedingDatasetIds", () => {
  const datasets = [
    node("data", "data.dataset", { dataset_id: "ds_1" }),
    node("snv", "preprocess.snv"),
    node("pls", "model.pls"),
  ];

  it("finds a dataset behind preprocessing, and inside an executable group", () => {
    const edges = [wire("data", "snv"), wire("snv", "pls")];
    expect(feedingDatasetIds("pls", datasets, edges, [])).toEqual(["ds_1"]);
    const groups = [
      { group_id: "grp_1", kind: "one_of", members: ["snv", "pls"], folded: false },
    ] as unknown as ExecGroup[];
    expect(feedingDatasetIds("pls", datasets, [wire("data", "snv")], groups)).toEqual(["ds_1"]);
  });

  it("is empty for an unconnected model block or a placeholder dataset", () => {
    expect(feedingDatasetIds("pls", [node("pls", "model.pls")], [], [])).toEqual([]);
    expect(
      feedingDatasetIds(
        "pls",
        [node("data", "data.dataset", { dataset_id: "dataset" }), node("pls", "model.pls")],
        [wire("data", "pls")],
        [],
      ),
    ).toEqual([]);
  });

  it("follows only a wired y port, which says where the target comes from", () => {
    const nodes = [
      node("spectra", "data.dataset", { dataset_id: "ds_x" }),
      node("lab", "data.dataset", { dataset_id: "ds_y" }),
      node("pls", "model.pls"),
    ];
    const edges = [wire("spectra", "pls"), wire("lab", "pls", "y")];
    expect(feedingDatasetIds("pls", nodes, edges, [])).toEqual(["ds_y"]);
  });

  it("keeps several upstream datasets in node order", () => {
    const nodes = [
      node("first", "data.dataset", { dataset_id: "ds_a" }),
      node("second", "data.dataset", { dataset_id: "ds_b" }),
      node("join", "data.average"),
      node("pls", "model.pls"),
    ];
    expect(
      feedingDatasetIds(
        "pls",
        nodes,
        [wire("first", "join"), wire("second", "join"), wire("join", "pls")],
        [],
      ),
    ).toEqual(["ds_a", "ds_b"]);
  });
});

describe("targetNames", () => {
  const ds = (y: string[], classes: string[] = []) => ({ y_columns: y, class_columns: classes });

  it("uses the chosen y_column, else the Y columns in order", () => {
    const datasets = [ds(["octane", "protein"])];
    expect(targetNames("regression", undefined, datasets)).toEqual(["octane", "protein"]);
    expect(targetNames("regression", { y_column: "  protein  " }, datasets)).toEqual(["protein"]);
    expect(targetNames("regression", { y_column: "" }, datasets)[0]).toBe("octane");
  });

  it("names the class column of a classifier", () => {
    const datasets = [ds(["octane"], ["Variety"])];
    expect(targetNames("classification", undefined, datasets)).toEqual(["Variety"]);
    expect(targetNames("classification", { y_column: "octane" }, [ds([], ["Variety"])])).toEqual([
      "Variety",
    ]);
  });

  it("is empty without a model, data or named columns", () => {
    expect(targetNames(null, undefined, [ds(["octane"])])).toEqual([]);
    expect(targetNames("regression", undefined, [])).toEqual([]);
    expect(targetNames("regression", undefined, [ds([])])).toEqual([]);
    expect(targetNames("classification", undefined, [ds(["octane"])])).toEqual([]);
  });
});

describe("readsTestPart", () => {
  const nodes = [
    node("split", "split.kennard_stone"),
    node("other", "preprocess.snv"),
    node("pls", "model.pls"),
  ];
  const from = (source: string, sourceHandle: string): Edge => ({
    ...wire(source, "pls"),
    sourceHandle,
  });

  it("is true only for a wire from the test port of a Split block", () => {
    expect(readsTestPart("pls", nodes, [from("split", "test")])).toBe(true);
    expect(readsTestPart("pls", nodes, [from("split", "train")])).toBe(false);
    expect(readsTestPart("pls", nodes, [from("other", "test")])).toBe(false);
    expect(readsTestPart("other", nodes, [from("split", "test")])).toBe(false);
  });
});
