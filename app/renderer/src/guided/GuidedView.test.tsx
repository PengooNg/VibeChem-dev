// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/guided/GuidedView.test.tsx — Guided mode (T6.16): ordered steps, step
// selection, keyboard focus traversal, run states, engine issues, replicate warnings and the
// empty state.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Edge } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { usePipeline, type PipelineNode } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { GuidedView } from "./GuidedView";

const mockRequest = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

const BLOCKS = [
  { block_id: "data.dataset", title_key: "blocks.data.dataset.title" },
  { block_id: "preprocess.snv", title_key: "blocks.preprocess.snv.title" },
  { block_id: "model.pls", title_key: "blocks.model.pls.title" },
  { block_id: "validate.kfold", title_key: "blocks.validate.kfold.title" },
  { block_id: "validate.group_kfold", title_key: "blocks.validate.group_kfold.title" },
];

const DATASETS = [
  { dataset_id: "ds_olive", name: "Olive oil", has_groups: true, n_groups: 4 },
  { dataset_id: "ds_plain", name: "Plain", has_groups: false, n_groups: 1 },
];

function node(
  id: string,
  blockId: string,
  x: number,
  params?: PipelineNode["data"]["params"],
  label?: string,
): PipelineNode {
  return {
    id,
    type: "library",
    position: { x, y: 0 },
    data: {
      blockId,
      ...(params !== undefined ? { params } : {}),
      ...(label !== undefined ? { label } : {}),
    },
  };
}

function edge(source: string, target: string): Edge {
  return { id: `e_${source}_${target}`, source, target };
}

function renderGuided() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GuidedView />
    </QueryClientProvider>,
  );
}

/** The step row buttons in DOM (step) order. */
function stepButtons(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button[data-step-button]"));
}

function listItem(button: HTMLButtonElement): HTMLElement {
  const item = button.closest("li");
  if (!(item instanceof HTMLElement)) throw new Error("step button is not inside an <li>");
  return item;
}

beforeEach(() => {
  mockRequest.mockReset();
  mockRequest.mockImplementation((_c: unknown, _m: unknown, route: string) => {
    if (route === "/api/v1/blocks") return Promise.resolve({ blocks: BLOCKS });
    if (route === "/api/v1/projects/{project_id}/datasets") {
      return Promise.resolve({ datasets: DATASETS });
    }
    return Promise.resolve({});
  });
  usePipeline.setState({
    meta: null,
    nodes: [],
    edges: [],
    groups: [],
    frames: [],
    unplaced: 0,
    next: 1,
  });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  useRun.setState(EMPTY);
});

afterEach(() => {
  cleanup();
});

