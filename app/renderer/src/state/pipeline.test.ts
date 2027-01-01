// SPDX-License-Identifier: GPL-3.0-or-later
// Pipeline store: placing blocks and drawing edges.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";

import {
  addGroupInside,
  addSmart,
  addTest,
  applyCombination,
  branchTryCount,
  endBatch,
  type ExecGroup,
  flatTests,
  nodeTryCount,
  NOTE_MAX,
  pillCount,
  type PipelineFile,
  type PipelineNode,
  reanchored,
  setDataSource,
  setPillView,
  settingsOf,
  setValidationDefaults,
  standsInNest,
  startBatch,
  testsOf,
  testTypeOf,
  tiesOf,
  toDocument,
  usePills,
  usePipeline,
} from "./pipeline";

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
      { x: 220, y: 90 },
      { x: 440, y: 90 },
    ]);
    const ids = [...nodes.map((n) => n.id), ...edges.map((e) => e.id)];
    expect(new Set(ids).size).toBe(4);
    expect(edges[0]).toMatchObject({ source: "nd_2", target: "nd_3", targetHandle: "spectra" });
  });

  const saved: PipelineFile = {
    pipeline_id: "ppl_1",
    name: "NIR",
    revision: 4,
    format_version: 3,
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:05:00Z",
    groups: [],
    frames: [],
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
    format_version: 3,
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

  it("places a clicked block in a free grid slot instead of on an existing block", () => {
    state().add("preprocess.snv", { x: 0, y: 90 });
    state().add("model.pls");
    expect(state().nodes[1]?.position).toEqual({ x: 220, y: 90 });
    expect(state().unplaced).toBe(2);
    state().add("model.pls");
    expect(state().nodes[2]?.position).toEqual({ x: 440, y: 90 });
  });

  it("records no entry for selection or measured sizes", () => {
    state().add("preprocess.snv", { x: 0, y: 0 });
    state().onNodesChange([{ type: "select", id: "nd_1", selected: true }]);
    state().onNodesChange([
      { type: "dimensions", id: "nd_1", dimensions: { width: 100, height: 60 } },
    ]);
    expect(history().pastStates).toHaveLength(1);
  });

  it("draws the same wire only once", () => {
    const wire = { source: "a", sourceHandle: "x", target: "b", targetHandle: "y" };
    usePipeline.setState({ edges: [] });
    usePipeline.getState().connect(wire);
    const { edges, next } = usePipeline.getState();
    const steps = usePipeline.temporal.getState().pastStates.length;
    usePipeline.getState().connect(wire);
    expect(usePipeline.getState().edges).toBe(edges);
    expect(usePipeline.getState().next).toBe(next);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(steps);
    usePipeline.getState().connect({ ...wire, targetHandle: "z" });
    expect(usePipeline.getState().edges).toHaveLength(2);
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

  describe("groups, frames and notes (T4.13b)", () => {
    const three = () => {
      for (let i = 0; i < 3; i += 1) state().add("preprocess.snv", { x: i * 200, y: 0 });
      return ["nd_1", "nd_2", "nd_3"];
    };

    it("groups blocks not yet grouped, ungroups, and undoes both", () => {
      const ids = three();
      expect(state().group(["nd_1"], "G")).toBeNull();
      const id = state().group(ids.slice(0, 2), "G");
      expect(state().groups).toEqual([
        {
          group_id: id,
          label: "G",
          node_ids: ["nd_1", "nd_2"],
          promoted_params: [],
          collapsed: false,
        },
      ]);
      // nd_2 is taken: only nd_3 is left, which is not a group.
      expect(state().group(["nd_2", "nd_3"], "H")).toBeNull();
      state().ungroup(id ?? "");
      expect(state().groups).toEqual([]);
      history().undo();
      expect(state().groups).toHaveLength(1);
    });

    it("promotes a parameter once and takes it back", () => {
      const id = state().group(three(), "G") ?? "";
      state().togglePromoted(id, "nd_2", "window");
      state().togglePromoted(id, "nd_9", "window"); // not in the group: ignored
      expect(state().groups[0]?.promoted_params).toEqual([{ node_id: "nd_2", param: "window" }]);
      state().togglePromoted(id, "nd_2", "window");
      expect(state().groups[0]?.promoted_params).toEqual([]);
    });

    it("drops deleted blocks from groups and frames, and empty ones with them", () => {
      const ids = three();
      const g = state().group(ids.slice(0, 2), "G") ?? "";
      state().togglePromoted(g, "nd_2", "window");
      state().addFrame(["nd_1"], "F");
      state().onNodesChange([
        { type: "remove", id: "nd_2" },
        { type: "remove", id: "nd_1" },
      ]);
      expect(state().groups).toEqual([]);
      expect(state().frames).toEqual([]);
    });

    it("dissolves a group left with one block", () => {
      state().group(three(), "G");
      state().onNodesChange([{ type: "remove", id: "nd_3" }]);
      expect(state().groups[0]?.node_ids).toEqual(["nd_1", "nd_2"]);
      state().onNodesChange([{ type: "remove", id: "nd_2" }]);
      expect(state().groups).toEqual([]);
    });

    it("keeps groups, frames and notes through load and toDocument", () => {
      three();
      const g = state().group(["nd_1", "nd_2"], "G") ?? "";
      state().setGroup(g, { collapsed: true });
      state().addFrame(["nd_3"], "F");
      state().setNote("nd_3", "  check ");
      usePipeline.setState({ meta: { ...META } });
      const doc = toDocument(state(), { "preprocess.snv": "1.0.0" });
      expect(doc?.groups?.[0]).toMatchObject({ label: "G", collapsed: true });
      expect(doc?.frames?.[0]).toMatchObject({ label: "F", node_ids: ["nd_3"] });
      expect(doc?.nodes[2]?.notes).toBe("  check ");
      state().load(doc as PipelineFile);
      expect(toDocument(state(), {})).toEqual(doc);
      expect(state().next).toBe(6); // ids after the groups and frames stay unique
    });

    it("removes a blank note and caps a long one", () => {
      three();
      state().setNote("nd_1", "x".repeat(2500));
      expect(state().nodes[0]?.data.notes).toHaveLength(2000);
      state().setNote("nd_1", "  ");
      expect(state().nodes[0]?.data.notes).toBeNull();
    });
  });

  describe("free canvas notes (annotations)", () => {
    const at = { x: 10, y: 20 };
    const to = { x: 110, y: 70 };

    it("adds, edits, removes and undoes text boxes and arrows, one entry each", () => {
      const text = state().addTextNote(at, "check the baseline");
      const arrow = state().addArrowNote(at, to);
      expect(state().annotations).toEqual([
        { id: "nt_1", kind: "text", x: 10, y: 20, text: "check the baseline" },
        { id: "nt_2", kind: "arrow", x1: 10, y1: 20, x2: 110, y2: 70 },
      ]);
      state().updateAnnotation(arrow, { x2: 200 });
      state().removeAnnotations([text]);
      expect(state().annotations).toEqual([
        { id: arrow, kind: "arrow", x1: 10, y1: 20, x2: 200, y2: 70 },
      ]);
      expect(history().pastStates).toHaveLength(4);
      history().undo();
      history().undo();
      expect(state().annotations).toMatchObject([{ id: text }, { id: arrow, x2: 110 }]);
      history().undo();
      history().undo();
      expect(state().annotations).toEqual([]);
      history().redo();
      expect(state().annotations).toMatchObject([{ id: text }]);
    });

    it("drops a text box whose text is edited to blank, and caps a long one", () => {
      const id = state().addTextNote(at, "x".repeat(NOTE_MAX + 5));
      expect(state().annotations[0]).toMatchObject({ text: "x".repeat(NOTE_MAX) });
      state().updateAnnotation(id, { text: "y".repeat(NOTE_MAX + 5) });
      expect(state().annotations[0]).toMatchObject({ text: "y".repeat(NOTE_MAX) });
      state().updateAnnotation(id, { text: " \n " });
      expect(state().annotations).toEqual([]);
    });

    it("duplicates notes a little lower right under new ids, in one entry", () => {
      const ids = [state().addTextNote(at, "a"), state().addArrowNote(at, to)];
      expect(state().duplicateAnnotations(ids)).toEqual(["nt_3", "nt_4"]);
      expect(state().annotations.slice(2)).toEqual([
        { id: "nt_3", kind: "text", x: 34, y: 44, text: "a" },
        { id: "nt_4", kind: "arrow", x1: 34, y1: 44, x2: 134, y2: 94 },
      ]);
      history().undo();
      expect(state().annotations).toHaveLength(2);
    });

    it("saves and loads notes, and never reuses their ids", () => {
      const doc: PipelineFile = {
        ...empty,
        groups: [],
        frames: [],
        annotations: [{ id: "nt_12", kind: "text", x: 1, y: 2, text: "keep" }],
      };
      state().load(doc);
      expect(toDocument(state(), {})).toEqual(doc);
      expect(state().addArrowNote(at, to)).toBe("nt_13");
      state().load(empty);
      expect(state().annotations).toEqual([]);
    });
  });

  describe("smart placement", () => {
    const port = (port_id: string, port_type: string) =>
      ({ port_id, port_type, required: true, multiple: false }) as never;
    const block = (block_id: string, inputs: never[], outputs: never[]) =>
      ({ block_id, inputs, outputs }) as unknown as BlockSummary;
    const spectra = port("spectra", "Spectra");
    const blocks = [
      block("data.dataset", [], [spectra]),
      block("preprocess.snv", [spectra], [spectra]),
      block("split.random", [spectra], [port("train", "Spectra"), port("test", "Spectra")]),
      block("model.pls", [spectra], [port("model", "Model")]),
    ];
    const smart = (id: string, center?: { x: number; y: number }) =>
      addSmart(id, { blocks, compatibility: [], center });
    const pick = (id: string) => {
      state().onNodesChange([{ type: "select", id, selected: true }]);
    };
    const place = (id: string) => state().nodes.find((n) => n.id === id)?.position;

    it("puts the block right of the one selected and connects it, in one entry", () => {
      const from = state().add("preprocess.snv", { x: 100, y: 50 });
      pick(from);
      const before = history().pastStates.length;
      const id = smart("model.pls");
      // Unmeasured blocks count as 192 px wide: 170 px would overlap the selected one.
      expect(place(id)).toEqual({ x: 312, y: 50 });
      expect(state().edges).toMatchObject([
        { source: from, sourceHandle: "spectra", target: id, targetHandle: "spectra" },
      ]);
      expect(history().pastStates).toHaveLength(before + 1);
      history().undo();
      expect(state().nodes).toHaveLength(1);
      expect(state().edges).toEqual([]);
    });

    it("steps 170 px from a narrow block, and down past what is there", () => {
      const from = state().add("preprocess.snv", { x: 0, y: 0 });
      state().onNodesChange([
        { type: "dimensions", id: from, dimensions: { width: 100, height: 60 } },
      ]);
      pick(from);
      const first = smart("model.pls");
      const second = smart("model.pls");
      expect(place(first)).toEqual({ x: 170, y: 0 });
      expect(place(second)).toEqual({ x: 170, y: 133 }); // ceil(112 + 20) + 1
    });

    it("terminates cleanly for fractional dragged y coordinates (B2)", () => {
      const from = state().add("preprocess.snv", { x: 10.4, y: 0.1 });
      state().onNodesChange([
        { type: "dimensions", id: from, dimensions: { width: 112, height: 58 } },
      ]);
      pick(from);
      const first = smart("model.pls");
      state().onNodesChange([
        { type: "dimensions", id: first, dimensions: { width: 112, height: 58 } },
      ]);
      const second = smart("model.pls");
      expect(place(second)?.y).toBeGreaterThan(place(first)?.y ?? 0);
    });

    it("does not guess between two outputs, or wire a block that takes nothing", () => {
      const from = state().add("split.random", { x: 0, y: 0 });
      pick(from);
      smart("model.pls");
      smart("data.dataset");
      expect(state().nodes).toHaveLength(3);
      expect(state().edges).toEqual([]);
    });

    it("takes the free place nearest the centre of the view", () => {
      const center = { x: 1000, y: 800 };
      const first = smart("preprocess.snv", center);
      expect(place(first)).toEqual({ x: 904, y: 744 }); // centred on it
      const second = place(smart("preprocess.snv", center));
      expect(second).toEqual({ x: 904, y: 914 }); // one row away is nearer than one column
      expect(state().edges).toEqual([]);
    });

    it("falls back to the grid without a centre", () => {
      expect(place(smart("preprocess.snv"))).toEqual({ x: 0, y: 90 });
      expect(place(smart("preprocess.snv"))).toEqual({ x: 220, y: 90 });
    });
  });
});

const META = {
  pipeline_id: "ppl_1",
  name: "NIR",
  revision: 1,
  format_version: 3 as const,
  created_at: "2026-12-05T10:00:00Z",
  updated_at: "2026-12-05T10:05:00Z",
};

describe("undo among many blocks (audit F21)", () => {
  it("puts back only what changed: the others stay the same objects, and all stay measured", () => {
    const measured = { width: 112, height: 58 };
    usePipeline.setState({ nodes: [], edges: [], groups: [], execGroups: [], frames: [], next: 1 });
    const { add, connect, onNodesChange } = usePipeline.getState();
    for (const x of [0, 200, 400]) add("preprocess.snv", { x, y: 0 });
    for (const [source, target] of [
      ["nd_1", "nd_2"],
      ["nd_2", "nd_3"],
    ] as const) {
      connect({ source, sourceHandle: "spectra", target, targetHandle: "spectra" });
    }
    onNodesChange(
      ["nd_1", "nd_2", "nd_3"].map((id) => ({ type: "dimensions", id, dimensions: measured })),
    );
    onNodesChange([{ type: "select", id: "nd_2", selected: true }]);
    usePipeline.temporal.getState().clear();
    const before = usePipeline.getState();
    before.place({ nd_3: { x: 400, y: 90 } });
    const moved = usePipeline.getState();
    usePipeline.temporal.getState().undo();
    const undone = usePipeline.getState();
    expect(undone.nodes.map((n) => n.position.y)).toEqual([0, 0, 0]);
    expect(undone.nodes[0]).toBe(before.nodes[0]);
    expect(undone.edges).toEqual(before.edges);
    expect(undone.edges[0]).toBe(before.edges[0]);
    expect(undone.nodes.map((n) => n.measured)).toEqual([measured, measured, measured]);
    expect(undone.nodes.some((n) => n.selected)).toBe(false); // as before: undo selects nothing
    usePipeline.temporal.getState().redo();
    const redone = usePipeline.getState();
    expect(redone.nodes[2]?.position).toEqual(moved.nodes[2]?.position);
    expect(redone.nodes[0]).toBe(before.nodes[0]);
    expect(usePipeline.temporal.getState().futureStates).toHaveLength(0);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
  });

  it("treats empty node/edge change lists as no-ops without notifying subscribers", () => {
    usePipeline.setState({ nodes: [], edges: [], groups: [], execGroups: [], frames: [], next: 1 });
    usePipeline.getState().add("preprocess.snv", { x: 0, y: 0 });
    const listener = vi.fn();
    const stop = usePipeline.subscribe(listener);
    usePipeline.getState().onNodesChange([]);
    usePipeline.getState().onEdgesChange([]);
    stop();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("setDataSource", () => {
  const wire = (id: string, sourceHandle: string, target: string, source = "data") => ({
    id,
    source,
    sourceHandle,
    target,
    targetHandle: "spectra",
  });
  const draw = (ports: string, edges: ReturnType<typeof wire>[]) => {
    const params = { dataset_id: "ds_1", ...(ports === "" ? {} : { output_ports: ports }) };
    const data = { blockId: "data.dataset", params };
    usePipeline.setState({
      nodes: [{ id: "data", type: "library", position: { x: 0, y: 0 }, data }],
      edges,
    });
    usePipeline.temporal.getState().clear();
  };
  const drawn = () => usePipeline.getState().edges.map((e) => `${e.id}:${String(e.sourceHandle)}`);
  const many = { dataset_id: "ds_2", outputs: [{ port_id: "nir" }, { port_id: "ch" }] };
  const one = { dataset_id: "ds_3", outputs: [{ port_id: "spectra" }] };

  it("leaves a wire on its lost port when the number of outputs changes", () => {
    draw("", [wire("a", "spectra", "x"), wire("b", "spectra", "y", "other")]);
    setDataSource("data", many);
    expect(drawn()).toEqual(["a:spectra", "b:spectra"]);
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({
      dataset_id: "ds_2",
      output_ports: "nir,ch",
    });
  });

  it("keeps a wire on the port of the same name, wherever that port is now", () => {
    draw("uv,ch,vis", [wire("a", "ch", "x"), wire("b", "uv", "y")]);
    setDataSource("data", many);
    expect(drawn()).toEqual(["a:ch", "b:uv"]);
  });

  it("follows ports that were renamed one for one, by place, but no other block's", () => {
    draw("uv,vis", [
      wire("a", "vis", "x"),
      wire("b", "uv", "y"),
      wire("c", "gone", "z"),
      wire("d", "uv", "z", "other"),
    ]);
    setDataSource("data", many);
    expect(drawn()).toEqual(["a:ch", "b:nir", "c:gone", "d:uv"]);
  });

  it("does not feed a lost port's branch from a range that was there before", () => {
    draw("ch,uv", [wire("a", "ch", "x"), wire("b", "uv", "y")]);
    setDataSource("data", many); // `ch` now has the place of `uv`
    expect(drawn()).toEqual(["a:ch", "b:uv"]);
  });

  it("keeps every wire when the ranges become one, and undoes it all at once", () => {
    draw("nir,ch", [wire("a", "nir", "x"), wire("b", "ch", "x"), wire("c", "ch", "y")]);
    setDataSource("data", one);
    expect(drawn()).toEqual(["a:nir", "b:ch", "c:ch"]);
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({ dataset_id: "ds_3" });
    usePipeline.temporal.getState().undo();
    expect(drawn()).toEqual(["a:nir", "b:ch", "c:ch"]);
  });
});

describe("values to try and executable groups", () => {
  const state = () => usePipeline.getState();
  const groupOf = (id: string) => state().execGroups.find((g) => g.group_id === id);
  const undoSteps = () => usePipeline.temporal.getState().pastStates.length;
  /** Steps `a` to `e` from left to right, wired in a row. */
  const steps = (execGroups: ExecGroup[] = []) => {
    const ids = ["a", "b", "c", "d", "e"];
    usePipeline.setState({
      nodes: ids.map((id, i) => ({
        id,
        type: "library" as const,
        position: { x: i * 200, y: 0 },
        data: { blockId: "preprocess.snv" },
      })),
      edges: ids
        .slice(1)
        .map((target, i) => ({ id: `eg_${target}`, source: ids[i] ?? "", target })),
      groups: [],
      execGroups,
      next: 50,
    });
    usePipeline.temporal.getState().clear();
  };
  const best = (group_id: string, members: string[], rest = {}): ExecGroup => ({
    group_id,
    kind: "best_of",
    members,
    ...rest,
  });
  /** What the file refuses: deeper than two levels, or a member of two groups (formats/pipeline.py). */
  const valid = () => {
    const { groups, execGroups } = state();
    const members = new Map(execGroups.map((g) => [g.group_id, g.members ?? []]));
    const all = [...members.values(), ...groups.map((g) => g.node_ids)].flat();
    const deep = [...members.values()].some((outer) =>
      outer.some((m) => members.get(m)?.some((inner) => members.has(inner))),
    );
    return !deep && new Set(all).size === all.length;
  };

  it("sets the values of one parameter in one undo step, beside those of the others", () => {
    steps();
    const tried = () => state().nodes[0]?.data.tryParams;
    state().setTryParam("a", "window", [5, 15]);
    state().setTryParam("a", "deriv", { from: 0, to: 2, step: 1 });
    state().setTryParam("a", "window", [5, 25]);
    expect(tried()).toEqual({ window: [5, 25], deriv: { from: 0, to: 2, step: 1 } });
    expect(undoSteps()).toBe(3);
    state().setTryParam("a", "window", [5, 25]);
    expect(undoSteps()).toBe(3);
    state().setTryParam("a", "window", null);
    state().setTryParam("a", "deriv", []);
    expect(tried()).toBeUndefined();
    usePipeline.temporal.getState().undo();
    expect(tried()).toEqual({ deriv: { from: 0, to: 2, step: 1 } });
  });

  it("sets only the options the kind of a group has, and no tie of a stranger", () => {
    steps([
      best("g1", ["a", "b"]),
      { group_id: "g2", kind: "one_of", members: ["c", "d"] },
      { group_id: "g3", kind: "all_of", members: ["e"] },
    ]);
    const patch = { allow_skip: false, allow_none: true };
    state().setExecGroupSettings("g1", { ...patch, ties: [["a", "b"], ["a", "e"]] }); // prettier-ignore
    expect(undoSteps()).toBe(1);
    state().setExecGroupSettings("g2", patch);
    state().setExecGroupSettings("g3", patch);
    expect(state().execGroups).toEqual([
      best("g1", ["a", "b"], { allow_skip: false, ties: [["a", "b"]] }),
      { group_id: "g2", kind: "one_of", members: ["c", "d"], allow_none: true },
      { group_id: "g3", kind: "all_of", members: ["e"] },
    ]);
    // One option leaves the others as they are.
    state().setExecGroupSettings("g1", { scaling_last: false });
    expect(groupOf("g1")).toMatchObject({ allow_skip: false, ties: [["a", "b"]] });
  });

  it("makes a group of some blocks of a group inside it, in their place", () => {
    steps([best("g1", ["a", "b", "c", "d"], { ties: [["a", "b"], ["c", "d"]] })]); // prettier-ignore
    const id = state().addExecGroup("one_of", ["b", "c"]);
    expect(groupOf("g1")).toMatchObject({ members: ["a", id, "d"], ties: [] });
    expect(groupOf(id)).toMatchObject({ kind: "one_of", members: ["b", "c"] });
    expect(undoSteps()).toBe(1);
    expect(valid()).toBe(true);
    // Two levels are the most: no group goes into the inner one.
    const third = state().addExecGroup("best_of", ["b", "c"]);
    expect(groupOf(third)?.members).toEqual([]);
    expect(valid()).toBe(true);
  });

  it("takes a whole group into a new one, but not a part of it, nor one that holds a group", () => {
    steps([best("g1", ["b", "c"])]);
    const outer = state().addExecGroup("best_of", ["a", "b", "c"]);
    expect(groupOf(outer)?.members).toEqual(["a", "g1"]);
    expect(state().edges.map((e) => e.id)).toEqual(["eg_d", "eg_e"]);
    expect(valid()).toBe(true);
    const third = state().addExecGroup("best_of", ["a", "b", "c", "d", "e"]);
    expect(groupOf(third)?.members).toEqual(["d", "e"]);
    expect(valid()).toBe(true);
    steps([best("g1", ["b", "c"])]);
    expect(groupOf(state().addExecGroup("best_of", ["a", "b"]))?.members).toEqual(["a"]);
    // A group alone in another one would choose nothing: an empty frame, as before.
    steps([best("g1", ["b", "c"])]);
    expect(groupOf(state().addExecGroup("best_of", ["b", "c"]))?.members).toEqual([]);
  });

  it("refuses members that the file refuses", () => {
    steps([best("g1", ["a", "g2"]), best("g2", ["b"]), best("g3", ["c"])]);
    state().setExecGroup("g2", { members: ["b", "g3"] }); // a third level
    state().setExecGroup("g3", { members: ["c", "g1", "g3", "b", "d", "d"] });
    expect(groupOf("g2")?.members).toEqual(["b"]);
    expect(groupOf("g3")?.members).toEqual(["c", "d"]);
    expect(valid()).toBe(true);
  });

  it("never leaves a block in a visual group and an executable one: that file cannot be saved", () => {
    steps();
    state().group(["a", "b", "c"], "Preprocessing");
    state().addExecGroup("best_of", ["c", "d"]);
    expect(state().groups[0]?.node_ids).toEqual(["a", "b"]);
    expect(valid()).toBe(true);
    state().setExecGroup("grp_51", { members: ["c", "d", "b"] });
    expect(state().groups).toEqual([]); // one block is no group
    expect(state().group(["b", "c", "d"], "Again")).toBeNull();
    expect(valid()).toBe(true);
    usePipeline.temporal.getState().undo();
    expect(state().groups[0]?.node_ids).toEqual(["a", "b"]);
  });

  const tiesNow = () => tiesOf(groupOf("g1") as ExecGroup, state().execGroups, state().edges);

  it("ties and unties two members, each in one undo step", () => {
    steps([best("g1", ["a", "b", "c"])]);
    usePipeline.setState({ edges: [] });
    usePipeline.temporal.getState().clear();
    state().toggleTie("g1", ["a", "b"]);
    state().toggleTie("g1", ["b", "c"]);
    expect(tiesNow()).toEqual([["a", "b"], ["b", "c"]]); // prettier-ignore
    expect(undoSteps()).toBe(2);
    state().toggleTie("g1", ["a", "b"]);
    expect(tiesNow()).toEqual([["b", "c"]]);
    // Nobody is tied to a stranger or to itself.
    state().toggleTie("g1", ["a", "e"]);
    state().toggleTie("g1", ["a", "a"]);
    expect(tiesNow()).toEqual([["b", "c"]]);
    expect(undoSteps()).toBe(3);
  });

  it("lets a new tie take the place of those in its way, also of one that closes a loop", () => {
    const tied = (ties: [string, string][], next: [string, string]) => {
      steps([best("g1", ["a", "b", "c"], { ties })]);
      usePipeline.setState({ edges: [] });
      state().toggleTie("g1", next);
      return tiesNow();
    };
    expect(tied([["a", "b"]], ["a", "c"])).toEqual([["a", "c"]]);
    expect(tied([["a", "b"]], ["c", "b"])).toEqual([["c", "b"]]);
    expect(tied([["a", "b"]], ["b", "a"])).toEqual([["b", "a"]]);
    expect(tied([["a", "b"], ["b", "c"]], ["c", "a"])).toEqual([["b", "c"], ["c", "a"]]); // prettier-ignore
    // A file may hold a loop: it must not hang the canvas.
    expect(tied([["a", "b"], ["b", "a"]], ["c", "a"])).toEqual([["a", "b"], ["c", "a"]]); // prettier-ignore
  });

  it("reads a wire between two members as a tie, and turns it into one on the next change", () => {
    steps([best("g1", ["b", "c", "d"])]);
    expect(tiesNow()).toEqual([["b", "c"], ["c", "d"]]); // prettier-ignore
    state().toggleTie("g1", ["b", "c"]);
    expect(tiesNow()).toEqual([["c", "d"]]);
    expect(state().edges.map((e) => e.id)).toEqual(["eg_b", "eg_e"]); // those of the group stay
  });

  it("changes the kind of a group and drops what the new one does not have", () => {
    steps([best("g1", ["b", "c"], { ties: [["b", "c"]], allow_skip: false, folded: true })]);
    state().setExecGroupKind("g1", "one_of");
    expect(groupOf("g1")).toEqual({
      group_id: "g1",
      kind: "one_of",
      members: ["b", "c"],
      folded: true,
    });
    expect(state().edges.map((e) => e.id)).toEqual(["eg_b", "eg_d", "eg_e"]);
    expect(undoSteps()).toBe(1);
    // Models stand in a "One of" only.
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, data: { blockId: "model.pls" } })),
    }));
    state().setExecGroupKind("g1", "all_of");
    expect(groupOf("g1")?.kind).toBe("one_of");
  });

  it("duplicates whole groups with their ties and the groups inside them, but no part of one", () => {
    steps([best("g1", ["a", "g2"], { ties: [["a", "g2"]] }), best("g2", ["b", "c"])]);
    state().duplicate(["a", "b", "c", "d"]);
    const [outer, inner, ...others] = state().execGroups.slice(2);
    expect(others).toEqual([]);
    expect(outer?.members).toHaveLength(2);
    expect(outer?.members?.[1]).toBe(inner?.group_id);
    expect(outer).toMatchObject({ ties: [outer?.members] });
    expect(new Set(state().execGroups.map((g) => g.group_id)).size).toBe(4);
    expect(valid()).toBe(true);
    expect(undoSteps()).toBe(1);
    // The inner group alone is a group of its own; one block of it is just a block.
    steps([best("g1", ["a", "g2"]), best("g2", ["b", "c"])]);
    state().duplicate(["b", "c"]);
    expect(state().execGroups).toHaveLength(3);
    state().duplicate(["b"]);
    expect(state().execGroups).toHaveLength(3);
    expect(valid()).toBe(true);
    // An empty one has no blocks to go by: its own id says it.
    steps([best("g1", [])]);
    state().duplicate(["g1"]);
    expect(state().execGroups.map((g) => g.members)).toEqual([[], []]);
  });

  it("saves no wire of an empty group, which the file cannot name, and drops it with the frame", () => {
    steps([best("g1", [])]);
    usePipeline.setState((s) => ({
      meta: { pipeline_id: "ppl_1" } as never,
      edges: [...s.edges, { id: "eg_f", source: "e", target: "g1", targetHandle: "in" }],
    }));
    const doc = () => toDocument(state(), { "preprocess.snv": "1.0.0" });
    expect(doc()?.edges.map((e) => e.edge_id)).toEqual(["eg_b", "eg_c", "eg_d", "eg_e"]);
    state().removeExecGroup("g1");
    expect(state().edges).toHaveLength(4);
    usePipeline.setState({ meta: null });
  });

  it("leaves out what is no test in the older text parameter", () => {
    const data = { blockId: "validate.validation", params: { tests: '[null, 3, {"id": "t1"}]' } };
    expect(flatTests(testsOf(data))).toEqual([{ id: "t1" }]);
  });
});

