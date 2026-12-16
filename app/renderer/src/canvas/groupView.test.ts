// SPDX-License-Identifier: GPL-3.0-or-later
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import type { Group, PipelineNode } from "@/state/pipeline";

import { groupView, outerPorts } from "./groupView";

const node = (id: string, x: number): PipelineNode => ({
  id,
  type: "library",
  position: { x, y: 0 },
  data: { blockId: "b" },
  measured: { width: 100, height: 50 },
});
const edge = (id: string, source: string, target: string): Edge => ({
  id,
  source,
  sourceHandle: "out",
  target,
  targetHandle: "in",
});
const NODES = [node("a", 0), node("b", 200), node("c", 400), node("d", 600)];
const EDGES = [edge("e1", "a", "b"), edge("e2", "b", "c"), edge("e3", "c", "d")];
const group = (collapsed: boolean): Group => ({
  group_id: "grp_1",
  label: "G",
  node_ids: ["b", "c"],
  promoted_params: [],
  collapsed,
});

describe("outerPorts", () => {
  it("takes the ends of the edges that cross the group", () => {
    const ports = outerPorts(group(true), EDGES);
    expect(ports.inputs.map((p) => p.handle)).toEqual(["b:in"]);
    expect(ports.outputs.map((p) => p.handle)).toEqual(["c:out"]);
  });
});

describe("groupView", () => {
  it("draws a collapsed group as one block with its edges moved onto it", () => {
    const view = groupView(NODES, EDGES, [group(true)], [], null);
    expect(view.nodes.map((n) => n.id).sort()).toEqual(["a", "d", "grp_1"]);
    expect(view.nodes.find((n) => n.id === "grp_1")).toMatchObject({ type: "collapsedGroup" });
    expect(view.edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([
      ["a", "out", "grp_1", "b:in"],
      ["grp_1", "c:out", "d", "in"],
    ]);
  });

  it("draws an expanded group as a region behind its blocks", () => {
    const view = groupView(NODES, EDGES, [group(false)], [], null);
    expect(view.nodes).toHaveLength(5);
    const region = view.nodes.find((n) => n.type === "region");
    expect(region).toMatchObject({ position: { x: 180, y: -40 }, width: 340, height: 110 });
    expect(view.edges).toHaveLength(3);
  });

  it("draws a frame around its blocks, and around a collapsed group that holds one", () => {
    const frame = { frame_id: "frm_2", label: "F", node_ids: ["a", "b"], color: null, notes: null };
    const flat = groupView(NODES, EDGES, [], [frame], null).nodes.find((n) => n.type === "region");
    expect(flat).toMatchObject({ position: { x: -20, y: -40 }, width: 340 });
    const folded = groupView(NODES, EDGES, [group(true)], [frame], null);
    expect(folded.nodes.filter((n) => n.type === "region")).toHaveLength(1);
  });

  it("shows only the blocks and edges of the entered group", () => {
    const view = groupView(NODES, EDGES, [group(true)], [], "grp_1");
    expect(view.nodes.map((n) => n.id)).toEqual(["b", "c"]);
    expect(view.edges.map((e) => e.id)).toEqual(["e2"]);
  });
});
