// SPDX-License-Identifier: GPL-3.0-or-later
// Pipeline store: placing blocks and drawing edges.
import { beforeEach, describe, expect, it } from "vitest";

import { endBatch, type PipelineFile, startBatch, toDocument, usePipeline } from "./pipeline";

describe("usePipeline", () => {
  it("keeps drop points, puts clicked blocks on a grid, and gives unique ids", () => {
    const { add, connect } = usePipeline.getState();
    add("model.pls", { x: 5, y: 6 });
    add("preprocess.snv");
    add("preprocess.snv");
    connect({ source: "nd_2", sourceHandle: "spectra", target: "nd_3", targetHandle: "spectra" });
    const { nodes, edges } = usePipeline.getState();
    expect(nodes.map((n) => n.position)).toEqual([
      { x: 5, y: 6 },
      { x: 0, y: 90 },
      { x: 220, y: 90 },
    ]);
    const ids = [...nodes.map((n) => n.id), ...edges.map((e) => e.id)];
    expect(new Set(ids).size).toBe(4);
    expect(edges[0]).toMatchObject({ source: "nd_2", target: "nd_3", targetHandle: "spectra" });
  });

  const saved: PipelineFile = {
    pipeline_id: "ppl_1",
    name: "NIR",
    revision: 4,
    format_version: 2,
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:05:00Z",
    nodes: [
      {
        node_id: "nd_a",
        block_id: "preprocess.savgol",
        block_version: "1.0.0",
        params: { window: 15, deriv: 1 },
        position: { x: 80.5, y: 120 },
        label: "smooth",
      },
      {
        node_id: "nd_7",
        block_id: "model.pls",
        block_version: "1.0.0",
        params: {},
        position: { x: 300, y: 120 },
        label: null,
      },
    ],
    edges: [
      {
        edge_id: "eg_9",
        from_node: "nd_a",
        from_port: "spectra",
        to_node: "nd_7",
        to_port: "spectra",
      },
    ],
  };
  const versions = { "preprocess.savgol": "1.0.0", "model.pls": "1.0.0" };

  it("loads a saved pipeline and writes it back unchanged", () => {
    usePipeline.getState().load(saved);
    expect(toDocument(usePipeline.getState(), versions)).toEqual(saved);
  });

  it("gives blocks added after a load fresh ids, with empty params", () => {
    usePipeline.getState().load(saved);
    usePipeline.getState().add("preprocess.snv", { x: 0, y: 0 });
    const doc = toDocument(usePipeline.getState(), { ...versions, "preprocess.snv": "2.0.0" });
    expect(doc?.nodes[2]).toEqual({
      node_id: "nd_10",
      block_id: "preprocess.snv",
      block_version: "2.0.0",
      params: {},
      position: { x: 0, y: 0 },
      label: null,
    });
  });

  it("has no document before a pipeline is loaded or created", () => {
    usePipeline.setState({ meta: null });
    expect(toDocument(usePipeline.getState(), versions)).toBeNull();
  });
});