describe("a group and the wires and tests round it", () => {
  const port = (port_id: string, port_type: string) => ({ port_id, port_type });
  const BLOCKS = [
    ["data.dataset", [], [port("out", "Spectra")]],
    ["preprocess.snv", [port("spectra", "Spectra")], [port("spectra", "Spectra")]],
    ["preprocess.msc", [port("x", "Spectra"), port("reference", "Spectra")], [port("y", "Spectra")]],
    ["model.pls", [port("spectra", "Spectra")], [port("scores", "Table"), port("model", "Model")]],
    ["model.ridge", [port("spectra", "Spectra")], [port("model", "Model")]],
    ["validate.validation", [port("model", "Model")], [port("results", "Results")]],
  ].map(([block_id, inputs, outputs]) => ({ block_id, inputs, outputs })) as unknown as BlockSummary[]; // prettier-ignore
  const state = () => usePipeline.getState();
  const draw = (blocks: Record<string, string>, wires: string[], execGroups: ExecGroup[]) => {
    usePipeline.setState({
      nodes: Object.entries(blocks).map(([id, blockId], i) => ({
        id,
        type: "library" as const,
        position: { x: i * 200, y: 0 },
        data: { blockId },
      })),
      edges: wires.map((w) => {
        const [source = "", sourceHandle = "", target = "", targetHandle = ""] = w.split(/[.>]/);
        return { id: w, source, sourceHandle, target, targetHandle };
      }),
      groups: [],
      execGroups,
      next: 50,
    });
    usePipeline.temporal.getState().clear();
  };
  const wires = (edges = state().edges) =>
    edges.map((e) => `${e.source}.${e.sourceHandle ?? ""}>${e.target}.${e.targetHandle ?? ""}`);
  const group = (kind: ExecGroup["kind"], ...members: string[]): ExecGroup => ({
    group_id: "g",
    kind,
    members,
  });
  const STEPS = { d: "data.dataset", s: "preprocess.snv", m: "preprocess.msc", p: "model.pls" };
  /** The wires after the members of `g` changed from `before` to what the store has now. */
  const after = (before: ExecGroup[]) => wires(reanchored(state(), before, BLOCKS, []));

  it("keeps its wires when the block they end at goes, at the ports of the one that stays", () => {
    draw(STEPS, ["d.out>s.spectra", "s.spectra>p.spectra"], [group("best_of", "m")]);
    expect(after([group("best_of", "s", "m")])).toEqual(["d.out>m.x", "m.y>p.spectra"]);
  });

  it("holds them at its frame when it is empty, and gives them to the first block it gets", () => {
    draw(STEPS, ["d.out>s.spectra", "s.spectra>p.spectra"], [group("best_of")]);
    expect(after([group("best_of", "s")])).toEqual(["d.out>g.in", "g.out>p.spectra"]);
    draw(STEPS, ["d.out>g.in", "g.out>p.spectra"], [group("best_of", "m")]);
    expect(after([group("best_of")])).toEqual(["d.out>m.x", "m.y>p.spectra"]);
  });

  it("leaves a second input with its block, and drops a wire that no longer fits", () => {
    draw(STEPS, ["d.out>m.reference", "d.out>m.x"], [group("best_of", "s")]);
    expect(after([group("best_of", "m", "s")])).toEqual(["d.out>m.reference", "d.out>s.spectra"]);
    // A model came into a "One of" whose way out was wired to a step.
    draw({ ...STEPS, r: "model.ridge" }, ["g.out>s.spectra"], [group("one_of", "r")]);
    expect(after([group("one_of")])).toEqual([]);
    // The block that fed the empty group is in it now.
    draw(STEPS, ["s.spectra>g.in"], [group("best_of", "s")]);
    expect(after([group("best_of")])).toEqual([]);
  });

  it("puts the model that won in the place of a One of, wired by its model output", () => {
    draw(
      { d: "data.dataset", p: "model.pls", r: "model.ridge", v: "validate.validation" },
      ["d.out>p.spectra", "p.scores>v.x", "r.model>v.model"],
      [group("one_of", "p", "r")],
    );
    state().setTryParam("p", "n_components", { from: 1, to: 9, step: 1 });
    const steps = [{ node_id: "p", block_id: "model.pls", params: {} }];
    applyCombination({ groups: ["g"], tried: [] }, steps, BLOCKS);
    expect(state().nodes.map((n) => n.id)).toEqual(["d", "p", "v"]);
    expect(wires().sort()).toEqual(["d.out>p.spectra", "p.model>v.model", "p.scores>v.x"]);
    // Validation goes on choosing its latent variables.
    expect(state().nodes[1]?.data.tryParams).toEqual({ n_components: { from: 1, to: 9, step: 1 } });
  });

  const WAY = { ...STEPS, v: "validate.validation" };
  const connectModel = () => {
    state().connect({ source: "p", sourceHandle: "model", target: "v", targetHandle: "model" });
    return state().nodes.find((n) => n.id === "v")?.data ?? { blockId: "" };
  };
  const nested = [
    { id: "t1", type: "kfold", params: { k: 5 }, inner: { id: "t2", type: "kfold", params: { k: 5 } } },
  ]; // prettier-ignore

  it("gives a new Validation block folds inside when it is wired behind an open group", () => {
    const way = ["d.out>s.spectra", "m.y>p.spectra"];
    draw(WAY, way, [group("best_of", "s", "m")]);
    expect(testsOf(connectModel())).toEqual(nested);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    // Also when the wire that brings the group is not the last one.
    draw(WAY, ["d.out>s.spectra", "p.model>v.model"], [group("one_of", "s", "m")]);
    state().connect({ source: "m", sourceHandle: "y", target: "p", targetHandle: "spectra" });
    expect(testsOf(state().nodes.at(-1)?.data ?? { blockId: "" })).toEqual(nested);
    // "All of" leaves nothing to choose, unless a block in it tries values.
    draw(WAY, way, [group("all_of", "s", "m")]);
    expect(connectModel().tests).toBeUndefined();
    draw(WAY, way, [group("all_of", "s", "m")]);
    state().setTryParam("s", "ddof", [0, 1]);
    expect(testsOf(connectModel())).toEqual(nested);
  });

  it("leaves the tests the user chose, and folds they took out, alone", () => {
    const way = ["d.out>s.spectra", "m.y>p.spectra"];
    draw(WAY, way, [group("best_of", "s", "m")]);
    state().setTests("v", [{ id: "t1", type: "loo" }]);
    expect(testsOf(connectModel())).toEqual([{ id: "t1", type: "loo" }]);
    draw({ ...WAY, r: "model.ridge" }, [...way, "p.model>v.model"], [group("best_of", "s", "m")]);
    state().connect({ source: "r", sourceHandle: "model", target: "v", targetHandle: "model" });
    expect(state().nodes.find((n) => n.id === "v")?.data.tests).toBeUndefined();
  });

  it("knows the library entries of tests, and adds one to a Validation block", () => {
    expect(["test:kfold", "test:from_column", "test:x", "test:toString", "kfold"].map(testTypeOf)).toEqual(
      ["kfold", "from_column", null, null, null],
    ); // prettier-ignore
    draw(WAY, ["p.model>v.model"], []);
    const types = () => testsOf(state().nodes.at(-1)?.data ?? { blockId: "" });
    expect(addTest("v", "permutation")).toBe(true);
    expect(addTest("v", "test_set")).toBe(true);
    expect(types().map((t) => [t.id, t.type, t.inner?.type])).toEqual([
      ["t1", "kfold", undefined],
      ["t2", "permutation", undefined],
      ["t3", "test_set", "kfold"], // it cannot choose the latent variables
    ]);
    expect(addTest("v", "test_set")).toBe(false); // the engine takes one
    expect(types()).toHaveLength(3);
  });
});

