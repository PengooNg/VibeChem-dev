// SPDX-License-Identifier: GPL-3.0-or-later
// An edit marks later blocks as out of date at once; the engine's `validate` answer takes the mark
// away again when it was undone (audit F15), but never while their results are really out of date.
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineEvent, Schemas } from "@/api/client";

const requestMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
}));

vi.mock("@/library/useBlocks", () => ({
  useBlocks: () => ({ data: BLOCKS }),
}));
const BLOCKS = vi.hoisted(() => [{ block_id: "preprocess.snv", version: "1.0.0" }]);

import { type PipelineFile, usePipeline } from "./pipeline";
import { flush, markSaved, useAutosave, useProject, validate } from "./project";
import { applyEvent, applySnapshot, EMPTY, interruptRuns, markStale, useRun } from "./run";

const PROJECT = "prj_1";
const doc = (id = "ppl_1"): PipelineFile => ({
  pipeline_id: id,
  name: "One",
  revision: 5,
  format_version: 3,
  nodes: [
    {
      node_id: "nd_b",
      block_id: "preprocess.snv",
      block_version: "1.0.0",
      label: null,
      position: { x: 0, y: 0 },
      params: { a: 1 },
      auto_run: null,
    } as PipelineFile["nodes"][number],
  ],
  edges: [],
  created_at: "2026-12-07T00:00:00Z",
  updated_at: "2026-12-07T00:00:00Z",
});

let seq = 0;
function event(type: string, data: Record<string, unknown>, run_id = "run_1"): void {
  seq += 1;
  const sent = { seq, ts: "2026-12-24T10:00:00Z", type, project_id: PROJECT, run_id, data };
  useRun.setState((view) => applyEvent(view, sent as EngineEvent, PROJECT));
}
const started = (pipeline_id = "ppl_1", run_id = "run_1") => {
  event("run.started", { pipeline_id, revision: 5, planned_tasks: 1, cached_tasks: null }, run_id);
};
const finished = (run_id = "run_1") => {
  event(
    "run.finished",
    { status: "succeeded", duration_s: 1, failed_nodes: [], cached_tasks: 0 },
    run_id,
  );
};
const node = (state: string, run_id = "run_1") => {
  event("node.state", { node_id: "nd_b", state }, run_id);
};
/** nd_b was computed by a finished run of `pipeline`. */
const ran = (pipeline = "ppl_1") => {
  started(pipeline);
  node("done");
  finished();
};
const state = () => useRun.getState().nodes["nd_b"]?.state;

/** Answers of `POST …/validate`, given by the test in any order. */
let answers: ((stale: string[]) => void)[] = [];
const edit = (a: number) => {
  usePipeline.getState().setParam("nd_b", "a", a);
  markStale(["nd_b"]);
};
/** Ask, and answer at once. */
async function validated(stale: string[]): Promise<void> {
  const asked = validate();
  await vi.waitFor(() => {
    expect(answers.length).toBeGreaterThan(0);
  });
  answers.pop()?.(stale);
  await asked;
}
/** Let a request that was just made reach the engine. */
const sent = (count: number) =>
  vi.waitFor(() => {
    expect(answers).toHaveLength(count);
  });

beforeEach(() => {
  answers = [];
  requestMock.mockReset();
  requestMock.mockImplementation(
    (_c: unknown, method: string, _route: string, options: { body?: PipelineFile }) =>
      method === "put"
        ? Promise.resolve({ ...options.body, revision: (options.body?.revision ?? 0) + 1 })
        : new Promise((resolve) => {
            answers.push((stale_nodes) => {
              resolve({ valid: false, issues: [], leakage_safe: true, stale_nodes });
            });
          }),
  );
  useRun.setState(EMPTY);
  useProject.setState({ project: { project_id: PROJECT } as never, checked: null, save: "saved" });
  usePipeline.getState().load(doc());
  markSaved();
  ran();
});

afterEach(() => {
  useProject.setState({ project: null, save: null, error: null, checked: null });
});

