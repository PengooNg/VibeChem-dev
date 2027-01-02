// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.test.tsx
import i18n from "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setShowStudentTips, useAppPrefs } from "@/settings/appSettings";
import {
  COLLAPSED_KEY,
  FAVORITES_KEY,
  resetLibraryPrefs,
  useLibraryPrefs,
} from "@/state/libraryPrefs";
import { usePipeline } from "@/state/pipeline";
import { INSTANT_TRANSITION } from "@/ui/motion";

import { BlockLibrary } from "./BlockLibrary";
import { BLOCK_DRAG_TYPE } from "./dragType";
import type { BlockSummary } from "./useBlocks";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

// The transition in use is the `custom` value of `AnimatePresence`; jsdom has no layout to animate.
const motionSpy = vi.hoisted(() => ({ transition: undefined as unknown, reduced: false }));
vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();
  return {
    ...actual,
    useReducedMotion: () => motionSpy.reduced,
    AnimatePresence: (props: ComponentProps<typeof actual.AnimatePresence>) => {
      motionSpy.transition = props.custom;
      return <actual.AnimatePresence {...props} />;
    },
  };
});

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
  vi.useRealTimers();
  cleanup();
  motionSpy.reduced = false;
  request.mockReset();
  useAppPrefs.setState({ motion: "system" });
  setShowStudentTips(true);
  resetLibraryPrefs(); // favourites/recent recorded by an entry would show in the next test
});

