// SPDX-License-Identifier: GPL-3.0-or-later
// Pipeline store: placing blocks and drawing edges.
import { describe, expect, it } from "vitest";

import { type PipelineFile, toDocument, usePipeline } from "./pipeline";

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
      { x: 0, y: 160 },
      { x: 220, y: 160 },
    ]);
    const ids = [...nodes.map((n) => n.id), ...edges.map((e) => e.id)];
    expect(new Set(ids).size).toBe(4);
    expect(edges[0]).toMatchObject({ source: "nd_2", target: "nd_3", targetHandle: "spectra" });
  });

  const saved: PipelineFile = {
    pipeline_id: "ppl_1",
    name: "NIR",
    revision: 4,
    format_version: 1,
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
