// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/staleOnEdit.test.tsx — changing a setting in the Block panel marks the block and
// the blocks after it as out of date (moved here from the Inspector dock's tests).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { EMPTY, useRun } from "@/state/run";

import { BlockPanel } from "./BlockPanel";
import { usePanel } from "./panelState";

const DETAIL = {
  block_id: "model.pls",
  title_key: "blocks.model.pls.title",
  inputs: [],
  outputs: [],
  params: [
    {
      type: "int",
      param_id: "n_components",
      default: 5,
      min: 1,
      label_key: "blocks.model.pls.params.n_components",
      tooltip_key: "blocks.model.pls.params.n_components.tip",
      advanced: false,
    },
  ],
};
vi.mock("@/api/client", async (original) => ({
  ...(await original<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: () => Promise.resolve(DETAIL),
}));
vi.mock("@/viewers/ResultViewer", () => ({ ResultViewer: () => null }));

const node = (id: string, blockId: string) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId },
});
const done = { state: "done", warning: false, stored: true } as const;

beforeEach(() => {
  usePipeline.setState({
    nodes: [node("nd_snv", "preprocess.snv"), node("nd_pls", "model.pls"), node("nd_cv", "x.y")],
    edges: [
      { id: "e_1", source: "nd_snv", target: "nd_pls" },
      { id: "e_2", source: "nd_pls", target: "nd_cv" },
    ],
  });
  useRun.setState({ ...EMPTY, nodes: { nd_snv: done, nd_pls: done, nd_cv: done } });
});
afterEach(() => {
  cleanup();
  usePanel.setState({ open: false, nodeId: null });
  usePipeline.setState({ nodes: [], edges: [] });
  useRun.setState(EMPTY);
});

it("marks the changed block and those after it, not those before it", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BlockPanel onOpenDocs={vi.fn()} />
    </QueryClientProvider>,
  );
  act(() => {
    usePanel.getState().openPanel("nd_pls");
  });
  fireEvent.click(await screen.findByTitle("Click to type a value"));
  const field = screen.getByRole("textbox");
  fireEvent.change(field, { target: { value: "7" } });
  fireEvent.blur(field);
  expect(usePipeline.getState().nodes[1]?.data.params).toEqual({ n_components: 7 });
  const states = Object.entries(useRun.getState().nodes).map(([id, run]) => [id, run.state]);
  expect(Object.fromEntries(states)).toEqual({ nd_snv: "done", nd_pls: "stale", nd_cv: "stale" });
});
