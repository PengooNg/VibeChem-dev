// SPDX-License-Identifier: GPL-3.0-or-later
// Pills under a block: "Data here" under the furthest done block, the leakage-safe badge.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { NodeMarkers } from "./NodeMarkers";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

function show(id: string, validates = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NodeMarkers
        id={id}
        state={useRun.getState().nodes[id]?.state ?? "idle"}
        validates={validates}
      />
    </QueryClientProvider>,
  );
}

const done = { state: "done", warning: false, stored: true } as const;

beforeEach(() => {
  request.mockResolvedValue({
    node_id: "nd_x",
    state: "done",
    outputs: [
      {
        port_id: "spectra",
        port_type: "Spectra",
        result_key: "res_1",
        summary: { shape: [120, 1557] },
      },
    ],
  });
  useProject.setState({
    project: { project_id: "prj_1" } as never,
    checked: { leakageSafe: true, staleNodes: [], issues: [] },
  });
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    edges: [{ id: "eg_1", source: "nd_1", target: "nd_2" }],
  });
  useRun.setState({ nodes: { nd_1: done, nd_2: done } });
});

afterEach(() => {
  cleanup();
});

describe("NodeMarkers", () => {
  it("puts 'Data here' with the output shape under the furthest done block only", async () => {
    show("nd_2");
    const pill = await screen.findByText("Data here · 120 × 1,557");
    expect(pill.querySelector("svg circle")).not.toBeNull(); // drawn dot, no font glyph
    expect(pill.textContent).not.toMatch(/[●✓]/);
    cleanup();
    show("nd_1"); // its child is done too
    expect(screen.queryByText(/Data here/)).toBeNull();
  });

  it("hides 'Data here' on non-furthest done blocks even when outputs are cached (e.g. by NodePeek)", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["outputs", "prj_1", "ppl_1", "nd_1"], {
      node_id: "nd_1",
      state: "done",
      outputs: [
        {
          port_id: "spectra",
          port_type: "Spectra",
          result_key: "res_1",
          summary: { shape: [60, 401] },
        },
      ],
    });
    render(
      <QueryClientProvider client={client}>
        <NodeMarkers id="nd_1" state="done" validates={false} />
      </QueryClientProvider>,
    );
    expect(screen.queryByText(/Data here/)).toBeNull();
  });

  it("shows the leakage badge on validation blocks only while validate says it is safe", () => {
    show("nd_9", true);
    expect(screen.getByText("Leakage-safe").querySelector("svg")).not.toBeNull(); // drawn check
    cleanup();
    useProject.setState({ checked: { leakageSafe: false, staleNodes: [], issues: [] } });
    show("nd_9", true);
    expect(screen.queryByText("Leakage-safe")).toBeNull();
  });
});
