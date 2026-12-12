// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useLearn } from "@/learn/state";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { InspectorDock } from "./InspectorDock";
import type { BlockDetail } from "./schema";

const mockRequest = vi.hoisted(() => vi.fn());
const mockSaveModel = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

vi.mock("@/predict/predictData", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveModelPackage: mockSaveModel,
}));

vi.mock("@/plots/SpectraOutput", () => ({
  SpectraOutput: ({ resultKey, yLabel }: { resultKey: string; yLabel: string }) => (
    <div data-testid="inspector-plot">{`${yLabel}: ${resultKey}`}</div>
  ),
}));

vi.mock("@/plots/ValidationPlots", () => ({
  ValidationPlots: ({ resultKey }: { resultKey: string }) => (
    <div data-testid="validation-plots">{resultKey}</div>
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
  mockSaveModel.mockReset();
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

  it("shows validation metrics above the parameter form on Results-producing blocks (R116 a)", async () => {
    const NCV_DETAIL: BlockDetail = {
      ...SAVGOL_DETAIL,
      block_id: "validate.nested_cv",
      block_class: "validate",
      title_key: "blocks.validate.nested_cv.title",
      outputs: [{ port_id: "results", port_type: "Results" }],
    };
    mockRequest.mockImplementation((_c: unknown, _m: unknown, route: string) => {
      if (route === "/api/v1/blocks/{block_id}") return Promise.resolve(NCV_DETAIL);
      return Promise.resolve({
        node_id: "nd_1",
        state: "done",
        outputs: [
          {
            port_id: "results",
            port_type: "Results",
            result_key: "res_ncv",
            summary: {
              kind: "nested_cv",
              y_unit: "%",
              leakage_safe: true,
              metrics: { rmsecv: 0.25, r2cv: 0.98 },
            },
          },
        ],
      });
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
          data: { blockId: "validate.nested_cv" },
          selected: true,
        },
      ],
    });

    const { container } = renderDock();
    const metricsEl = await screen.findByText("Prediction error (RMSECV)");
    const paramEl = container.querySelector('[data-param-id="window"]');
    expect(paramEl).not.toBeNull();
    // Metrics appear before the parameter form in DOM order.
    expect(
      metricsEl.compareDocumentPosition(paramEl as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId("validation-plots").textContent).toBe("res_ncv");
  });

  it("shows Save model on model.pls and reports the saved filename", async () => {
    const PLS_DETAIL: BlockDetail = {
      ...SAVGOL_DETAIL,
      block_id: "model.pls",
      block_class: "model",
      title_key: "blocks.model.pls.title",
      outputs: [{ port_id: "model", port_type: "Model" }],
      params: [],
    };
    mockRequest.mockImplementation((_c: unknown, _m: unknown, route: string) => {
      if (route === "/api/v1/blocks/{block_id}") return Promise.resolve(PLS_DETAIL);
      return Promise.resolve({ node_id: "nd_pls", state: "done", outputs: [] });
    });
    mockSaveModel.mockResolvedValue("C:\\models\\gasoline.vcm");

    useProject.setState({ project: { project_id: "prj_1" } as never });
    usePipeline.setState({
      meta: { pipeline_id: "ppl_1" } as never,
      nodes: [
        {
          id: "nd_pls",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "model.pls" },
          selected: true,
        },
      ],
    });

    renderDock();
    const button = await screen.findByRole("button", { name: "Save model" });
    fireEvent.click(button);
    expect((await screen.findByRole("status")).textContent).toBe("Saved to gasoline.vcm");
    expect(mockSaveModel).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "prj_1",
        pipelineId: "ppl_1",
        nodeId: "nd_pls",
      }),
    );
  });
});
