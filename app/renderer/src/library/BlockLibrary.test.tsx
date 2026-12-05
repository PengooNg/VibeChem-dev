// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.test.tsx
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { placedNodes } from "@/canvas/placedBlocks";

import { BlockLibrary } from "./BlockLibrary";
import { BLOCK_DRAG_TYPE } from "./dragType";
import type { BlockSummary } from "./useBlocks";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

const block = (blockId: string, blockClass: string): BlockSummary => ({
  block_id: blockId,
  block_class: blockClass,
  title_key: `blocks.${blockId}.title`,
  tooltip_key: `blocks.${blockId}.tip`,
  icon: "glyph",
  fitted: false,
  tier: "P0",
  version: "1.0.0",
  inputs: [],
  outputs: [],
});
const BLOCKS = [block("model.pls", "model"), block("preprocess.snv", "preprocess")];

function renderLibrary(onAdd = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <BlockLibrary onAdd={onAdd} />
    </QueryClientProvider>,
  );
  return onAdd;
}

afterEach(() => {
  cleanup();
  request.mockReset();
});

describe("BlockLibrary", () => {
  it("groups the engine's blocks by class and searches them", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    const preprocess = await screen.findByRole("region", { name: "Preprocess" });
    expect(within(preprocess).getByRole("button", { name: "SNV" })).toBeDefined();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Preprocess",
      "Model",
    ]);

    const search = screen.getByRole("searchbox", { name: "Search blocks" });
    fireEvent.change(search, { target: { value: "scatter" } }); // only in the SNV tooltip
    expect(screen.queryByRole("button", { name: "PLS regression" })).toBeNull();
    expect(screen.getByRole("button", { name: "SNV" })).toBeDefined();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByRole("status").textContent).toBe("No block matches “zzz”.");
  });

  it("shows the tooltip text on focus, puts the block id on a drag and adds on click", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();
    const entry = await screen.findByRole("button", { name: "SNV" });
    fireEvent.focus(entry);
    expect((await screen.findByRole("tooltip")).textContent).toContain("Standard normal variate");

    const setData = vi.fn();
    fireEvent.dragStart(entry, { dataTransfer: { setData } });
    expect(setData).toHaveBeenCalledWith(BLOCK_DRAG_TYPE, "preprocess.snv");

    fireEvent.click(entry);
    expect(onAdd).toHaveBeenCalledWith("preprocess.snv");
  });

  it("shows an engine failure and loads again on retry", async () => {
    request.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    expect((await screen.findByRole("alert")).textContent).toContain("Cannot reach the engine");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "SNV" })).toBeDefined();
  });
});

describe("placedNodes", () => {
  it("keeps drop points, puts clicked blocks on a grid and skips unknown ids", () => {
    const placed = [
      { blockId: "model.pls", position: { x: 5, y: 6 } },
      { blockId: "gone.block" },
      { blockId: "preprocess.snv" },
      { blockId: "preprocess.snv" },
    ];
    const nodes = placedNodes(placed, BLOCKS, (b) => b.block_id);
    expect(nodes.map((n) => n.position)).toEqual([
      { x: 5, y: 6 },
      { x: 0, y: 160 },
      { x: 220, y: 160 },
    ]);
    expect(new Set(nodes.map((n) => n.id)).size).toBe(3);
  });
});
