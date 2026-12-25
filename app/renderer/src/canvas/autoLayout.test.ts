// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas auto-layout: no overlapping blocks, left-to-right flow, one undoable action (T6.17a).
import type { Edge, XYPosition } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import type { PipelineFile, PipelineNode } from "@/state/pipeline";
import { usePipeline } from "@/state/pipeline";

import { autoLayout } from "./autoLayout";

const SIZE = { width: 192, height: 112 };

const node = (id: string): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId: "preprocess.snv" },
  measured: SIZE,
});
const edge = (id: string, source: string, target: string): Edge => ({ id, source, target });

const rect = (at: XYPosition) => ({
  left: at.x,
  top: at.y,
  right: at.x + SIZE.width,
  bottom: at.y + SIZE.height,
});
const overlaps = (a: XYPosition, b: XYPosition) => {
  const [ra, rb] = [rect(a), rect(b)];
  return ra.left < rb.right && ra.right > rb.left && ra.top < rb.bottom && ra.bottom > rb.top;
};

describe("autoLayout", () => {
  it("returns no positions for an empty pipeline", () => {
    expect(autoLayout([], [])).toEqual({});
  });

  it("places disconnected and branched DAG nodes without overlapping", () => {
    const nodes = ["a", "b", "c", "d", "x", "y"].map(node);
    const edges = [edge("e1", "a", "b"), edge("e2", "a", "c"), edge("e3", "c", "d")];
    const positions = autoLayout(nodes, edges);
    for (const a of nodes) {
      for (const b of nodes) {
        if (a.id >= b.id) continue;
        const [pa, pb] = [positions[a.id], positions[b.id]];
        expect(pa).toBeDefined();
        expect(pb).toBeDefined();
        if (pa === undefined || pb === undefined) continue;
        expect(overlaps(pa, pb)).toBe(false);
      }
    }
  });

  it("puts upstream blocks to the left of downstream blocks", () => {
    const nodes = ["a", "b", "c"].map(node);
    const edges = [edge("e1", "a", "b"), edge("e2", "b", "c")];
    const positions = autoLayout(nodes, edges);
    const [a, b, c] = [positions["a"], positions["b"], positions["c"]];
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();
    if (a === undefined || b === undefined || c === undefined) return;
    expect(a.x).toBeLessThan(b.x);
    expect(b.x).toBeLessThan(c.x);
  });

  it("rounds positions to integer canvas coordinates", () => {
    const positions = autoLayout([node("a"), node("b")], [edge("e1", "a", "b")]);
    for (const at of Object.values(positions)) {
      expect(Number.isInteger(at.x)).toBe(true);
      expect(Number.isInteger(at.y)).toBe(true);
    }
  });

  it("moves a group as one box: its blocks keep their places in it, and nothing lies on it", () => {
    const nodes = ["data", "a", "b", "pls", "out"].map(node);
    const box = {
      id: "g",
      width: 900,
      height: 400,
      places: { a: { x: 38, y: 36 }, b: { x: 38, y: 200 } },
    };
    // The wires enter at one block and leave at the other; one between two blocks inside is no way.
    const edges = [
      edge("e1", "data", "a"),
      edge("e2", "a", "b"),
      edge("e3", "b", "pls"),
      edge("e4", "pls", "out"),
    ];
    const at = autoLayout(nodes, edges, [box]);
    const [g, a, b, data, pls] = ["g", "a", "b", "data", "pls"].map((id) => at[id]) as XYPosition[];
    if (!g || !a || !b || !data || !pls) throw new Error("not placed");
    expect([a.x - g.x, a.y - g.y]).toEqual([38, 36]);
    expect([b.x - g.x, b.y - g.y]).toEqual([38, 200]);
    expect(data.x + SIZE.width).toBeLessThan(g.x);
    expect(pls.x).toBeGreaterThan(g.x + box.width);
  });

  it("places an empty group too", () => {
    const at = autoLayout([node("a")], [edge("e1", "a", "g")], [
      { id: "g", width: 220, height: 112, places: {} },
    ]); // prettier-ignore
    expect(at["g"]?.x).toBeGreaterThan((at["a"]?.x ?? 0) + SIZE.width);
  });

  it("is one undoable action through pipeline.place", () => {
    const doc: PipelineFile = {
      pipeline_id: "ppl_auto",
      name: "Layout",
      revision: 1,
      format_version: 3,
      created_at: "2026-12-16T00:00:00Z",
      updated_at: "2026-12-16T00:00:00Z",
      groups: [],
      frames: [],
      nodes: [
        {
          node_id: "nd_1",
          block_id: "preprocess.snv",
          block_version: "1.0.0",
          params: {},
          position: { x: 500, y: 300 },
          label: null,
        },
        {
          node_id: "nd_2",
          block_id: "model.pls",
          block_version: "1.0.0",
          params: {},
          position: { x: 400, y: 200 },
          label: null,
        },
      ],
      edges: [
        {
          edge_id: "eg_3",
          from_node: "nd_1",
          from_port: "out",
          to_node: "nd_2",
          to_port: "in",
        },
      ],
    };
    usePipeline.getState().load(doc);
    const before = usePipeline.getState().nodes.map((n) => ({
      id: n.id,
      position: { ...n.position },
    }));
    const history = usePipeline.temporal.getState();
    expect(history.pastStates).toHaveLength(0);

    const now = usePipeline.getState();
    usePipeline.getState().place(autoLayout(now.nodes, now.edges));
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    expect(usePipeline.getState().nodes.map((n) => n.position)).not.toEqual(
      before.map((n) => n.position),
    );

    usePipeline.temporal.getState().undo();
    expect(
      usePipeline.getState().nodes.map((n) => ({ id: n.id, position: { ...n.position } })),
    ).toEqual(before);
  });
});
