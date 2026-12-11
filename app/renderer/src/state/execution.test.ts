// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for T4.09b execution state: HUD event stream, nextStaleNode, formatClock, auto_run.
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import type { EngineEvent } from "@/api/client";

import { formatClock, nextStaleNode, useExecution } from "./execution";
import { type PipelineNode, toDocument, usePipeline } from "./pipeline";
import { applyEvent, EMPTY, type RunView } from "./run";

const PROJECT = "prj_1";
let seq = 1;
function ev(type: string, data: Record<string, unknown>): EngineEvent {
  seq += 1;
  return {
    seq,
    ts: "2026-12-09T00:00:00Z",
    type,
    project_id: PROJECT,
    run_id: "run_1",
    data,
  } as EngineEvent;
}

describe("HUD state from recorded event stream", () => {
  it("tracks active node, done/total counts, node progress, ETA, and terminal states", () => {
    const stream: EngineEvent[] = [
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 4,
        cached_tasks: null,
      }),
      ev("node.state", { node_id: "nd_src", state: "done" }),
      ev("node.state", { node_id: "nd_snv", state: "queued" }),
      ev("node.state", { node_id: "nd_pls", state: "queued" }),
      ev("node.state", { node_id: "nd_snv", state: "running" }),
      ev("node.state", { node_id: "nd_snv", state: "done" }),
      ev("node.state", { node_id: "nd_pls", state: "running" }),
      ev("node.progress", { node_id: "nd_pls", done: 3, total: 10, eta_s: 14 }),
      ev("run.progress", { done_tasks: 2, total_tasks: 4, eta_s: 12 }),
      ev("node.state", { node_id: "nd_pls", state: "done" }),
      ev("run.finished", {
        status: "succeeded",
        duration_s: 12.8,
        failed_nodes: [],
        cached_tasks: 0,
      }),
    ];

    let view: RunView = EMPTY;
    // After run.started + queued + nd_snv running (no node.progress -> indeterminate)
    for (const e of stream.slice(0, 5)) view = applyEvent(view, e, PROJECT);
    expect(view.hud.kind).toBe("running");
    expect(view.hud.activeNodeId).toBe("nd_snv");
    expect(view.hud.activeNodeProgress).toBeNull();
    expect(view.hud.doneNodes).toEqual(["nd_src"]);
    expect(view.hud.runNodes).toEqual(["nd_src", "nd_snv", "nd_pls"]);

    // After nd_pls node.progress + run.progress
    for (const e of stream.slice(5, 9)) view = applyEvent(view, e, PROJECT);
    expect(view.hud.activeNodeId).toBe("nd_pls");
    expect(view.hud.activeNodeProgress).toBeCloseTo(0.3);
    expect(view.hud.etaS).toBe(12);
    expect(view.hud.doneNodes).toEqual(["nd_src", "nd_snv"]);

    // After run.finished succeeded
    for (const e of stream.slice(9)) view = applyEvent(view, e, PROJECT);
    expect(view.hud.kind).toBe("done");
    expect(view.hud.durationS).toBe(12.8);
    expect(view.hud.doneNodes).toEqual(["nd_src", "nd_snv", "nd_pls"]);
    expect(view.hud.etaS).toBeNull();
  });

  it("sets error kind and failedNodeId when a run fails, and idle on cancel", () => {
    let view = applyEvent(
      EMPTY,
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 2,
        cached_tasks: null,
      }),
      PROJECT,
    );
    view = applyEvent(view, ev("node.state", { node_id: "nd_pls", state: "error" }), PROJECT);
    view = applyEvent(
      view,
      ev("run.finished", {
        status: "failed",
        duration_s: 1.5,
        failed_nodes: ["nd_pls"],
        cached_tasks: 0,
      }),
      PROJECT,
    );
    expect(view.hud.kind).toBe("error");
    expect(view.hud.failedNodeId).toBe("nd_pls");

    let cancelled = applyEvent(
      EMPTY,
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 2,
        cached_tasks: null,
      }),
      PROJECT,
    );
    cancelled = applyEvent(
      cancelled,
      ev("run.finished", {
        status: "cancelled",
        duration_s: 0.4,
        failed_nodes: [],
        cached_tasks: 0,
      }),
      PROJECT,
    );
    expect(cancelled.hud.kind).toBe("idle");
  });
});

describe("nextStaleNode", () => {
  const mkNode = (id: string, blockId: string): PipelineNode => ({
    id,
    type: "library",
    position: { x: 0, y: 0 },
    data: { blockId },
  });

  it("returns the first stale/idle computing block in topological order", () => {
    const nodes = [
      mkNode("nd_pls", "model.pls"),
      mkNode("nd_src", "data.dataset"),
      mkNode("nd_snv", "preprocess.snv"),
    ];
    const edges: Edge[] = [
      { id: "e1", source: "nd_src", target: "nd_snv" },
      { id: "e2", source: "nd_snv", target: "nd_pls" },
    ];
    expect(nextStaleNode(nodes, edges, [], {})).toBe("nd_snv");
    expect(
      nextStaleNode(nodes, edges, ["nd_pls"], {
        nd_snv: { state: "done", warning: false, stored: true },
        nd_pls: { state: "done", warning: false, stored: true },
      }),
    ).toBe("nd_pls");
    expect(
      nextStaleNode(nodes, edges, [], {
        nd_snv: { state: "done", warning: false, stored: true },
        nd_pls: { state: "done", warning: false, stored: true },
      }),
    ).toBeNull();
  });
});

describe("formatClock", () => {
  it("formats elapsed seconds as fixed-width MM:SS.d", () => {
    expect(formatClock(0)).toBe("00:00.0");
    expect(formatClock(4.26)).toBe("00:04.2");
    expect(formatClock(12.8)).toBe("00:12.8");
    expect(formatClock(75.5)).toBe("01:15.5");
    expect(formatClock(-3)).toBe("00:00.0");
  });
});

describe("pipeline autoRun pin", () => {
  it("persists auto_run through setAutoRun, toDocument, and load", () => {
    usePipeline.getState().load({
      pipeline_id: "ppl_1",
      name: "Test",
      revision: 1,
      format_version: 2,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
      nodes: [
        {
          node_id: "nd_1",
          block_id: "model.pls",
          block_version: "1.1.0",
          params: {},
          position: { x: 0, y: 0 },
          label: null,
          auto_run: true,
        },
      ],
      edges: [],
    });
    expect(usePipeline.getState().nodes[0]?.data.autoRun).toBe(true);
    usePipeline.getState().setAutoRun("nd_1", false);
    const doc = toDocument(usePipeline.getState(), {});
    expect(doc?.nodes[0]?.auto_run).toBe(false);
  });
});

describe("a refused run's message", () => {
  it("goes away when another pipeline is shown", () => {
    useExecution.setState({ error: new Error("refused") });
    usePipeline.getState().load({
      format_version: 2,
      pipeline_id: "pl_other",
      name: "Other",
      revision: 1,
      nodes: [],
      edges: [],
      created_at: "2026-12-11T00:00:00Z",
      updated_at: "2026-12-11T00:00:00Z",
    });
    expect(useExecution.getState().error).toBeNull();
  });
});
