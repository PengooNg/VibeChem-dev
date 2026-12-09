// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Spectra } from "@/api/client";
import "@/i18n";
import { useLearn } from "@/learn/state";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { InspectorDock } from "./InspectorDock";
import type { BlockDetail } from "./schema";

const mockRequest = vi.hoisted(() => vi.fn());
const mockRequestArrow = vi.hoisted(() => vi.fn());
const mockDecodeSpectra = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
  requestArrow: mockRequestArrow,
  decodeSpectra: mockDecodeSpectra,
}));

vi.mock("@/plots/SpectraPlot", () => ({
  SpectraPlot: ({ spectra, yLabel }: { spectra: Spectra; yLabel: string }) => (
    <div data-testid="inspector-plot">{`${yLabel}: ${String(spectra.y.length)} spectra`}</div>
  ),
}));

const SAVGOL_DETAIL: BlockDetail = {
  block_id: "preprocess.savgol",
  block_class: "preprocess",
  version: "1.0.0",
  tier: "P0",
  fitted: false,
  cost: "light",
  icon: "savgol",
  title_key: "blocks.preprocess.savgol.title",
  tooltip_key: "blocks.preprocess.savgol.tip",
  help_key: "blocks.preprocess.savgol.help",
  search_key: "blocks.preprocess.savgol.search",
  custom_panel: null,
  implementation: { library: "scipy", function: "savgol_filter" },
  references: [],
  inputs: [{ port_id: "spectra", port_type: "Spectra", required: true, multiple: false }],
  outputs: [{ port_id: "spectra", port_type: "Spectra" }],
  params: [
    {
      type: "int",
      param_id: "window",
      default: 11,
      min: 3,
      odd_only: true,
      label_key: "blocks.preprocess.savgol.params.window",
      tooltip_key: "blocks.preprocess.savgol.params.window.tip",
      advanced: false,
    },
    {
      type: "int",
      param_id: "polyorder",
      default: 2,
      min: 0,
      constraint: "polyorder < window",
      label_key: "blocks.preprocess.savgol.params.polyorder",
      tooltip_key: "blocks.preprocess.savgol.params.polyorder.tip",
      advanced: false,
    },
  ],
};

function renderDock(focusSignal = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <InspectorDock focusSignal={focusSignal} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockRequest.mockReset();
  mockRequestArrow.mockReset();
  mockDecodeSpectra.mockReset();
  usePipeline.setState({ meta: null, nodes: [], edges: [], unplaced: 0, next: 1 });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  useRun.setState(EMPTY);
  useLearn.getState().reset();
});

afterEach(() => {
  cleanup();
});

describe("InspectorDock", () => {
  it("stays collapsed when nothing is selected, expands on click, and auto-expands on multi-select", () => {
    renderDock();
    expect(screen.queryByText(/Select a block on the canvas/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open inspector" }));
    expect(screen.getByText(/Select a block on the canvas/i)).toBeDefined();
    cleanup();

    usePipeline.setState({
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "preprocess.savgol" },
          selected: true,
        },
        {
          id: "nd_2",
          type: "library",
          position: { x: 200, y: 0 },
          data: { blockId: "preprocess.snv" },
          selected: true,
        },
      ],
    });
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Open inspector" }));
    expect(screen.getByText(/2 blocks selected/i)).toBeDefined();
  });

  it("edits params live, marks downstream done nodes stale, and shows engine BLOCK_PARAM_INVALID", async () => {
    mockRequest.mockImplementation((_c: unknown, _m: unknown, route: string) => {
      if (route === "/api/v1/blocks/{block_id}") return Promise.resolve(SAVGOL_DETAIL);
      return Promise.resolve({ node_id: "nd_1", state: "done", outputs: [] });
    });

    usePipeline.setState({
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "preprocess.savgol" },
          selected: true,
        },
        {
          id: "nd_2",
          type: "library",
          position: { x: 200, y: 0 },
          data: { blockId: "preprocess.snv" },
          selected: false,
        },
      ],
      edges: [{ id: "eg_1", source: "nd_1", target: "nd_2" }],
    });
    useRun.setState({
      seq: 2,
      nodes: {
        nd_1: { state: "done", warning: false, stored: true },
        nd_2: { state: "done", warning: false, stored: true },
      },
    });
    useProject.setState({
      checked: {
        leakageSafe: true,
        staleNodes: [],
        issues: [
          {
            code: "BLOCK_PARAM_INVALID",
            message_key: "errors.block.param_invalid",
            node_id: "nd_1",
            port_id: null,
            severity: "error",
            params: { param_id: "window", reason: "not_odd" },
          },
        ],
      },
    });

    const { container } = renderDock(1);
    await screen.findByText("Savitzky–Golay");

    const windowInput = container.querySelector(
      '[data-param-id="window"] input',
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(document.activeElement).toBe(windowInput);
    });
    expect(container.querySelector('[data-param-id="window"] [role="alert"]')?.textContent).toMatch(
      /odd integer/i,
    );

    fireEvent.change(windowInput, { target: { value: "15" } });
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({ window: 15 });
    expect(useRun.getState().nodes["nd_1"]?.state).toBe("stale");
    expect(useRun.getState().nodes["nd_2"]?.state).toBe("stale");
  });

  it("renders output preview shape and spectra plot when outputs exist", async () => {
    mockRequest.mockImplementation((_c: unknown, _m: unknown, route: string) => {
      if (route === "/api/v1/blocks/{block_id}") return Promise.resolve(SAVGOL_DETAIL);
      return Promise.resolve({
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
    });
    mockRequestArrow.mockResolvedValue(new Uint8Array([1]));
    mockDecodeSpectra.mockReturnValue({
      x: new Float32Array([900, 1700]),
      y: [new Float32Array([0.1, 0.2]), new Float32Array([0.3, 0.4])],
    });

    useProject.setState({ project: { project_id: "prj_1" } as never });
    useRun.setState({
      seq: 1,
      nodes: { nd_1: { state: "done", warning: false, stored: true } },
    });
    usePipeline.setState({
      meta: { pipeline_id: "ppl_1" } as never,
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "preprocess.savgol" },
          selected: true,
        },
      ],
    });

    renderDock();
    expect(await screen.findByText("60 × 401")).toBeDefined();
    expect(await screen.findByTestId("inspector-plot")).toBeDefined();
  });

  it("opens the Learn tab without changing canvas selection (UI_GUIDE §0 C11)", async () => {
    mockRequest.mockImplementation((path: string) => {
      if (path === "/blocks") return Promise.resolve({ blocks: [] });
      if (path === "/blocks/preprocess.snv") {
        return Promise.resolve({
          block_id: "preprocess.snv",
          block_class: "preprocess",
          references: ["barnes1989snv"],
        });
      }
      return Promise.resolve(SAVGOL_DETAIL);
    });
    usePipeline.setState({
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "preprocess.savgol" },
          selected: true,
        },
      ],
    });

    renderDock();
    useLearn.getState().openLearn("preprocess.snv");
    expect(await screen.findByRole("heading", { level: 2, name: "SNV" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Learn" }).getAttribute("aria-selected")).toBe("true");
    // Selection on the canvas stays untouched.
    expect(usePipeline.getState().nodes[0]?.selected).toBe(true);
  });
});
