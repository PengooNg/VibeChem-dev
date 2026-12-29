// SPDX-License-Identifier: GPL-3.0-or-later
// Node run states from the `/events` stream (DATA_MODEL.md §3).
import { describe, expect, it } from "vitest";

import type { EngineEvent } from "@/api/client";

import { usePipeline } from "./pipeline";
import {
  applyEvent,
  applySnapshot,
  EMPTY,
  handleEngineCrash,
  refuseLockedRun,
  type RunView,
  useCrashes,
} from "./run";

const PROJECT = "prj_1";
let seq = 100;

function event(type: string, data: Record<string, unknown>, project = PROJECT): EngineEvent {
  seq += 1;
  return {
    seq,
    ts: "2026-12-05T10:00:00Z",
    type,
    project_id: project,
    run_id: "run_1",
    data,
  } as EngineEvent;
}
const state = (node_id: string, s: string) => event("node.state", { node_id, state: s });

/**
 * The k-fold CV run recorded by the engine test `test_the_event_sequence_of_one_run_matches_the_recording`
 * (packages/engine/tests/api/test_events.py, RECORDED), with one node progress and the post-run
 * warning `log` of the CV node (§3: warnings arrive once per node after the run).
 */
function recorded(): EngineEvent[] {
  return [
    event("run.started", {
      pipeline_id: "ppl_1",
      revision: 3,
      planned_tasks: 5,
      cached_tasks: null,
    }),
    state("nd_src", "done"),
    state("nd_snv", "queued"),
    state("nd_kfold", "queued"),
    state("nd_pls", "queued"),
    state("nd_cv", "queued"),
    state("nd_snv", "running"),
    state("nd_snv", "done"),
    state("nd_kfold", "running"),
    state("nd_kfold", "done"),
    state("nd_pls", "running"),
    event("node.progress", { node_id: "nd_pls", done: 1, total: 4, eta_s: 3 }),
    state("nd_pls", "done"),
    state("nd_pls", "running"),
    state("nd_pls", "done"),
    state("nd_cv", "running"),
    state("nd_cv", "done"),
    event("log", {
      level: "warning",
      message: "groups ignored",
      node_id: "nd_cv",
      code: "VALIDATION_GROUPS_IGNORED",
      message_key: "warnings.validation.groups_ignored",
      params: { n_groups: 80 },
    }),
    event("run.finished", {
      status: "succeeded",
      duration_s: 2,
      failed_nodes: [],
      cached_tasks: 0,
    }),
  ];
}

const replay = (events: EngineEvent[], from: RunView = EMPTY) =>
  events.reduce((view, e) => applyEvent(view, e, PROJECT), from);

describe("applyEvent", () => {
  it("follows a recorded run: states, progress while running, the warning mark", () => {
    const events = recorded();
    const mid = replay(events.slice(0, 12));
    expect(mid.nodes["nd_pls"]).toMatchObject({ state: "running", progress: 0.25 });
    expect(mid.nodes["nd_cv"]?.state).toBe("queued");

    const end = replay(events);
    const states = Object.fromEntries(Object.entries(end.nodes).map(([id, n]) => [id, n.state]));
    expect(states).toEqual({
      nd_src: "done",
      nd_snv: "done",
      nd_kfold: "done",
      nd_pls: "done",
      nd_cv: "done",
    });
    expect(end.nodes["nd_cv"]).toMatchObject({ warning: true, stored: true });
    expect(end.nodes["nd_pls"]).toMatchObject({ warning: false, progress: undefined });
    expect(end.seq).toBe(events.at(-1)?.seq);
  });

  it("clears warnings at the next run but remembers stored results after a cancel", () => {
    const done = replay(recorded());
    const next = replay(
      [
        event("run.started", {
          pipeline_id: "ppl_1",
          revision: 3,
          planned_tasks: 1,
          cached_tasks: null,
        }),
        state("nd_cv", "queued"),
        state("nd_cv", "idle"), // cancelled
      ],
      done,
    );
    expect(next.nodes["nd_cv"]).toMatchObject({ state: "idle", warning: false, stored: true });
    // Unwarned nodes keep their exact object references so unaffected cards do not re-render.
    expect(next.nodes["nd_snv"]).toBe(done.nodes["nd_snv"]);
    expect(next.nodes["nd_pls"]).toBe(done.nodes["nd_pls"]);
  });

  it("ignores events of another project and warnings without a node", () => {
    const view = replay([
      state("nd_a", "running"),
      event("node.state", { node_id: "nd_b", state: "error" }, "prj_other"),
      event("log", { level: "warning", message: "engine-wide" }),
      event("log", { level: "info", message: "fine", node_id: "nd_a" }),
    ]);
    expect(Object.keys(view.nodes)).toEqual(["nd_a"]);
    expect(view.nodes["nd_a"]?.warning).toBe(false);
  });

  it("tracks job progress, ETA and final status from run events", () => {
    const running = replay([
      event("run.started", {
        pipeline_id: "ppl_1",
        revision: 3,
        planned_tasks: 10,
        cached_tasks: null,
      }),
      event("run.progress", { done_tasks: 4, total_tasks: 10, eta_s: 12 }),
    ]);
    expect(running.jobs["run_1"]).toMatchObject({
      runId: "run_1",
      pipelineId: "ppl_1",
      status: "running",
      doneTasks: 4,
      totalTasks: 10,
      etaS: 12,
    });

    const finished = replay(
      [
        event("run.finished", {
          status: "succeeded",
          duration_s: 14.5,
          failed_nodes: [],
          cached_tasks: 2,
        }),
      ],
      running,
    );
    expect(finished.jobs["run_1"]).toMatchObject({
      status: "succeeded",
      doneTasks: 10,
      totalTasks: 10,
      etaS: null,
      durationS: 14.5,
      cachedTasks: 2,
    });
  });

  it("preserves cancelling status across progress events until run.finished", () => {
    const started = replay([
      event("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 8,
        cached_tasks: null,
      }),
    ]);
    const job = started.jobs["run_1"];
    expect(job).toBeDefined();
    if (job === undefined) return;
    const cancelling: RunView = {
      ...started,
      jobs: {
        ...started.jobs,
        run_1: { ...job, status: "cancelling" },
      },
    };
    const mid = replay(
      [event("run.progress", { done_tasks: 3, total_tasks: 8, eta_s: 5 })],
      cancelling,
    );
    expect(mid.jobs["run_1"]?.status).toBe("cancelling");
    const done = replay(
      [
        event("run.finished", {
          status: "cancelled",
          duration_s: 2,
          failed_nodes: [],
          cached_tasks: 0,
        }),
      ],
      mid,
    );
    expect(done.jobs["run_1"]?.status).toBe("cancelled");
    expect(done.jobs["run_1"]?.etaS).toBeNull();
  });
});