describe("undo history (UI_GUIDE.md §8)", () => {
  const empty: PipelineFile = {
    pipeline_id: "ppl_2",
    name: "empty",
    revision: 1,
    format_version: 2,
    created_at: "2026-12-07T00:00:00Z",
    updated_at: "2026-12-07T00:00:00Z",
    nodes: [],
    edges: [],
  };
  const history = () => usePipeline.temporal.getState();
  const state = () => usePipeline.getState();
  const ids = () => state().nodes.map((n) => n.id);

  beforeEach(() => {
    state().load(empty); // a load starts a fresh history
  });

  it("starts empty after a load, then undoes and redoes add and connect", () => {
    expect(history().pastStates).toHaveLength(0);
    state().add("preprocess.snv", { x: 0, y: 0 });
    state().add("model.pls", { x: 200, y: 0 });
    state().connect({
      source: "nd_1",
      sourceHandle: "spectra",
      target: "nd_2",
      targetHandle: "spectra",
    });
    history().undo();
    expect(state().edges).toHaveLength(0);
    history().undo();
    expect(ids()).toEqual(["nd_1"]);
    history().redo();
    history().redo();
    expect(ids()).toEqual(["nd_1", "nd_2"]);
    expect(state().edges).toHaveLength(1);
  });

  it("records no entry for selection or measured sizes", () => {
    state().add("preprocess.snv", { x: 0, y: 0 });
    state().onNodesChange([{ type: "select", id: "nd_1", selected: true }]);
    state().onNodesChange([
      { type: "dimensions", id: "nd_1", dimensions: { width: 100, height: 60 } },
    ]);
    expect(history().pastStates).toHaveLength(1);
  });

  it("makes a whole drag one entry", () => {
    state().add("preprocess.snv", { x: 0, y: 0 });
    startBatch();
    for (const x of [10, 20, 30]) {
      state().onNodesChange([
        { type: "position", id: "nd_1", position: { x, y: 0 }, dragging: true },
      ]);
    }
    state().onNodesChange([
      { type: "position", id: "nd_1", position: { x: 30, y: 0 }, dragging: false },
    ]);
    endBatch();
    expect(history().pastStates).toHaveLength(2);
    history().undo();
    expect(state().nodes[0]?.position).toEqual({ x: 0, y: 0 });
    history().redo();
    expect(state().nodes[0]?.position).toEqual({ x: 30, y: 0 });
  });

  it("makes a delete with its edges one entry, and a batch without change none", () => {
    state().add("preprocess.snv", { x: 0, y: 0 });
    state().add("model.pls", { x: 200, y: 0 });
    state().connect({
      source: "nd_1",
      sourceHandle: "spectra",
      target: "nd_2",
      targetHandle: "spectra",
    });
    startBatch();
    endBatch();
    expect(history().pastStates).toHaveLength(3);
    startBatch();
    state().onEdgesChange([{ type: "remove", id: "eg_3" }]);
    state().onNodesChange([{ type: "remove", id: "nd_2" }]);
    endBatch();
    expect(history().pastStates).toHaveLength(4);
    history().undo();
    expect(ids()).toEqual(["nd_1", "nd_2"]);
    expect(state().edges).toHaveLength(1);
  });

  it("drops a batch left open by the previous pipeline on load", () => {
    state().add("preprocess.snv", { x: 0, y: 0 });
    startBatch(); // e.g. a drag whose end never came
    state().load(empty);
    state().add("model.pls", { x: 0, y: 0 });
    endBatch();
    expect(history().pastStates).toHaveLength(1);
    history().undo();
    expect(ids()).toEqual([]);
  });

  it("duplicates blocks with their inner edges in one entry, selecting the copies", () => {
    expect(state().add("preprocess.snv", { x: 0, y: 0 })).toBe("nd_1");
    state().add("model.pls", { x: 200, y: 0 });
    state().add("model.pls", { x: 400, y: 0 });
    state().connect({
      source: "nd_1",
      sourceHandle: "spectra",
      target: "nd_2",
      targetHandle: "spectra",
    });
    state().connect({
      source: "nd_1",
      sourceHandle: "spectra",
      target: "nd_3",
      targetHandle: "spectra",
    });
    const before = history().pastStates.length;
    state().duplicate(["nd_1", "nd_2"]);
    expect(history().pastStates).toHaveLength(before + 1);
    const copies = state().nodes.filter((n) => n.selected === true);
    expect(copies.map((n) => [n.data.blockId, n.position])).toEqual([
      ["preprocess.snv", { x: 24, y: 24 }],
      ["model.pls", { x: 224, y: 24 }],
    ]);
    const [a, b] = copies.map((n) => n.id);
    // Only the edge between two copied blocks is copied.
    expect(state().edges.filter((e) => e.source === a)).toEqual([
      expect.objectContaining({ target: b, targetHandle: "spectra" }),
    ]);
    expect(new Set([...ids(), ...state().edges.map((e) => e.id)]).size).toBe(8); // 5 blocks, 3 edges
    history().undo();
    expect(ids()).toEqual(["nd_1", "nd_2", "nd_3"]);
  });

  it("places several blocks in one entry", () => {
    state().add("preprocess.snv", { x: 0, y: 0 });
    state().add("model.pls", { x: 200, y: 50 });
    state().place({ nd_1: { x: 0, y: 50 }, nd_2: { x: 200, y: 50 } });
    expect(state().nodes.map((n) => n.position.y)).toEqual([50, 50]);
    history().undo();
    expect(state().nodes.map((n) => n.position.y)).toEqual([0, 50]);
  });

  it("undoes a parameter change", () => {
    state().add("preprocess.savgol", { x: 0, y: 0 });
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, data: { ...n.data, params: { window: 21 } } })),
    }));
    history().undo();
    expect(state().nodes[0]?.data.params).toBeUndefined();
  });

  it("keeps at most 100 entries", () => {
    for (let i = 0; i < 105; i += 1) state().add("preprocess.snv", { x: i, y: 0 });
    expect(history().pastStates).toHaveLength(100);
  });
});