describe("validation defaults of a profile", () => {
  afterEach(() => {
    setValidationDefaults();
  });
  const added = (blockId: string) => {
    const id = usePipeline.getState().add(blockId);
    return usePipeline.getState().nodes.find((n) => n.id === id)?.data;
  };

  it("gives a new Validation block their folds and seed, and other blocks nothing", () => {
    expect(added("validate.validation")?.tests).toBeUndefined();
    setValidationDefaults({ scheme: "kfold", folds: 7, seed: 3 });
    expect(added("validate.validation")?.tests).toEqual([
      { id: "t1", type: "kfold", params: { k: 7, seed: 3 } },
    ]);
    expect(added("model.pls")?.tests).toBeUndefined();
  });

  it("leaves out what a scheme does not take, and a scheme a profile cannot give", () => {
    setValidationDefaults({ scheme: "loo", folds: 7, seed: 3 });
    expect(added("validate.validation")?.tests).toEqual([{ id: "t1", type: "loo", params: {} }]);
    setValidationDefaults({ scheme: "from_column", folds: 3 });
    expect(added("validate.validation")?.tests).toEqual([
      { id: "t1", type: "kfold", params: { k: 3 } },
    ]);
  });
});

describe("folded and opened pills", () => {
  const doc = (pipeline_id: string, ids: readonly string[]): PipelineFile => ({
    pipeline_id,
    name: "NIR",
    revision: 1,
    format_version: 3,
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:00:00Z",
    groups: [],
    frames: [],
    edges: [],
    nodes: ids.map((node_id) => ({
      node_id,
      block_id: "preprocess.snv",
      block_version: "1.0.0",
      params: {},
      label: null,
      position: { x: 0, y: 0 },
    })),
  });
  const load = (pipeline_id: string, ids: readonly string[] = ["nd_1", "nd_2"]) => {
    usePipeline.getState().load(doc(pipeline_id, ids));
  };
  const views = () => usePills.getState().views;

  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
    usePipeline.setState({ meta: null, nodes: [], edges: [], execGroups: [], next: 1 });
    usePills.setState({ views: {}, focus: null });
  });

  it("come back when the pipeline is opened again, each pipeline its own", () => {
    load("ppl_1");
    setPillView("nd_1", "folded");
    load("ppl_2");
    expect(views()).toEqual({}); // block ids start again in every pipeline
    setPillView("nd_1", "open");
    load("ppl_1");
    expect(views()).toEqual({ nd_1: "folded" });
    load("ppl_2");
    expect(views()).toEqual({ nd_1: "open" });
  });

  it("are not part of the file, nor of Undo", () => {
    load("ppl_1");
    const before = toDocument(usePipeline.getState(), {});
    setPillView("nd_1", "open");
    expect(toDocument(usePipeline.getState(), {})).toEqual(before);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(0);
  });

  it("forget a removed block, whose id a new one can take", () => {
    load("ppl_1");
    setPillView("nd_2", "folded");
    load("ppl_1", ["nd_1"]);
    load("ppl_1");
    expect(views()).toEqual({});
  });

  it("keep only what the user chose, and survive unreadable or full storage", () => {
    load("ppl_1");
    setPillView("nd_1", "auto");
    expect(localStorage.getItem("vibechem.pillViews")).toBe("{}");
    localStorage.setItem("vibechem.pillViews", "not json");
    load("ppl_1");
    expect(views()).toEqual({});
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    setPillView("nd_1", "open");
    expect(views()).toEqual({ nd_1: "open" });
    full.mockRestore();
  });
});

