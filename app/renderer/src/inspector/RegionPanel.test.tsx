// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useCanvasView } from "@/state/canvasView";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { RegionPanel } from "./RegionPanel";
import type { BlockDetail } from "./schema";

const mockRequest = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

const DETAIL = {
  block_id: "preprocess.savgol",
  block_class: "preprocess",
  version: "1.0.0",
  title_key: "blocks.preprocess.savgol.title",
  references: [],
  inputs: [],
  outputs: [],
  params: [
    {
      type: "int",
      param_id: "window",
      default: 11,
      min: 3,
      label_key: "blocks.preprocess.savgol.params.window",
      tooltip_key: "blocks.preprocess.savgol.params.window.tip",
      advanced: false,
    },
  ],
} as unknown as BlockDetail;

const node = (id: string) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId: "preprocess.savgol" },
});

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  mockRequest.mockReset();
  mockRequest.mockResolvedValue(DETAIL);
  usePipeline.setState({
    meta: null,
    nodes: [node("nd_1"), node("nd_2")],
    edges: [],
    groups: [
      {
        group_id: "grp_3",
        label: "Smooth",
        node_ids: ["nd_1", "nd_2"],
        promoted_params: [{ node_id: "nd_2", param: "window" }],
        collapsed: true,
      },
    ],
    frames: [{ frame_id: "frm_4", label: "Prep", node_ids: ["nd_1"], color: null, notes: null }],
    unplaced: 0,
    next: 5,
  });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  useRun.setState(EMPTY);
  useCanvasView.setState({ entered: null, region: null });
});
afterEach(cleanup);

describe("RegionPanel", () => {
  it("edits a frame's note in a field with only its label", () => {
    wrap(<RegionPanel region={{ kind: "frame", id: "frm_4" }} />);
    const note = screen.getByRole("textbox", { name: "Frame note" });
    expect(note.hasAttribute("placeholder")).toBe(false);
    fireEvent.change(note, { target: { value: "Check drift" } });
    expect(usePipeline.getState().frames[0]?.notes).toBe("Check drift");
  });

  it("edits a promoted parameter on the inner block", async () => {
    wrap(<RegionPanel region={{ kind: "group", id: "grp_3" }} />);
    fireEvent.click(await screen.findByTitle("Click to type a value"));
    const field = screen.getByRole("textbox", { name: "Smoothing window" });
    fireEvent.change(field, { target: { value: "15" } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(usePipeline.getState().nodes[1]?.data.params).toEqual({ window: 15 }),
    );
    expect(usePipeline.getState().nodes[0]?.data.params).toBeUndefined();
  });

  it("renames a frame but never saves an empty name", () => {
    wrap(<RegionPanel region={{ kind: "frame", id: "frm_4" }} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Cleaning" } });
    expect(usePipeline.getState().frames[0]?.label).toBe("Cleaning");
    fireEvent.change(name, { target: { value: "  " } });
    expect(usePipeline.getState().frames[0]?.label).toBe("Cleaning");
  });

  it("dissolves a group and removes a frame", () => {
    wrap(<RegionPanel region={{ kind: "group", id: "grp_3" }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Ungroup/ }));
    expect(usePipeline.getState().groups).toEqual([]);
    cleanup();
    wrap(<RegionPanel region={{ kind: "frame", id: "frm_4" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove frame" }));
    expect(usePipeline.getState().frames).toEqual([]);
  });
});