describe("applySnapshot", () => {
  it("takes the node states and progress of a run snapshot after missed events", () => {
    const view = applySnapshot(replay(recorded().slice(0, 3)), {
      run_id: "run_1",
      pipeline_id: "ppl_1",
      status: "running",
      cores_used: 7,
      progress: { done_tasks: 3, total_tasks: 5, eta_s: 9 },
      nodes: [
        { node_id: "nd_src", state: "done" },
        { node_id: "nd_pls", state: "running", progress: { done: 3, total: 4 } },
      ],
      last_seq: 500,
    });
    expect(view.nodes["nd_pls"]).toMatchObject({ state: "running", progress: 0.75 });
    expect(view.jobs["run_1"]).toMatchObject({
      runId: "run_1",
      pipelineId: "ppl_1",
      status: "running",
      coresUsed: 7,
      doneTasks: 3,
      totalTasks: 5,
      etaS: 9,
    });
    expect(view.seq).toBe(500);
  });
});

describe("failure reason (R106 (1))", () => {
  it("keeps the coded error of a failed node until its next state", () => {
    let view = applyEvent(
      EMPTY,
      event("node.state", {
        node_id: "nd_snv",
        state: "error",
        code: "BLOCK_CONSTANT_SPECTRA",
        message_key: "errors.block.constant_spectra",
        params: { rows: [3] },
      }),
      PROJECT,
    );
    expect(view.nodes["nd_snv"]?.error).toEqual({
      code: "BLOCK_CONSTANT_SPECTRA",
      messageKey: "errors.block.constant_spectra",
      params: { rows: [3] },
    });
    view = applyEvent(view, state("nd_snv", "queued"), PROJECT);
    expect(view.nodes["nd_snv"]?.error).toBeUndefined();
  });

  it("records an uncoded failure and the error of a snapshot", () => {
    const uncoded = applyEvent(EMPTY, state("nd_pls", "error"), PROJECT);
    expect(uncoded.nodes["nd_pls"]?.error).toEqual({ code: null, messageKey: null, params: {} });
    const snap = applySnapshot(EMPTY, {
      last_seq: 1,
      nodes: [
        {
          node_id: "nd_cv",
          state: "error",
          code: "RUN_OUT_OF_MEMORY",
          message_key: "errors.run.out_of_memory",
        },
      ],
    });
    expect(snap.nodes["nd_cv"]?.error?.code).toBe("RUN_OUT_OF_MEMORY");
  });

  it("keeps the reason with the failed job, also from a snapshot", () => {
    let view = applyEvent(
      EMPTY,
      event("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 1,
        cached_tasks: null,
      }),
      PROJECT,
    );
    view = applyEvent(
      view,
      event("node.state", {
        node_id: "nd_snv",
        state: "error",
        code: "BLOCK_CONSTANT_SPECTRA",
        message_key: "errors.block.constant_spectra",
        params: {},
      }),
      PROJECT,
    );
    view = applyEvent(
      view,
      event("run.finished", {
        status: "failed",
        duration_s: 1,
        cached_tasks: null,
        failed_nodes: ["nd_snv"],
      }),
      PROJECT,
    );
    view = applyEvent(view, state("nd_snv", "queued"), PROJECT); // a later run clears the node
    expect(view.jobs["run_1"]?.failure?.code).toBe("BLOCK_CONSTANT_SPECTRA");
    const snap = applySnapshot(EMPTY, {
      last_seq: 1,
      run_id: "run_2",
      status: "failed",
      nodes: [
        {
          node_id: "nd_cv",
          state: "error",
          code: "RUN_OUT_OF_MEMORY",
          message_key: "errors.run.out_of_memory",
        },
      ],
    });
    expect(snap.jobs["run_2"]?.failedNodes).toEqual(["nd_cv"]);
    expect(snap.jobs["run_2"]?.failure?.code).toBe("RUN_OUT_OF_MEMORY");
  });
});