describe("a stale mark whose edit was undone", () => {
  it("goes away when the engine says nothing is stale", async () => {
    edit(2);
    expect(state()).toBe("stale");
    usePipeline.getState().setParam("nd_b", "a", 1);
    await validated([]);
    expect(state()).toBe("done");
  });

  it("goes away after the edit was saved and the undo was saved too", async () => {
    edit(2);
    const first = flush();
    await sent(1);
    answers.pop()?.(["nd_b"]);
    await first;
    expect(state()).toBe("stale");
    usePipeline.getState().setParam("nd_b", "a", 1);
    const second = flush();
    await sent(1);
    answers.pop()?.([]);
    await second;
    expect(state()).toBe("done");
  });

  it("goes away when the undo came before the autosave, which then has nothing to write", async () => {
    const { unmount } = renderHook(() => {
      useAutosave();
    });
    edit(2);
    usePipeline.getState().setParam("nd_b", "a", 1);
    await sent(1);
    answers.pop()?.([]);
    await vi.waitFor(() => {
      expect(state()).toBe("done");
    });
    expect(requestMock.mock.calls.map((call) => call[1] as string)).toEqual(["post"]);
    unmount();
  });

  it("is not asked about again by an autosave once the engine has confirmed it", async () => {
    edit(2);
    markSaved();
    await validated(["nd_b"]);
    requestMock.mockClear();
    vi.useFakeTimers();
    const { unmount } = renderHook(() => {
      useAutosave();
    });
    usePipeline.getState().onNodesChange([{ type: "select", id: "nd_b", selected: true }]);
    await vi.advanceTimersByTimeAsync(2000);
    unmount();
    vi.useRealTimers();
    expect(requestMock).not.toHaveBeenCalled();
    expect(state()).toBe("stale");
  });

  it("goes away in the tab that ran the block, though the edit was in a copy of it", async () => {
    usePipeline.getState().load(doc("ppl_2"));
    markSaved();
    edit(2);
    usePipeline.getState().load(doc("ppl_1"));
    markSaved();
    await validated([]);
    expect(state()).toBe("done");
  });
});

describe("a stale mark stays", () => {
  it("while the engine lists the block", async () => {
    edit(2);
    markSaved();
    await validated(["nd_b"]);
    expect(state()).toBe("stale");
  });

  it("while the edit is not saved: the answer is about the document before it", async () => {
    edit(2);
    await validated([]);
    expect(state()).toBe("stale");
  });

  it("when a second edit is made while the answer is on its way", async () => {
    edit(2);
    usePipeline.getState().setParam("nd_b", "a", 1);
    const asked = validate();
    await sent(1);
    edit(3);
    answers[0]?.([]);
    await asked;
    expect(state()).toBe("stale");
  });

  it("when the second edit was even saved before the answer to the first came", async () => {
    const asked = validate();
    await sent(1);
    edit(3);
    const saved = flush();
    await sent(2);
    answers[0]?.([]); // about revision 5, the canvas is at 6
    await asked;
    expect(state()).toBe("stale");
    answers[1]?.(["nd_b"]);
    await saved;
    expect(state()).toBe("stale");
  });

  it("while a run is active: the engine then gives live states, not stale ones", async () => {
    started("ppl_1", "run_2");
    node("done", "run_2");
    edit(2); // the run still computes the document before this edit
    markSaved();
    await validated([]);
    expect(state()).toBe("stale");
  });

  it("when the run ends before an answer that was made during the run", async () => {
    started("ppl_1", "run_2");
    node("done", "run_2");
    edit(2);
    markSaved();
    const during = validate();
    await sent(1);
    finished("run_2");
    const after = validate(); // `run.finished` asks again
    await sent(2);
    answers[0]?.([]);
    await during;
    expect(state()).toBe("stale");
    answers[1]?.(["nd_b"]);
    await after;
    expect(state()).toBe("stale");
  });

  it("in a copy of the pipeline that never ran, which the engine calls idle", async () => {
    usePipeline.getState().load(doc("ppl_2")); // same block ids
    markSaved();
    edit(2);
    markSaved();
    await validated([]);
    expect(state()).toBe("stale");
  });

  it("when another tab is shown before the answer comes", async () => {
    edit(2);
    usePipeline.getState().setParam("nd_b", "a", 1);
    const asked = validate();
    await sent(1);
    usePipeline.getState().load(doc("ppl_2"));
    markSaved();
    answers[0]?.([]);
    await asked;
    expect(state()).toBe("stale");
  });

  it("when the engine itself called the block stale: its results are gone", async () => {
    node("stale");
    await validated([]);
    expect(state()).toBe("stale");
  });

  it("after the engine crashed: the new one has no results and calls the block idle", async () => {
    edit(2);
    interruptRuns();
    usePipeline.getState().setParam("nd_b", "a", 1);
    await validated([]);
    expect(state()).toBe("stale");
  });

  it("when an edit marks a block that ran before the engine crashed", async () => {
    interruptRuns();
    edit(2);
    usePipeline.getState().setParam("nd_b", "a", 1);
    await validated([]);
    expect(state()).toBe("stale");
  });

  it("when validate fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    edit(2);
    usePipeline.getState().setParam("nd_b", "a", 1);
    requestMock.mockRejectedValueOnce(new Error("no engine"));
    await validate();
    expect(state()).toBe("stale");
  });
});

it("knows from a run snapshot which pipeline computed a block", async () => {
  useRun.setState(EMPTY);
  useRun.setState((view) =>
    applySnapshot(view, {
      run_id: "run_1",
      pipeline_id: "ppl_1",
      status: "succeeded",
      last_seq: 9,
      nodes: [{ node_id: "nd_b", state: "done" } as Schemas["RunSnapshot"]["nodes"][number]],
    }),
  );
  edit(2);
  usePipeline.getState().setParam("nd_b", "a", 1);
  await validated([]);
  expect(state()).toBe("done");
});