describe("GuidedView", () => {
  it("lists the steps in topological order with titles and step counts", async () => {
    usePipeline.setState({
      nodes: [
        node("nd_cv", "validate.kfold", 0),
        node("nd_pls", "model.pls", 100),
        node("nd_snv", "preprocess.snv", 500),
        node("nd_src", "data.dataset", 900),
      ],
      edges: [edge("nd_src", "nd_snv"), edge("nd_snv", "nd_pls"), edge("nd_pls", "nd_cv")],
    });
    const { container } = renderGuided();
    expect(screen.getByRole("heading", { name: "Guided mode" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Steps" });
    await waitFor(() => {
      expect(within(list).getAllByRole("button")[0]?.textContent).toContain("Dataset");
    });

    const buttons = stepButtons(container);
    expect(buttons).toHaveLength(4);
    const titles = ["Dataset", "SNV", "PLS regression", "k-fold CV"];
    buttons.forEach((button, index) => {
      expect(button.textContent).toContain(titles[index] ?? "");
      expect(button.textContent).toContain(`Step ${String(index + 1)} of 4`);
      expect(button.textContent).toContain("Not run yet");
      expect(button.getAttribute("aria-current")).toBeNull();
    });
  });

  it("selects only the activated step with Enter/click on its native button", () => {
    usePipeline.setState({
      nodes: [
        node("nd_1", "data.dataset", 0),
        node("nd_2", "preprocess.snv", 100),
        node("nd_3", "model.pls", 200),
      ],
      edges: [edge("nd_1", "nd_2"), edge("nd_2", "nd_3")],
    });
    const { container } = renderGuided();
    const buttons = stepButtons(container);
    const first = buttons[0];
    const third = buttons[2];
    if (first === undefined || third === undefined) throw new Error("missing step buttons");
    // Enter and Space activate a native <button type="button"> in the browser.
    expect(third.tagName).toBe("BUTTON");
    expect(third.getAttribute("type")).toBe("button");
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    fireEvent(third, enter);
    expect(enter.defaultPrevented).toBe(false);
    // jsdom does not synthesize the browser's Enter -> click activation, so send the click.
    fireEvent.click(third);

    const selection = () =>
      usePipeline.getState().nodes.map((n) => [n.id, n.selected === true] as const);
    expect(selection()).toEqual([
      ["nd_1", false],
      ["nd_2", false],
      ["nd_3", true],
    ]);
    expect(third.getAttribute("aria-current")).toBe("step");

    fireEvent.click(first);
    expect(selection()).toEqual([
      ["nd_1", true],
      ["nd_2", false],
      ["nd_3", false],
    ]);
    expect(first.getAttribute("aria-current")).toBe("step");
    expect(third.getAttribute("aria-current")).toBeNull();
  });

  it("moves focus with ArrowDown/ArrowUp/Home/End without changing the selection", () => {
    usePipeline.setState({
      nodes: [
        node("nd_1", "data.dataset", 0),
        node("nd_2", "preprocess.snv", 100),
        node("nd_3", "model.pls", 200),
      ],
      edges: [edge("nd_1", "nd_2"), edge("nd_2", "nd_3")],
    });
    const { container } = renderGuided();
    const buttons = stepButtons(container);
    const first = buttons[0];
    const second = buttons[1];
    const third = buttons[2];
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("missing step buttons");
    }
    const snapshot = () =>
      JSON.stringify(usePipeline.getState().nodes.map((n) => [n.id, n.selected === true]));
    const before = snapshot();

    first.focus();
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowDown" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "ArrowDown" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "ArrowUp" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(third);

    expect(snapshot()).toBe(before);
    expect(buttons.every((b) => b.getAttribute("aria-current") === null)).toBe(true);
  });

  it("shows each step's run state as text", async () => {
    usePipeline.setState({
      nodes: [
        node("nd_1", "data.dataset", 0),
        node("nd_2", "preprocess.snv", 100),
        node("nd_3", "model.pls", 200),
      ],
      edges: [edge("nd_1", "nd_2"), edge("nd_2", "nd_3")],
    });
    useRun.setState({
      seq: 3,
      nodes: {
        nd_1: { state: "done", warning: false, stored: true },
        nd_2: { state: "error", warning: false, stored: false },
        nd_3: { state: "stale", warning: false, stored: true },
      },
    });
    const { container } = renderGuided();
    const buttons = stepButtons(container);
    await waitFor(() => {
      expect(buttons[0]?.textContent).toContain("Done");
    });
    expect(buttons[0]?.textContent).not.toContain("Error");
    expect(buttons[1]?.textContent).toContain("Error");
    expect(buttons[2]?.textContent).toContain("Out of date");
  });

  it("shows a node's engine issues under its own step, marking errors as alerts", async () => {
    usePipeline.setState({
      nodes: [
        node("nd_1", "data.dataset", 0),
        node("nd_2", "preprocess.snv", 100),
        node("nd_3", "model.pls", 200),
      ],
      edges: [edge("nd_1", "nd_2"), edge("nd_2", "nd_3")],
    });
    useProject.setState({
      checked: {
        leakageSafe: false,
        staleNodes: [],
        issues: [
          {
            code: "BLOCK_PARAM_INVALID",
            message_key: "errors.block.param_invalid",
            node_id: "nd_2",
            port_id: null,
            severity: "error",
            params: { param_id: "window", reason: "not_odd" },
          },
          {
            code: "MISSING_VALUES_REMOVED",
            message_key: "warnings.data.missing_values_removed",
            node_id: "nd_3",
            port_id: null,
            severity: "warning",
            params: { count: 2 },
          },
        ],
      },
    });
    const { container } = renderGuided();
    const buttons = stepButtons(container);
    const first = buttons[0];
    const second = buttons[1];
    const third = buttons[2];
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("missing step buttons");
    }
    const firstItem = listItem(first);
    const secondItem = listItem(second);
    const thirdItem = listItem(third);

    expect(within(secondItem).getByRole("alert").textContent).toContain("Invalid value");
    expect(within(secondItem).getByText(/not_odd/)).toBeDefined();
    expect(within(secondItem).queryByText(/Removed 2 spectrum/)).toBeNull();
    expect(within(thirdItem).getByText(/Removed 2 spectrum/)).toBeDefined();
    expect(within(thirdItem).queryByRole("alert")).toBeNull();
    expect(firstItem.textContent).not.toContain("Invalid value");
    expect(firstItem.textContent).not.toContain("Removed 2 spectrum");
  });

  it("warns when a grouped dataset feeds k-fold, naming the block and group count", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    usePipeline.setState({
      nodes: [
        node("nd_src", "data.dataset", 0, { dataset_id: "ds_olive" }),
        node("nd_fold", "validate.kfold", 100),
      ],
      edges: [edge("nd_src", "nd_fold")],
    });
    renderGuided();
    const warning = await screen.findByText(
      /Replicates detected: 4 groups in the data, but k-fold CV splits rows at random\. Use Group k-fold so replicates stay together\./,
    );
    expect(warning).toBeTruthy();
    expect(screen.getByRole("list", { name: "Things to check" })).toBeDefined();
  });

  it("does not warn for group k-fold on the same grouped dataset", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    usePipeline.setState({
      nodes: [
        node("nd_src", "data.dataset", 0, { dataset_id: "ds_olive" }),
        node("nd_fold", "validate.group_kfold", 100),
      ],
      edges: [edge("nd_src", "nd_fold")],
    });
    renderGuided();
    await screen.findByText("Group k-fold CV");
    expect(mockRequest).toHaveBeenCalledWith(
      expect.anything(),
      "get",
      "/api/v1/projects/{project_id}/datasets",
      expect.anything(),
    );
    // Let the resolved dataset query flush before asserting the warning is absent.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText(/Replicates detected/)).toBeNull();
    expect(screen.queryByRole("list", { name: "Things to check" })).toBeNull();
  });

  it("shows the empty hint and no steps when the pipeline has no blocks", () => {
    renderGuided();
    expect(screen.getByText("No steps yet. Start from a template or import data.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Steps" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Things to check" })).toBeNull();
  });
});
