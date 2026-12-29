// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/blockFacts.test.ts — what holds a block up when the wires run through
// executable groups, side branches and failed runs (the plain chain is in LibraryNode.test.tsx).
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";
import type { ExecGroup, PipelineNode } from "@/state/pipeline";

import { blockFacts, checkByNode, wiredPorts } from "./blockFacts";

const BLOCKS = [
  { block_id: "data.dataset", inputs: [] },
  { block_id: "step", inputs: [{ port_id: "spectra", required: true }] },
  {
    block_id: "join",
    inputs: [
      { port_id: "a", required: true },
      { port_id: "b", required: false },
    ],
  },
] as unknown as BlockSummary[];
const node = (id: string, blockId = "step", y = 0): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y },
  data: { blockId, label: id, params: { dataset_id: "ds_1" } },
});
const wire = (source: string, target: string, targetHandle = "spectra"): Edge => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  sourceHandle: "spectra",
  target,
  targetHandle,
});
const facts = (
  nodes: PipelineNode[],
  edges: Edge[],
  {
    groups = [],
    failed = "",
    stale = [] as string[],
  }: Partial<{
    groups: ExecGroup[];
    failed: string;
    stale: string[];
  }> = {},
) => {
  const all = blockFacts(nodes, edges, groups, BLOCKS, { issues: [], staleNodes: stale }, failed);
  return {
    missing: (id: string) => all.get(id)?.missing.map((p) => p.port_id),
    blockedBy: (id: string) => all.get(id)?.blockedBy?.label,
  };
};

describe("blockFacts", () => {
  const nodes = [node("data", "data.dataset"), node("a"), node("b"), node("after")];
  const groups: ExecGroup[] = [{ group_id: "grp_1", kind: "best_of", members: ["a", "b"] }];

  it("asks for the wire of a group at its first block only, and any wire in feeds all", () => {
    const open = facts(nodes, [wire("b", "after")], { groups });
    expect([open.missing("a"), open.missing("b")]).toEqual([["spectra"], []]);
    expect([open.blockedBy("b"), open.blockedBy("after")]).toEqual(["a", "a"]);
    const fed = facts(nodes, [wire("data", "b"), wire("b", "after")], { groups });
    expect([fed.missing("a"), fed.missing("b")]).toEqual([[], []]);
    expect(fed.blockedBy("after")).toBeUndefined();
  });

  it("names a failed block, unless its result is only out of date or one before it is locked", () => {
    const edges = [wire("data", "a"), wire("a", "b"), wire("b", "after")];
    expect(facts(nodes, edges, { failed: "b" }).blockedBy("after")).toBe("b");
    expect(facts(nodes, edges, { failed: "b" }).blockedBy("b")).toBeUndefined();
    expect(facts(nodes, edges, { failed: "b", stale: ["b"] }).blockedBy("after")).toBeUndefined();
    expect(facts(nodes, edges.slice(1), { failed: "b" }).blockedBy("after")).toBe("a");
  });

  it("ends in a file whose wires make a loop", () => {
    const loop = [wire("a", "b"), wire("b", "a")];
    expect(facts(nodes, loop).blockedBy("a")).toBeUndefined();
  });

  it("names the locked block before such a loop for every block of it", () => {
    const loop = [wire("b", "a", "b"), wire("c", "a", "a"), wire("a", "b")];
    const all = facts([node("a", "join"), node("b"), node("c")], loop);
    expect(all.missing("c")).toEqual(["spectra"]);
    expect([all.blockedBy("a"), all.blockedBy("b")]).toEqual(["c", "c"]);
    // A failed block of the loop holds up the other one, not itself.
    const ends = facts([node("a"), node("b")], [wire("b", "a"), wire("a", "b")], { failed: "a" });
    expect([ends.blockedBy("a"), ends.blockedBy("b")]).toEqual([undefined, "a"]);
  });

  it("orders the ports of a block by the blocks at the other end", () => {
    const all = [node("low", "step", 90), node("high", "step", 10), node("j", "join")];
    const ports = wiredPorts([wire("low", "j", "a"), wire("high", "j", "b")], all);
    expect(ports.get("j")).toEqual({ left: ["b", "a"], right: [] });
    expect(ports.get("low")).toEqual({ left: [], right: ["spectra"] });
  });

  it("keeps the issues of a block that a new check says the same about, whatever field differs", () => {
    const issue = (node_id: string, params: object = {}, message_key = "errors.x") =>
      ({ node_id, code: "X", severity: "warning", message_key, params }) as never;
    const check = (...issues: never[]) => checkByNode({ issues, staleNodes: [] }).issues;
    const first = check(issue("a"), issue("b"), issue("c"));
    const next = check(issue("a"), issue("b", { limit: 2 }), issue("c", {}, "errors.y"));
    expect(next.get("a")).toBe(first.get("a"));
    expect(next.get("b")).toEqual([issue("b", { limit: 2 })]);
    expect(next.get("c")).toEqual([issue("c", {}, "errors.y")]);
    expect(check(issue("b")).has("a")).toBe(false);
  });
});
