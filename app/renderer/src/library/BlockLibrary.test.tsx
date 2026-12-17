// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.test.tsx
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useShowTips } from "@/settings/appSettings";
import { FAVORITES_KEY, resetLibraryPrefs } from "@/state/libraryPrefs";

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
  search_key: `blocks.${blockId}.search`,
  icon: "glyph",
  fitted: false,
  cost: "light",
  tier: "P0",
  version: "1.0.0",
  inputs: [],
  outputs: [],
});
const BLOCKS = [
  block("model.pls", "model"),
  block("model.plsda", "model"),
  block("preprocess.snv", "preprocess"),
];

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
  useShowTips.setState({ showStudentTips: true });
  resetLibraryPrefs(); // favourites/recent recorded by an entry would show in the next test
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
    // Two status regions exist since R88 (e): the no-match message is the one with the text.
    const noMatch = screen.getByText("No block matches “zzz”.");
    expect(noMatch.getAttribute("role")).toBe("status");
  });

  it("shows Learn popover for blocks with Learn content, plain tooltip for others, and supports drag/click", async () => {
    const withoutLearn: BlockSummary = {
      ...block("model.unregistered", "model"),
      title_key: "blocks.model.plsda.title",
      tooltip_key: "blocks.model.plsda.tip",
    };
    request.mockResolvedValue({ blocks: [block("preprocess.snv", "preprocess"), withoutLearn] });
    const onAdd = renderLibrary();

    // Block without Learn content keeps the plain tooltip.
    const plain = await screen.findByRole("button", { name: "PLS-DA" });
    // The tips switch remounts the entries, so the buttons are looked up again.
    fireEvent.focus(screen.getByRole("button", { name: "PLS-DA" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Assigns samples to classes",
    );
    fireEvent.blur(plain);

    // Block with Learn content opens LearnPopover on focus, suppresses on drag, and adds on click.
    const entry = screen.getByRole("button", { name: "SNV" });
    fireEvent.focus(entry);
    expect(await screen.findByRole("button", { name: "Learn more" })).toBeDefined();

    const setData = vi.fn();
    fireEvent.dragStart(entry, { dataTransfer: { setData } });
    expect(setData).toHaveBeenCalledWith(BLOCK_DRAG_TYPE, "preprocess.snv");
    expect(document.querySelector('[data-learn-popover="preprocess.snv"]')).toBeNull();
    fireEvent.dragEnd(entry);

    fireEvent.click(entry);
    expect(onAdd).toHaveBeenCalledWith("preprocess.snv");
  });

  it("toggles a favourite from its star without adding the block, and persists it", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();

    await screen.findByRole("button", { name: "SNV" });
    expect(screen.queryByRole("region", { name: "Favourites" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add SNV to favourites" }));
    const favourites = screen.getByRole("region", { name: "Favourites" });
    expect(within(favourites).getByRole("button", { name: "SNV" })).toBeDefined();
    expect(
      within(favourites)
        .getByRole("button", { name: "Remove SNV from favourites" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null")).toEqual(["preprocess.snv"]);
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(within(favourites).getByRole("button", { name: "Remove SNV from favourites" }));
    expect(screen.queryByRole("region", { name: "Favourites" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Add SNV to favourites" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null")).toEqual([]);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("lists a clicked block under Recent and hides Favourites/Recent while searching", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();

    await screen.findByRole("button", { name: "SNV" });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add PLS regression to favourites" }));
    expect(screen.getByRole("region", { name: "Favourites" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "SNV" }));
    expect(onAdd).toHaveBeenCalledWith("preprocess.snv");
    const recent = screen.getByRole("region", { name: "Recent" });
    expect(within(recent).getByRole("button", { name: "SNV" })).toBeDefined();

    const search = screen.getByRole("searchbox", { name: "Search blocks" });
    fireEvent.change(search, { target: { value: "scatter" } });
    expect(screen.queryByRole("region", { name: "Favourites" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Preprocess",
    ]);
    expect(screen.getByRole("button", { name: "SNV" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "PLS regression" })).toBeNull();
  });

  it("shows no student tooltip or Learn hover card while tips are off, then shows them when on", async () => {
    const withoutLearn: BlockSummary = {
      ...block("model.unregistered", "model"),
      title_key: "blocks.model.plsda.title",
      tooltip_key: "blocks.model.plsda.tip",
    };
    request.mockResolvedValue({ blocks: [block("preprocess.snv", "preprocess"), withoutLearn] });
    useShowTips.setState({ showStudentTips: false });
    renderLibrary();

    const plain = await screen.findByRole("button", { name: "PLS-DA" });
    fireEvent.focus(plain);
    expect(screen.queryByRole("tooltip")).toBeNull();
    const snv = screen.getByRole("button", { name: "SNV" });
    fireEvent.focus(snv);
    expect(document.querySelector('[data-learn-popover="preprocess.snv"]')).toBeNull();
    fireEvent.blur(snv);

    act(() => {
      useShowTips.setState({ showStudentTips: true });
    });
    // The tips switch remounts the entries, so the buttons are looked up again.
    fireEvent.focus(screen.getByRole("button", { name: "PLS-DA" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Assigns samples to classes",
    );
    fireEvent.focus(screen.getByRole("button", { name: "SNV" }));
    expect(await screen.findByRole("button", { name: "Learn more" })).toBeDefined();
  });

  it("announces an added block in a polite live region, replaces it and clears it (R88 (e))", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();

    await screen.findByRole("button", { name: "SNV" });
    fireEvent.click(screen.getByRole("button", { name: "SNV" }));
    expect(onAdd).toHaveBeenCalledWith("preprocess.snv");
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("Added SNV to the pipeline");

    fireEvent.click(screen.getByRole("button", { name: "PLS regression" }));
    expect(screen.getByRole("status").textContent).toBe("Added PLS regression to the pipeline");
    await waitFor(
      () => {
        expect(screen.getByRole("status").textContent).toBe("");
      },
      { timeout: 2500 },
    );
  });

  it("shows an engine failure and loads again on retry", async () => {
    request.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    expect((await screen.findByRole("alert")).textContent).toContain("Cannot reach the engine");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "SNV" })).toBeDefined();
  });
});