describe("a group inside a group", () => {
  const state = () => usePipeline.getState();
  const members = (id: string) => state().execGroups.find((g) => g.group_id === id)?.members;
  const draw = (blockId: string, execGroups: ExecGroup[]) => {
    usePipeline.setState({
      nodes: ["a", "b"].map((id, i) => ({
        id,
        type: "library" as const,
        position: { x: i * 200, y: 0 },
        data: { blockId },
      })),
      edges: [],
      groups: [],
      execGroups,
      next: 50,
    });
    usePipeline.temporal.getState().clear();
  };
  const host: ExecGroup = { group_id: "g1", kind: "best_of", members: ["a", "b"] };

  it("is put at its place, empty, in one change", () => {
    draw("preprocess.snv", [host]);
    const made = addGroupInside("one_of", "g1", 1);
    expect(made).toBe("grp_50");
    expect(members("g1")).toEqual(["a", "grp_50", "b"]);
    expect(members("grp_50")).toEqual([]);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    usePipeline.temporal.getState().undo();
    expect(state().execGroups).toEqual([host]);
  });

  it("is refused as a third level, or where the blocks do not fit, and nothing changes", () => {
    const outer: ExecGroup = { group_id: "g2", kind: "all_of", members: ["g1"] };
    draw("preprocess.snv", [host, outer]);
    expect(addGroupInside("one_of", "g1")).toBeNull(); // g1 stands in g2 already
    expect(addGroupInside("one_of", "gone")).toBeNull();
    expect(state().execGroups).toEqual([host, outer]);
    expect(addGroupInside("one_of", "g2")).not.toBeNull(); // the second level is fine
    draw("model.pls", [{ group_id: "g1", kind: "one_of", members: ["a", "b"] }]);
    expect(addGroupInside("all_of", "g1")).toBeNull(); // models stand in a "One of" only
    expect(state().execGroups).toHaveLength(1);
  });

  it("knows which blocks stand in groups that already nest", () => {
    const flat = [host];
    const nested: ExecGroup[] = [
      { group_id: "g1", kind: "best_of", members: ["a"] },
      { group_id: "g2", kind: "all_of", members: ["g1", "b"] },
    ];
    expect(standsInNest("a", flat)).toBe(false);
    expect(standsInNest("a", nested)).toBe(true);
    expect(standsInNest("b", nested)).toBe(true);
    expect(standsInNest("c", nested)).toBe(false);
  });
});

