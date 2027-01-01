// SPDX-License-Identifier: GPL-3.0-or-later
// The `/events` socket: the machine load wakes no reader of the runs, and a gap asks for the run.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

import { useProject } from "./project";
import { EMPTY, useEngineEvents, useRun, useSystemUsage } from "./run";

let socket: { onmessage?: (message: { data: string }) => void; close: () => void };
const send = (seq: number, type: string, data: object) => {
  act(() => {
    socket.onmessage?.({
      data: JSON.stringify({ seq, ts: "", type, project_id: "prj_1", run_id: "run_1", data }),
    });
  });
};

beforeEach(async () => {
  vi.stubGlobal(
    "WebSocket",
    class {
      close = () => undefined;
      constructor() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the test plays the engine
        socket = this;
      }
    },
  );
  request.mockResolvedValue({ nodes: [], last_seq: 9 });
  useProject.setState({ project: { project_id: "prj_1" } as never });
  const client = new QueryClient();
  renderHook(useEngineEvents, {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
  await act(() => Promise.resolve());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  request.mockReset();
  useProject.setState({ project: null });
  useRun.setState(EMPTY, true);
});

it("counts the machine load without waking the readers of the runs", () => {
  send(1, "node.state", { node_id: "nd_1", state: "running" });
  const woken = vi.fn();
  const stop = useRun.subscribe(woken);
  send(2, "system.usage", { cpu_percent: 5 });
  send(3, "system.usage", { cpu_percent: 6 });
  stop();
  expect(woken).not.toHaveBeenCalled();
  expect(useSystemUsage.getState().usage).toEqual({ cpu_percent: 6 });

  send(4, "node.state", { node_id: "nd_1", state: "done" });
  expect(request).not.toHaveBeenCalled(); // nothing was missed
  send(6, "node.state", { node_id: "nd_2", state: "done" });
  expect(request).toHaveBeenCalledOnce();
});
