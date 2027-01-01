// SPDX-License-Identifier: GPL-3.0-or-later
// When the canvas autosaves: after an edit, not after a selection, and as often as the user has set.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));
const blocks = vi.hoisted(() => ({ data: [{ block_id: "preprocess.snv", version: "1.0.0" }] }));
vi.mock("@/library/useBlocks", () => ({ useBlocks: () => blocks }));

import { useAppPrefs } from "@/settings/appSettings";

import { usePipeline } from "./pipeline";
import { markSaved, useAutosave, useProject } from "./project";

const puts = () => request.mock.calls.filter((call) => call[1] === "put").length;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const move = (x: number) => {
  act(() => {
    usePipeline.getState().place({ nd_1: { x, y: 0 } });
  });
};
const closing = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(async () => {
  vi.useFakeTimers();
  request.mockImplementation((_c: unknown, method: string) =>
    Promise.resolve(
      method === "put"
        ? { revision: 2, updated_at: "2027-01-01T00:00:00Z" }
        : { valid: false, leakage_safe: true, stale_nodes: [], issues: [] },
    ),
  );
  usePipeline.setState(usePipeline.getInitialState());
  usePipeline.setState({ meta: { pipeline_id: "ppl_1", name: "P", revision: 1 } as never });
  usePipeline.getState().add("preprocess.snv", { x: 0, y: 0 });
  useProject.setState({ project: { project_id: "prj_1", path: "p" } as never });
  renderHook(() => {
    useAutosave();
  });
  await pass(0);
  markSaved();
  request.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useAppPrefs.setState({ autosave_interval_s: 0 });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState(usePipeline.getInitialState());
});

it("saves 500 ms after the last edit, and not after a selection", async () => {
  act(() => {
    usePipeline.getState().onNodesChange([{ type: "select", id: "nd_1", selected: true }]);
  });
  expect(vi.getTimerCount()).toBe(0);
  move(10);
  await pass(400);
  move(20);
  await pass(400);
  expect(puts()).toBe(0);
  await pass(100);
  expect(puts()).toBe(1);
  expect(closing()).toBe(false);
});

it("saves every 30 s from the first edit when the user has set that", async () => {
  useAppPrefs.setState({ autosave_interval_s: 30 });
  move(10);
  await pass(20_000);
  move(20);
  await pass(9_999);
  expect(puts()).toBe(0);
  await pass(1);
  expect(puts()).toBe(1);
});

it("saves what is due before the window closes", async () => {
  const close = vi.spyOn(window, "close").mockImplementation(() => undefined);
  useAppPrefs.setState({ autosave_interval_s: 300 });
  move(10);
  expect(closing()).toBe(true);
  await pass(0);
  expect(puts()).toBe(1);
  expect(close).toHaveBeenCalledOnce();
  expect(closing()).toBe(false);
});