describe("BlockLibrary", () => {
  it("groups the engine's blocks by class and searches them", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    const preprocess = await screen.findByRole("region", { name: "Preprocessing" });
    expect(
      within(preprocess).getByRole("button", { name: "Standard normal variate (SNV)" }),
    ).toBeDefined();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Preprocessing1",
      "Model2",
      "Groups3",
    ]);

    const search = screen.getByRole("searchbox", { name: "Search nodes" });
    fireEvent.change(search, { target: { value: "scatter" } }); // only in the SNV tooltip
    expect(screen.queryByRole("button", { name: "Partial least squares (PLS)" })).toBeNull();
    expect(screen.getByRole("button", { name: "Standard normal variate (SNV)" })).toBeDefined();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByRole("status").textContent).toBe("No node matches “zzz”.");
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
    const plain = await screen.findByRole("button", { name: "PLS discriminant analysis (PLS-DA)" });
    fireEvent.focus(plain);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Assigns samples to classes",
    );
    fireEvent.blur(plain);

    // Block with Learn content opens LearnPopover on focus, suppresses on drag, and adds on click.
    const entry = screen.getByRole("button", { name: "Standard normal variate (SNV)" });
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

    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Add Standard normal variate (SNV) to favorites" }),
    );
    const favourites = screen.getByRole("region", { name: "Favorites" });
    expect(
      within(favourites).getByRole("button", { name: "Standard normal variate (SNV)" }),
    ).toBeDefined();
    expect(
      within(favourites)
        .getByRole("button", { name: "Remove Standard normal variate (SNV) from favorites" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null")).toEqual(["preprocess.snv"]);
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(
      within(favourites).getByRole("button", {
        name: "Remove Standard normal variate (SNV) from favorites",
      }),
    );
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Add Standard normal variate (SNV) to favorites" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null")).toEqual([]);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("lists recent blocks only while the empty search box has the focus", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();

    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    fireEvent.click(
      screen.getByRole("button", { name: "Add Partial least squares (PLS) to favorites" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Standard normal variate (SNV)" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    // Idle: favourites stay, recent blocks do not show.
    expect(screen.getByRole("region", { name: "Favorites" })).toBeDefined();
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();

    const search = screen.getByRole("searchbox", { name: "Search nodes" });
    act(() => {
      search.focus();
    });
    const recent = screen.getByRole("region", { name: "Recent" });
    const row = within(recent).getByRole("button", { name: "Standard normal variate (SNV)" });
    // Moving on to a recent block keeps the list, so a click on it lands.
    act(() => {
      row.focus();
    });
    fireEvent.click(row);
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Recent" })).toBeDefined();
    act(() => {
      row.blur();
    });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();

    act(() => {
      search.focus();
    });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();

    fireEvent.change(search, { target: { value: "scatter" } });
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Preprocessing1",
    ]);
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("region", { name: "Recent" })).toBeDefined();
  });

  it("does not open Recent from Collapse all, and closes it there", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    useLibraryPrefs.setState({ recent: ["preprocess.snv"] });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    const recent = () => screen.queryByRole("region", { name: "Recent" });
    const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) all$/ });
    act(() => {
      toggle().focus(); // as a press does
    });
    expect(recent()).toBeNull();
    fireEvent.click(toggle());
    expect(recent()).toBeNull();

    act(() => {
      screen.getByRole("searchbox").focus();
    });
    expect(recent()).not.toBeNull();
    act(() => {
      toggle().focus(); // still inside the search box, so the blur keeps the list
    });
    fireEvent.click(toggle());
    expect(recent()).toBeNull();
  });

  it("keeps Recent open while the focus is in the Learn card of a recent block", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    useLibraryPrefs.setState({ recent: ["preprocess.snv"] });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    act(() => {
      screen.getByRole("searchbox").focus();
    });
    const recent = () => screen.queryByRole("region", { name: "Recent" });
    const list = recent();
    if (list === null) throw new Error("no recent list");
    act(() => {
      within(list).getByRole("button", { name: "Standard normal variate (SNV)" }).focus();
    });
    const more = await screen.findByRole("button", { name: "Learn more" });
    act(() => {
      more.focus();
    });
    expect(recent()).not.toBeNull();
    fireEvent.click(more);
    expect(recent()).toBeNull();
  });

  it("closes Recent on a press elsewhere, also after its Learn card took the focus away", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    useLibraryPrefs.setState({ recent: ["preprocess.snv"] });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    const recent = () => screen.queryByRole("region", { name: "Recent" });
    const search = screen.getByRole("searchbox");
    act(() => {
      search.focus();
    });
    act(() => {
      within(recent() as HTMLElement)
        .getByRole("button", { name: "Standard normal variate (SNV)" })
        .focus();
    });
    const more = await screen.findByRole("button", { name: "Learn more" });
    fireEvent.pointerDown(more); // the card belongs to the list
    expect(recent()).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(recent()).toBeNull();
    fireEvent.click(search);
    expect(recent()).not.toBeNull();
  });

  it("has a search-only header with the short placeholder", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    const search = screen.getByRole("searchbox", { name: "Search nodes" });
    expect(search.getAttribute("placeholder")).toBe("Search (/)");
    expect(search.id).toBe("library-search");
    // The class banners are the only headings: the panel has no title of its own.
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Preprocessing1",
      "Model2",
      "Groups3",
    ]);
    expect(screen.queryByText("Drag a node onto the canvas, or click it.")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Nodes" }).classList).toContain(
      "w-[clamp(13rem,24vw,15.75rem)]", // most names on one line (menu-width, 2027-01-02)
    );
  });

  it("heads each section in the colour of its class, with an icon and an item count", async () => {
    request.mockResolvedValue({
      blocks: [...BLOCKS, block("validate.kfold", "validate"), block("plot.x", "plot")],
    });
    useLibraryPrefs.setState({ favorites: ["preprocess.snv"] });
    renderLibrary();
    const banner = await screen.findByRole("button", { name: "Model" });
    const color = (name: string) =>
      screen.getByRole("button", { name }).style.getPropertyValue("--section");
    expect(color("Model")).toBe("var(--banner-model, var(--banner-data))");
    expect(color("Validate")).toBe("var(--banner-validation, var(--banner-data))");
    expect(color("Plot")).toBe("var(--banner-plot, var(--banner-data))");
    expect(color("Groups")).toBe("var(--banner-groups, var(--banner-data))");
    for (const name of ["bg-(--section)", "text-white", "min-h-8", "w-full"])
      expect(banner.classList).toContain(name);
    // A flat card of its own per section, on the recessed frame that ends in the chrome divider.
    const section = screen.getByRole("region", { name: "Model" });
    for (const name of ["rounded-lg", "border", "bg-surface", "shadow-(--shadow-card)"])
      expect(section.classList).toContain(name);
    const frame = screen.getByRole("complementary", { name: "Nodes" });
    for (const name of ["bg-chrome-bg", "border-r", "border-(--chrome-divider)"])
      expect(frame.classList).toContain(name);
    const rows = [...section.querySelectorAll("li > div")];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.classList).toContain("hover:bg-hover");
    fireEvent.click(banner);
    await waitFor(() => {
      expect(section.querySelector("li")).toBeNull();
    });
    fireEvent.click(banner);
    expect(banner.querySelector("svg")?.getAttribute("width")).toBe("16");
    const counts = (name: string) =>
      screen.getByRole("button", { name }).querySelector(".tabular-nums")?.textContent;
    expect(counts("Model")).toBe("2");
    expect(counts("Preprocessing")).toBe("1");
    // The favourites, validation, groups and plot sections have distinct hues.
    expect(new Set(["Favorites", "Validate", "Groups", "Plot"].map(color)).size).toBe(4);
    // One icon per section, each its own, before the label.
    const icons = ["Preprocessing", "Validate", "Model", "Groups", "Plot"].map(
      (name) => screen.getByRole("button", { name }).querySelector("svg")?.innerHTML,
    );
    expect(new Set(icons).size).toBe(5);
    expect(icons).not.toContain(undefined);
  });

  it("shows the glyph of every block in its class tint, in all lists", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    useLibraryPrefs.setState({ favorites: ["model.pls"], recent: ["preprocess.snv"] });
    renderLibrary();
    const glyphIn = (list: string, name: string) =>
      within(screen.getByRole("region", { name: list }))
        .getByRole("button", { name })
        .querySelector("svg[data-glyph]");
    await screen.findByRole("region", { name: "Model" });
    act(() => {
      screen.getByRole("searchbox").focus();
    });
    expect(glyphIn("Model", "PLS discriminant analysis (PLS-DA)")?.getAttribute("data-glyph")).toBe(
      "model.plsda",
    );
    expect(glyphIn("Favorites", "Partial least squares (PLS)")?.getAttribute("data-glyph")).toBe(
      "model.pls",
    );
    expect(
      glyphIn("Recent", "Standard normal variate (SNV)")?.parentElement?.getAttribute("style"),
    ).toContain("var(--block-preprocess)");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "pls" } });
    expect(glyphIn("Model", "Partial least squares (PLS)")).not.toBeNull();
  });

  it("lists the groups like blocks: add, drag, search and fold", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    usePipeline.setState({ nodes: [], execGroups: [] });
    const onAdd = renderLibrary();
    const section = await screen.findByRole("region", { name: "Groups" });
    expect([...section.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Best of",
      "One of",
      "All of",
    ]);
    const row = within(section).getByRole("button", { name: "One of" });
    const setData = vi.fn();
    fireEvent.dragStart(row, { dataTransfer: { setData } });
    expect(setData).toHaveBeenCalledWith(BLOCK_DRAG_TYPE, "group:one_of");
    fireEvent.dragEnd(row);
    fireEvent.click(row);
    expect(usePipeline.getState().execGroups.map((g) => g.kind)).toEqual(["one_of"]);
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "best of" } });
    expect(screen.getAllByRole("listitem")[0]?.textContent).toBe("Best of");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Groups" }));
    expect(useLibraryPrefs.getState().collapsedSections).toEqual(["groups"]);
  });

  it("lists Validation, ISO 12099 and the tests, not the retired Compare block (DC-15)", async () => {
    request.mockResolvedValue({
      blocks: [
        ...BLOCKS,
        block("validate.kfold", "validate"),
        block("validate.validation", "validate"),
        block("validate.iso12099", "validate"),
        block("validate.compare", "validate"),
      ],
    });
    useLibraryPrefs.setState({ favorites: ["validate.kfold"] });
    renderLibrary();
    const section = await screen.findByRole("region", { name: "Validate" });
    const titles = [...section.querySelectorAll("li")].map((li) => li.textContent);
    expect(titles).toHaveLength(2 + 7);
    expect(titles.some((title) => /compare/i.test(title ?? ""))).toBe(false);
    for (const title of [
      "k-fold CV",
      "Repeated k-fold",
      "Group k-fold",
      "Leave-one-out",
      "Monte Carlo",
      "Test set",
      "Permutation",
    ]) {
      expect(titles).toContain(title);
    }
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull(); // the old block's id
    expect(screen.getAllByRole("button", { name: "k-fold CV" })).toHaveLength(1); // test:kfold only, not hidden validate.kfold
  });

  it("drags and adds a test as test:<type>", async () => {
    request.mockResolvedValue({ blocks: [block("validate.validation", "validate")] });
    const onAdd = renderLibrary();
    const entry = await screen.findByRole("button", { name: "k-fold CV" });
    const setData = vi.fn();
    fireEvent.dragStart(entry, { dataTransfer: { setData, effectAllowed: "" } });
    expect(setData).toHaveBeenCalledWith(BLOCK_DRAG_TYPE, "test:kfold");
    fireEvent.dragEnd(entry);
    fireEvent.click(entry);
    expect(onAdd).toHaveBeenCalledWith("test:kfold");
  });

  it("finds blocks by their short name, marks the match and works from the keyboard", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    const search = screen.getByRole<HTMLInputElement>("searchbox");
    act(() => {
      search.focus();
    });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onAdd).not.toHaveBeenCalled(); // nothing was searched

    fireEvent.change(search, { target: { value: "PLS" } });
    const hit = screen.getByRole("button", { name: /^Partial least squares/ });
    expect(hit.querySelector("mark")?.textContent).toBe("PLS");
    fireEvent.change(search, { target: { value: "least" } });
    expect(hit.textContent).toBe("Partial least squares (PLS)");
    expect(hit.querySelector("mark")?.textContent).toBe("least");
    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledExactlyOnceWith("model.pls");

    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.activeElement).toBe(hit);
    act(() => {
      search.focus();
    });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search.value).toBe("");
    expect(screen.getByRole("region", { name: "Recent" })).toBeDefined();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
  });

  it("moves ArrowDown from the search box to the first section heading when every section is folded", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Standard normal variate (SNV)" })).toBeNull();
    });
    const search = screen.getByRole("searchbox");
    act(() => {
      search.focus();
    });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Preprocessing" }));
  });

  it("collapses all visible sections with one toggle and expands them all again", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    useLibraryPrefs.setState({ favorites: ["preprocess.snv"] });
    renderLibrary();
    await screen.findAllByRole("button", { name: "Standard normal variate (SNV)" });
    const toggle = screen.getByRole("button", { name: "Collapse all" });
    expect(toggle.classList).toContain("size-8");
    expect(toggle.nextElementSibling).toBeNull();
    expect(toggle.previousElementSibling?.tagName).toBe("INPUT");
    fireEvent.click(screen.getByRole("button", { name: "Preprocessing" }));
    expect(useLibraryPrefs.getState().collapsedSections).toEqual(["preprocess"]);
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(useLibraryPrefs.getState().collapsedSections).toEqual([
      "favorites",
      "preprocess",
      "model",
      "groups",
    ]);
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "null")).toEqual([
      "favorites",
      "preprocess",
      "model",
      "groups",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(useLibraryPrefs.getState().collapsedSections).toEqual([]);
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "null")).toEqual([]);
    expect(screen.getByRole("button", { name: "Collapse all" })).toBeDefined();
  });

  it("keeps the fold state of hidden sections across Collapse all and Expand all", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    // Favourites has a saved folded state but is not shown while empty.
    useLibraryPrefs.setState({ collapsedSections: ["favorites"] });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    expect(screen.queryByRole("region", { name: "Favorites" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(useLibraryPrefs.getState().collapsedSections).toEqual([
      "preprocess",
      "model",
      "groups",
      "favorites",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(useLibraryPrefs.getState().collapsedSections).toEqual(["favorites"]);
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "null")).toEqual(["favorites"]);
  });

  it("disables the collapse toggle while searching", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "scatter" } });
    const toggle = screen.getByRole("button", { name: "Collapse all" });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(toggle);
    expect(useLibraryPrefs.getState().collapsedSections).toEqual([]);
  });

  it("folds the favourites and remembers it", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    useLibraryPrefs.setState({ favorites: ["model.pls"] });
    renderLibrary();
    const section = await screen.findByRole("region", { name: "Favorites" });
    const heading = within(section).getByRole("button", { name: "Favorites" });
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]")).toEqual(["favorites"]);
  });

  it("lists one scaling block, found by the old names", async () => {
    const old = ["mean_centre", "autoscale", "pareto", "range_scale", "shift_scale"];
    request.mockResolvedValue({
      blocks: ["scale", ...old].map((name) => block(`preprocess.${name}`, "preprocess")),
    });
    renderLibrary();
    const section = await screen.findByRole("region", { name: "Preprocessing" });
    expect(section.querySelectorAll("li")).toHaveLength(1);
    for (const query of [
      "mean center",
      "autoscale",
      "pareto",
      "range scaling",
      "shift and scale",
    ]) {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });
      expect(
        screen.getByRole("region", { name: "Preprocessing" }).querySelectorAll("li"),
      ).toHaveLength(1);
    }
  });

  it("folds a section, remembers it, and opens it while searching", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    const banner = await screen.findByRole("button", { name: "Preprocessing" });
    // 12 px and smaller: the tight spacing of headings is not for them.
    for (const label of [banner, banner.querySelector(".tabular-nums")])
      expect(label?.classList).toContain("tracking-normal");
    expect(banner.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(banner);
    expect(banner.getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Standard normal variate (SNV)" })).toBeNull();
    });
    expect(screen.getByRole("button", { name: "Partial least squares (PLS)" })).toBeDefined();
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "null")).toEqual(["preprocess"]);

    // A new mount reads the same folded state.
    cleanup();
    renderLibrary();
    await screen.findByRole("button", { name: "Partial least squares (PLS)" });
    expect(screen.queryByRole("button", { name: "Standard normal variate (SNV)" })).toBeNull();

    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "scatter" } });
    expect(screen.getByRole("button", { name: "Standard normal variate (SNV)" })).toBeDefined();
    const open = screen.getByRole("button", { name: "Preprocessing" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(open); // no effect while searching
    expect(useLibraryPrefs.getState().collapsedSections).toEqual(["preprocess"]);

    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Standard normal variate (SNV)" })).toBeNull();
    });
  });

  it("glides a section only for a pointer click without reduced motion", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    const banner = await screen.findByRole("button", { name: "Model" });
    fireEvent.click(banner, { detail: 1 });
    expect(motionSpy.transition).toMatchObject({ duration: 0.24 });
    fireEvent.click(banner, { detail: 0 }); // Enter or Space
    expect(motionSpy.transition).toBe(INSTANT_TRANSITION);
    fireEvent.click(banner, { detail: 1 });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "pls" } });
    expect(motionSpy.transition).toBe(INSTANT_TRANSITION);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    motionSpy.reduced = true;
    fireEvent.click(screen.getByRole("button", { name: "Model" }), { detail: 1 });
    expect(motionSpy.transition).toBe(INSTANT_TRANSITION);
  });

  it("glides Collapse all / Expand all on pointer click only, staying instant for keyboard and reduced motion", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    await screen.findByRole("button", { name: "Model" });
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }), { detail: 1 });
    expect(motionSpy.transition).toMatchObject({ duration: 0.24 });
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }), { detail: 0 });
    expect(motionSpy.transition).toBe(INSTANT_TRANSITION);
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }), { detail: 1 });
    expect(motionSpy.transition).toMatchObject({ duration: 0.24 });
    motionSpy.reduced = true;
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }), { detail: 1 });
    expect(motionSpy.transition).toBe(INSTANT_TRANSITION);
  });

  it("glides nothing when the app's Motion setting is reduced, even if the OS setting is not", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    const banner = await screen.findByRole("button", { name: "Model" });
    fireEvent.click(banner, { detail: 1 });
    expect(motionSpy.transition).toMatchObject({ duration: 0.24 });
    act(() => {
      useAppPrefs.setState({ motion: "reduced" });
    });
    expect(document.documentElement.dataset.motion).toBe("reduced");
    fireEvent.click(banner, { detail: 1 });
    expect(motionSpy.transition).toBe(INSTANT_TRANSITION);
  });

  it("hides an unset star until its row is hovered or focused, and always shows a set one", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    const star = await screen.findByRole("button", {
      name: "Add Standard normal variate (SNV) to favorites",
    });
    for (const name of [
      "opacity-0",
      "group-hover:opacity-100",
      "group-focus-within:opacity-100",
      "focus-visible:opacity-100",
      "min-h-8",
      "min-w-8",
      "cursor-pointer",
    ])
      expect(star.classList).toContain(name);
    expect(star.parentElement?.classList).toContain("group");
    fireEvent.click(star);
    for (const set of screen.getAllByRole("button", {
      name: "Remove Standard normal variate (SNV) from favorites",
    })) {
      expect(set.classList).toContain("opacity-100");
      expect(set.classList).not.toContain("opacity-0");
    }
  });

  it("opens no tip on a fast pointer sweep, and one after 400 ms of rest", async () => {
    const plain = (blockId: string, name: string): BlockSummary => ({
      ...block(blockId, "model"),
      title_key: `blocks.model.${name}.title`,
      tooltip_key: `blocks.model.${name}.tip`,
    });
    request.mockResolvedValue({
      blocks: [block("preprocess.snv", "preprocess"), plain("x.a", "plsda"), plain("x.b", "pls")],
    });
    renderLibrary();
    const snv = await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    const first = screen.getByRole("button", { name: "PLS discriminant analysis (PLS-DA)" });
    const second = screen.getByRole("button", { name: "Partial least squares (PLS)" });
    const learnCard = () => document.querySelector('[data-learn-popover="preprocess.snv"]');
    vi.useFakeTimers();
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const enter = (row: HTMLElement) => {
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      fireEvent.pointerMove(row, { pointerType: "mouse" });
    };
    const leave = (row: HTMLElement) => fireEvent.pointerLeave(row, { pointerType: "mouse" });

    for (const row of [snv, first, second]) {
      enter(row);
      await wait(120);
      leave(row);
    }
    await wait(1000);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(learnCard()).toBeNull();

    enter(first);
    await wait(390);
    expect(screen.queryByRole("tooltip")).toBeNull();
    await wait(20);
    expect(screen.getByRole("tooltip").textContent).toContain("Assigns samples to classes");
    // The neighbour opens at once after that.
    leave(first);
    await wait(0);
    // The first move leaves the open tip's grace area; the next one counts for the new row.
    fireEvent.pointerMove(second, { pointerType: "mouse", clientX: 500, clientY: 500 });
    await wait(0);
    fireEvent.pointerMove(second, { pointerType: "mouse", clientX: 500, clientY: 501 });
    await wait(0);
    expect(screen.getByRole("tooltip").textContent).not.toContain("Assigns samples to classes");
    leave(second);
    await wait(1000);

    enter(snv);
    await wait(390);
    expect(learnCard()).toBeNull();
    await wait(20);
    expect(learnCard()).not.toBeNull();
    vi.useRealTimers();
    expect(await screen.findByRole("button", { name: "Learn more" })).toBeDefined();
  });

  it("shows the tooltip and the Learn card also where the old tips switch was left off", async () => {
    const withoutLearn: BlockSummary = {
      ...block("model.unregistered", "model"),
      title_key: "blocks.model.plsda.title",
      tooltip_key: "blocks.model.plsda.tip",
    };
    request.mockResolvedValue({ blocks: [block("preprocess.snv", "preprocess"), withoutLearn] });
    setShowStudentTips(false);
    renderLibrary();

    fireEvent.focus(
      await screen.findByRole("button", { name: "PLS discriminant analysis (PLS-DA)" }),
    );
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Assigns samples to classes",
    );
    fireEvent.focus(screen.getByRole("button", { name: "Standard normal variate (SNV)" }));
    expect(await screen.findByRole("button", { name: "Learn more" })).toBeDefined();
  });

  it("sets a text with several methods as one line and a list", async () => {
    i18n.addResource(
      "en",
      "common",
      "test_tip",
      "Removes a drifting baseline.\n• AsLS: asymmetric smoothing\n• SNIP: peak clipping",
    );
    const many = { title_key: "blocks.model.plsda.title", tooltip_key: "test_tip" };
    request.mockResolvedValue({ blocks: [{ ...block("model.unregistered", "model"), ...many }] });
    renderLibrary();

    fireEvent.focus(
      await screen.findByRole("button", { name: "PLS discriminant analysis (PLS-DA)" }),
    );
    const tip = await screen.findByRole("tooltip");
    expect(tip.querySelector("p")?.textContent).toBe("Removes a drifting baseline.");
    expect([...tip.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "AsLS: asymmetric smoothing",
      "SNIP: peak clipping",
    ]);
  });

  it("announces an added block in a polite live region, replaces it and clears it (R88 (e))", async () => {
    request.mockResolvedValue({ blocks: BLOCKS });
    const onAdd = renderLibrary();

    await screen.findByRole("button", { name: "Standard normal variate (SNV)" });
    fireEvent.click(screen.getByRole("button", { name: "Standard normal variate (SNV)" }));
    expect(onAdd).toHaveBeenCalledWith("preprocess.snv");
    const status = screen.getByTestId("library-announce");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("Added Standard normal variate (SNV) to the pipeline");

    fireEvent.click(screen.getByRole("button", { name: "Partial least squares (PLS)" }));
    expect(screen.getByTestId("library-announce").textContent).toBe(
      "Added Partial least squares (PLS) to the pipeline",
    );
    await waitFor(
      () => {
        expect(screen.getByTestId("library-announce").textContent).toBe("");
      },
      { timeout: 2500 },
    );
  });

  it("shows an engine failure and loads again on retry", async () => {
    request.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ blocks: BLOCKS });
    renderLibrary();
    expect((await screen.findByRole("alert")).textContent).toContain("try again");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("button", { name: "Standard normal variate (SNV)" }),
    ).toBeDefined();
  });
});
