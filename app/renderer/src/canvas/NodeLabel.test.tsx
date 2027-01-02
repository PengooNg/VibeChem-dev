// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/NodeLabel.test.tsx — a renamed block, and one with its own name, on the canvas card.
import "@/i18n";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";
import { useExecution } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

const startRun = vi.hoisted(() => vi.fn());

vi.mock("@/state/execution", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startRun,
}));
vi.mock("@xyflow/react", async (importOriginal) => {
  const { createElement } = await import("react");
  return {
    ...(await importOriginal<object>()),
    useConnection: () => null,
    useUpdateNodeInternals: () => vi.fn(),
    useStore: (selector: (state: { transform: [number, number, number] }) => unknown) =>
      selector({ transform: [0, 0, 1] }),
    Handle: (props: { id: string; type: string; title: string }) =>
      createElement("div", {
        "data-handleid": props.id,
        "data-handletype": props.type,
        title: props.title,
      }),
  };
});

const BLOCKS: BlockSummary[] = [
  {
    block_id: "model.pls",
    block_class: "model",
    title_key: "blocks.model.pls.title",
    tooltip_key: "blocks.model.pls.tip",
    search_key: "blocks.model.pls.search",
    fitted: true,
    cost: "heavy",
    inputs: [],
    outputs: [],
  } as unknown as BlockSummary,
];

vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: BLOCKS }) }));
vi.mock("@/inspector/useBlockDetail", () => ({ useBlockDetail: () => ({ data: undefined }) }));
vi.mock("./usePortTypes", () => ({ usePortTypes: () => ({ data: { compatibility: [] } }) }));

import { LibraryNode } from "./LibraryNode";

const node = (id: string, blockId: string, data: Partial<PipelineNode["data"]> = {}) =>
  ({
    id,
    type: "library",
    position: { x: 0, y: 0 },
    data: { blockId, ...data },
  }) as PipelineNode;

function show(data: Partial<PipelineNode["data"]> = {}) {
  const entry = node("pls", "model.pls", data);
  usePipeline.setState({ nodes: [entry], edges: [] });
  const props = {
    id: entry.id,
    data: entry.data,
    selected: false,
  } as unknown as Parameters<typeof LibraryNode>[0];
  render(<LibraryNode {...props} />);
}

beforeEach(() => {
  useProject.setState({ project: { project_id: "prj_1" } as never, checked: null });
  useRun.setState({ nodes: {} });
  useExecution.setState({ autoRun: true, manualRunId: null });
});
afterEach(cleanup);

describe("LibraryNode card name", () => {
  it("shows a custom renamed label on the card face and keeps the block title in the tooltip", () => {
    show({ label: "Octane model" });
    expect(screen.getByText("Octane model")).toBeDefined();
    expect(screen.queryByText("Partial least squares (PLS)")).toBeNull();
    expect(screen.getByTestId("block-widget").title).toContain("Partial least squares (PLS)");
  });

  it("shows an acronym everybody knows, with the full name in the tooltip", () => {
    show();
    expect(screen.getByText("PLS")).toBeDefined();
    expect(screen.getByTestId("block-widget").title).toContain("Partial least squares (PLS)");
  });
});
