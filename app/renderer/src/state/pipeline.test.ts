// SPDX-License-Identifier: GPL-3.0-or-later
// Pipeline store: placing blocks and drawing edges.
import { describe, expect, it } from "vitest";

import { usePipeline } from "./pipeline";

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
});