describe("try['when'] scoped sweeps and exact pruned counts", () => {
  it("sets, updates, prunes, and counts per-method try['when'] sweeps accurately", () => {
    usePipeline.setState({
      nodes: [
        {
          id: "nd_bl",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "preprocess.baseline" },
        },
      ],
      edges: [],
      groups: [],
      execGroups: [],
    });
    const store = usePipeline.getState();
    store.setTryParam("nd_bl", "method", ["polynomial", "als", "airpls", "snip"]);
    store.setWhenTryParam("nd_bl", "method", "polynomial", "poly_order", [1, 2, 3]);
    store.setWhenTryParam("nd_bl", "method", "als", "lam", [1e4, 1e5]);
    store.setWhenTryParam("nd_bl", "method", "als", "p", [0.005, 0.01]);
    store.setWhenTryParam("nd_bl", "method", "airpls", "lam", { from: 1e5, to: 3e5, step: 1e5 });

    const data = usePipeline.getState().nodes[0]?.data;
    expect(data).toBeDefined();
    // Exact pruned count: polynomial(3) + als(2*2=4) + airpls(3) + snip(1) = 11.
    expect(nodeTryCount(data as PipelineNode["data"])).toBe(11);
    expect(settingsOf(data as PipelineNode["data"])).toBe(11);
    expect(branchTryCount(data?.tryParams, "method", "als", "preprocess.baseline")).toBe(4);
    expect(branchTryCount(data?.tryParams, "method", "snip", "preprocess.baseline")).toBe(1);
    // "when" is never counted as a separate canvas pill.
    expect(pillCount(data as PipelineNode["data"])).toBe(1);

    // Unticking airpls prunes its when branch automatically.
    usePipeline.getState().setTryParam("nd_bl", "method", ["polynomial", "als", "snip"]);
    const afterPrune = usePipeline.getState().nodes[0]?.data;
    expect(nodeTryCount(afterPrune as PipelineNode["data"])).toBe(8);
    expect(
      (afterPrune?.tryParams?.["when"] as Record<string, Record<string, unknown>>)?.["method"],
    ).not.toHaveProperty("airpls");

    // Clearing a single sub-param deletes empty branches cleanly.
    usePipeline.getState().setWhenTryParam("nd_bl", "method", "polynomial", "poly_order", null);
    expect(nodeTryCount(usePipeline.getState().nodes[0]?.data as PipelineNode["data"])).toBe(6);

    // Stopping the controller sweep removes its when map cleanly.
    usePipeline.getState().setTryParam("nd_bl", "method", null);
    expect(usePipeline.getState().nodes[0]?.data.tryParams).toBeUndefined();
  });
});