describe("a run that fails without a failed node (R124)", () => {
  const started = () =>
    event("run.started", {
      pipeline_id: "ppl_1",
      revision: 1,
      planned_tasks: 1,
      cached_tasks: null,
    });
  const logged = () =>
    event("log", {
      level: "error",
      message: "The run's results were not recorded",
      code: "ENGINE_INTERNAL_ERROR",
      message_key: "errors.engine.internal_error",
      params: { detail: "disk full" },
      trace_id: "tr_1",
    });
  const finished = (status: string, failed_nodes: string[] = []) =>
    event("run.finished", { status, duration_s: 1, cached_tasks: 0, failed_nodes });
  const failure = {
    code: "ENGINE_INTERNAL_ERROR",
    messageKey: "errors.engine.internal_error",
    params: { detail: "disk full" },
  };

  it("keeps the logged reason with the job and the HUD, and blames no block", () => {
    const view = replay([
      started(),
      state("nd_pls", "running"),
      state("nd_pls", "done"),
      logged(),
      finished("failed"),
    ]);
    expect(view.jobs["run_1"]).toMatchObject({ status: "failed", failure });
    expect(view.hud).toMatchObject({ kind: "error", failedNodeId: null, failure });
  });

  it("prefers the failed node's own error", () => {
    const view = replay([
      started(),
      event("node.state", { node_id: "nd_pls", state: "error", code: "RUN_OUT_OF_MEMORY" }),
      logged(),
      finished("failed", ["nd_pls"]),
    ]);
    expect(view.jobs["run_1"]?.failure?.code).toBe("RUN_OUT_OF_MEMORY");
    expect(view.hud).toMatchObject({
      failedNodeId: "nd_pls",
      failure: { code: "RUN_OUT_OF_MEMORY" },
    });
  });

  it("drops the reason when the run succeeds after all, and at the next run", () => {
    const succeeded = replay([started(), logged(), finished("succeeded")]);
    expect(succeeded.jobs["run_1"]?.failure).toBeNull();
    expect(succeeded.hud.failure).toBeNull();
    const again = replay([started(), logged(), finished("failed"), started()]);
    expect(again.jobs["run_1"]?.failure).toBeNull();
    expect(again.hud.failure).toBeNull();
  });

  it("survives a snapshot, which does not carry it", () => {
    const view = applySnapshot(replay([started(), logged(), finished("failed")]), {
      run_id: "run_1",
      status: "failed",
      nodes: [{ node_id: "nd_pls", state: "stale" }],
      last_seq: 900,
    });
    expect(view.jobs["run_1"]?.failure).toEqual(failure);
  });

  it("ignores an error log that belongs to no run", () => {
    const log = { ...logged(), run_id: null } as EngineEvent;
    expect(applyEvent(EMPTY, log, PROJECT).jobs).toEqual({});
  });
});

describe("engine crashes", () => {
  const crash = {
    crashedNodeId: "nd_2",
    crashedBlockName: "PLS",
    crashCountForNode: 1,
    locked: false,
  };
  const block = (id: string) => ({
    id,
    position: { x: 0, y: 0 },
    data: { blockId: "model.pls", params: {} },
  });

  it("names the block after the restart and refuses its runs once it is locked", () => {
    usePipeline.setState({
      nodes: [block("nd_1"), block("nd_2"), block("nd_3")] as never,
      edges: [{ id: "e1", source: "nd_2", target: "nd_3" }],
    });
    handleEngineCrash("restarting", crash);
    expect(useCrashes.getState().crash).toBeNull();
    handleEngineCrash("restarted", crash);
    expect(useCrashes.getState().crash).toMatchObject(crash);
    const pipelineId = useCrashes.getState().crash?.pipelineId ?? "";
    expect(refuseLockedRun(pipelineId, [])).toBe(false);

    handleEngineCrash("restarting", { ...crash, crashCountForNode: 2, locked: true });
    useCrashes.setState({ crash: null });
    expect(refuseLockedRun(pipelineId, ["nd_1"])).toBe(false);
    expect(refuseLockedRun("ppl_other", [])).toBe(false);
    for (const targets of [[], ["nd_2"], ["nd_3"]]) {
      expect(refuseLockedRun(pipelineId, targets)).toBe(true);
    }
    expect(useCrashes.getState().crash).toMatchObject({ crashedNodeId: "nd_2", locked: true });
    handleEngineCrash("restarting", undefined); // a crash with no block running
    useCrashes.setState({ crash: null, lockedByCrash: {} });
    usePipeline.setState({ nodes: [], edges: [] });
  });
});
