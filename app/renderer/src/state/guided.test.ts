// SPDX-License-Identifier: GPL-3.0-or-later
// Guided view helpers (T6.16): topological step order and replicate-split warnings.
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import type { PipelineNode } from "./pipeline";

import { GROUP_BLIND_BLOCKS, guidedOrder, replicateWarnings } from "./guided";

function node(
  id: string,
  blockId: string,
  x = 0,
  y = 0,
  params?: PipelineNode["data"]["params"],
): PipelineNode {
  return {
    id,
    type: "library",
    position: { x, y },
    data: { blockId, ...(params !== undefined ? { params } : {}) },
  };
}

function edge(source: string, target: string): Edge {
  return { id: `e_${source}_${target}`, source, target };
}

const ids = (nodes: readonly PipelineNode[]) => nodes.map((n) => n.id);

describe("guidedOrder", () => {
  it("orders a chain from source to sink regardless of input order", () => {
    const a = node("a", "data.dataset");
    const b = node("b", "prep.snv", 0, -10);
    const c = node("c", "model.pls", 0, -20);
    const edges = [edge("b", "c"), edge("a", "b")];
    expect(ids(guidedOrder([c, b, a], edges))).toEqual(["a", "b", "c"]);
  });

  it("orders a diamond and breaks ties by position then id", () => {
    const a = node("a", "data.dataset", 0, 0);
    const b = node("b", "prep.snv", 50, 0);
    const c = node("c", "prep.msc", 10, 0);
    const d = node("d", "model.pls", 0, 0);
    const edges = [edge("a", "b"), edge("a", "c"), edge("b", "d"), edge("c", "d")];
    expect(ids(guidedOrder([d, b, c, a], edges))).toEqual(["a", "c", "b", "d"]);
  });

  it("breaks ties by y then id when x is equal", () => {
    const low = node("n_low", "prep.snv", 0, 100);
    const highB = node("n_b", "prep.snv", 0, 0);
    const highA = node("n_a", "prep.snv", 0, 0);
    expect(ids(guidedOrder([low, highB, highA], []))).toEqual(["n_a", "n_b", "n_low"]);
  });

  it("appends nodes left by a cycle in stable position order", () => {
    const a = node("a", "prep.a", 20, 0);
    const b = node("b", "prep.b", 10, 0);
    const c = node("c", "prep.c", 30, 0);
    const d = node("d", "data.dataset", 0, 0);
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a")];
    expect(ids(guidedOrder([c, a, b, d], edges))).toEqual(["d", "b", "a", "c"]);
  });

  it("is deterministic, repeatable and never mutates its inputs", () => {
    const nodes = [node("b", "prep.snv", 0, 0), node("a", "data.dataset", 0, 0)];
    const edges = [edge("a", "b")];
    const before = JSON.stringify({ nodes, edges });
    const first = ids(guidedOrder(nodes, edges));
    const second = ids(guidedOrder(nodes, edges));
    expect(first).toEqual(["a", "b"]);
    expect(second).toEqual(first);
    expect(JSON.stringify({ nodes, edges })).toBe(before);
  });

  it("ignores edges whose endpoints are not in the node list", () => {
    const a = node("a", "data.dataset");
    expect(ids(guidedOrder([a], [edge("ghost", "a")]))).toEqual(["a"]);
  });
});

describe("replicateWarnings", () => {
  const grouped = new Map([["ds_groups", 4]]);

  it("lists the four group-blind fold blocks", () => {
    expect([...GROUP_BLIND_BLOCKS].sort()).toEqual([
      "validate.contiguous_blocks",
      "validate.kfold",
      "validate.repeated_kfold",
      "validate.venetian_blinds",
    ]);
  });

  it("warns for k-fold downstream of a grouped dataset", () => {
    const nodes = [
      node("ds", "data.dataset", 0, 0, { dataset_id: "ds_groups" }),
      node("snv", "prep.snv", 0, 0),
      node("fold", "validate.kfold", 0, 0),
    ];
    const edges = [edge("ds", "snv"), edge("snv", "fold")];
    expect(replicateWarnings(nodes, edges, grouped)).toEqual([{ nodeId: "fold", nGroups: 4 }]);
  });

  it("does not warn for group k-fold", () => {
    const nodes = [
      node("ds", "data.dataset", 0, 0, { dataset_id: "ds_groups" }),
      node("fold", "validate.group_kfold", 0, 0),
    ];
    expect(replicateWarnings(nodes, [edge("ds", "fold")], grouped)).toEqual([]);
  });

  it("does not warn for an ungrouped dataset", () => {
    const nodes = [
      node("ds", "data.dataset", 0, 0, { dataset_id: "ds_plain" }),
      node("fold", "validate.kfold", 0, 0),
    ];
    expect(replicateWarnings(nodes, [edge("ds", "fold")], new Map())).toEqual([]);
  });

  it("does not warn when no grouped dataset is upstream of k-fold", () => {
    const nodes = [
      node("ds", "data.dataset", 0, 0, { dataset_id: "ds_plain" }),
      node("other", "data.dataset", 0, 0, { dataset_id: "ds_groups" }),
      node("fold", "validate.kfold", 0, 0),
    ];
    expect(replicateWarnings(nodes, [edge("ds", "fold")], grouped)).toEqual([]);
  });

  it("checks monte_carlo group_aware: true is silent, false warns", () => {
    const ds = node("ds", "data.dataset", 0, 0, { dataset_id: "ds_groups" });
    const on = [ds, node("fold", "validate.monte_carlo", 0, 0, { group_aware: true })];
    const edges = [edge("ds", "fold")];
    expect(replicateWarnings(on, edges, grouped)).toEqual([]);
    const off = [ds, node("fold", "validate.monte_carlo", 0, 0, { group_aware: false })];
    expect(replicateWarnings(off, edges, grouped)).toEqual([{ nodeId: "fold", nGroups: 4 }]);
  });

  it("reports the largest group count and orders warnings by node id", () => {
    const nodes = [
      node("ds1", "data.dataset", 0, 0, { dataset_id: "ds_a" }),
      node("ds2", "data.dataset", 0, 0, { dataset_id: "ds_b" }),
      node("fold_b", "validate.venetian_blinds", 0, 0),
      node("fold_a", "validate.contiguous_blocks", 0, 0),
    ];
    const edges = [edge("ds1", "fold_a"), edge("ds2", "fold_a"), edge("ds2", "fold_b")];
    const datasets = new Map([
      ["ds_a", 3],
      ["ds_b", 7],
    ]);
    expect(replicateWarnings(nodes, edges, datasets)).toEqual([
      { nodeId: "fold_a", nGroups: 7 },
      { nodeId: "fold_b", nGroups: 7 },
    ]);
  });
});
