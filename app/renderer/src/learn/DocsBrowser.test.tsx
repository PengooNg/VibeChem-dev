// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/DocsBrowser.test.tsx — the documentation browser: index, search,
// Back/Forward history and family overview pages (plan_phase7.md §11.1).
import i18next from "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LearnPanel from "./LearnPanel";
import { clearLearnCache, registerLearnContent } from "./registry";
import { useLearn } from "./state";
import type { LearnContent } from "./types";

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: (_connection: unknown, _method: string, path: string) =>
    path === "/api/v1/blocks"
      ? Promise.resolve({ blocks: [] })
      : Promise.reject(new Error(`unexpected ${path}`)),
}));

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function panel(blockId: string | null, onSelectBlock = vi.fn(), queries = client()) {
  return (
    <QueryClientProvider client={queries}>
      <LearnPanel blockId={blockId} onSelectBlock={onSelectBlock} />
    </QueryClientProvider>
  );
}

const page = () => document.querySelector("[data-learn-panel]")?.getAttribute("data-learn-panel");
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
/** Types in the search box and waits for the list to be drawn for it (late under load). */
const search = async (query: string) => {
  const box = screen.getByRole<HTMLInputElement>("searchbox");
  fireEvent.change(box, { target: { value: query } });
  await waitFor(() => {
    expect(box.value).toBe(query);
  });
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanup();
  while (cleanups.length > 0) cleanups.pop()?.();
  clearLearnCache();
  useLearn.getState().reset();
});

describe("docs index", () => {
  it("lists every page grouped by family, with the overview pages on the family", async () => {
    render(panel(null));
    await screen.findByRole("searchbox");
    const families = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(families).toEqual([
      "Data",
      "Preprocessing",
      "Exploration",
      "Splits",
      "Validation",
      "Variable selection",
      "Models",
      "Statistics",
      "Plots",
    ]);
    for (const name of [
      "Getting started",
      "Which preprocessing?",
      "Which baseline method?",
      "Which split?",
      "Which validation?",
      "Which variable selection?",
      "Which regression model?",
      "Which classification model?",
      "Standard normal variate (SNV)",
      "Correlation test",
    ]) {
      expect(button(name)).toBeDefined();
    }
  });

  it.each([
    ["a title", "savitzky", "Savitzky–Golay"],
    ["a summary", "cosmic rays", "Spike removal"],
    ["a block id", "select.vip", "Variable importance in projection (VIP)"],
    ["a keyword", "rubber band", "Baseline correction"],
    ["Japanese text", "ベースライン", "Baseline correction"],
    ["Vietnamese text", "đường nền", "Baseline correction"],
  ])("finds pages by %s as you type", async (_by, query, title) => {
    render(panel(null));
    await screen.findByRole("searchbox");
    await search(query);
    expect(button(title)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Dataset" })).toBeNull();
  });

  it("finds pages by Chinese text in the Chinese interface", async () => {
    await i18next.changeLanguage("zh");
    await waitFor(() => {
      expect(i18next.hasResourceBundle("zh", "learn")).toBe(true);
    });
    cleanups.push(() => void i18next.changeLanguage("en"));
    render(panel(null));
    await screen.findByRole("searchbox");
    await search("宇宙射线"); // in the summary of spike removal, not in its title
    expect(button(i18next.t("blocks.preprocess.despike.title", { ns: "common" }))).toBeDefined();
  });

  it("says when nothing matches", async () => {
    render(panel(null));
    await screen.findByRole("searchbox");
    await search("zzzzqqq");
    expect(screen.getByText("No page matches.")).toBeDefined();
  });
});

describe("docs history", () => {
  it("goes back and forward with the buttons and with Alt+arrows", async () => {
    const onSelect = vi.fn();
    render(panel(null, onSelect));
    await screen.findByRole("searchbox");
    expect(button("Back").disabled).toBe(true);
    expect(button("Forward").disabled).toBe(true);
    expect(button("All pages").disabled).toBe(true);

    await search("snv");
    fireEvent.click(button("Standard normal variate (SNV)"));
    expect(onSelect).toHaveBeenCalledWith("preprocess.snv");
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });
    expect(page()).toBe("preprocess.snv");

    fireEvent.click(button("Back"));
    expect(page()).toBe("empty");
    // The search is still there when you come back to the list.
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("snv");

    fireEvent.click(button("Forward"));
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });

    const view = document.activeElement as HTMLElement;
    fireEvent.keyDown(view, { key: "ArrowLeft", altKey: true });
    expect(page()).toBe("empty");
    fireEvent.keyDown(view, { key: "ArrowRight", altKey: true });
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });

    fireEvent.click(button("All pages"));
    expect(page()).toBe("empty");
  });

  it("opens a requested block at once, again after browsing away, and keeps it on remount", async () => {
    const queries = client();
    const view = render(panel("preprocess.snv", vi.fn(), queries));
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });
    fireEvent.click(button("All pages"));
    expect(page()).toBe("empty");

    // "?" on the same block asks for it again.
    act(() => {
      useLearn.getState().openLearn("preprocess.snv");
    });
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });

    view.rerender(panel("model.pls", vi.fn(), queries));
    await screen.findByRole("heading", { level: 2, name: "Partial least squares (PLS)" });
    fireEvent.click(button("Back"));
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });

    // The drawer unmounts the panel on another tab: the page stays.
    view.unmount();
    render(panel("model.pls", vi.fn(), queries));
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });
    expect(button("Forward").disabled).toBe(false);
  });
});

describe("docs search and focus", () => {
  it("has its search on every page; typing goes to the index and keeps the focus", async () => {
    render(panel("preprocess.snv"));
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });
    const box = screen.getByRole("searchbox");
    act(() => {
      box.focus();
    });
    await search("jackknife");
    expect(page()).toBe("empty");
    expect(button("Jackknife selection")).toBeDefined();
    expect(document.activeElement).toBe(box);
    fireEvent.click(button("Back"));
    await waitFor(() => expect(page()).toBe("preprocess.snv")); // one step, whatever was typed
  });

  it("leaves the focus on Back until there is nothing to go back to, and tells the host", async () => {
    const onSelect = vi.fn();
    render(panel(null, onSelect));
    await screen.findByRole("searchbox");
    fireEvent.click(button("Standard normal variate (SNV)"));
    await screen.findByRole("heading", { level: 2, name: "Standard normal variate (SNV)" });
    fireEvent.click(button("All pages"));
    onSelect.mockClear();
    act(() => {
      button("Back").focus();
    });
    fireEvent.click(button("Back"));
    await waitFor(() => expect(page()).toBe("preprocess.snv"));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("preprocess.snv");
    expect(document.activeElement).toBe(button("Back"));
    fireEvent.click(button("Back"));
    expect(button("Back").disabled).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).not.toBe(button("Back"));
  });
});

describe("family overview pages", () => {
  it("compares the methods and links to their pages", async () => {
    render(panel(null));
    await screen.findByRole("searchbox");
    fireEvent.click(button("Which variable selection?"));
    expect(
      screen.getByRole("heading", { level: 2, name: "Which variable selection?" }),
    ).toBeDefined();
    for (const name of [
      "Variable importance in projection (VIP)",
      "Selectivity ratio",
      "Jackknife selection",
      "Interval PLS (iPLS)",
      "Successive projections algorithm (SPA)",
      "Competitive adaptive reweighted sampling (CARS)",
    ]) {
      expect(button(name)).toBeDefined();
    }
    fireEvent.click(button("Jackknife selection"));
    await screen.findByRole("heading", { level: 2, name: "Jackknife selection" });
    fireEvent.click(button("Back"));
    expect(page()).toBe("overview:variable_selection");
  });
});

describe("animation slot", () => {
  it("mounts a block's animation between the text and the settings", async () => {
    const content: LearnContent = {
      blockId: "test.anim",
      intro: {
        summaryKey: "blocks.preprocess.snv.summary",
        overviewKey: "blocks.preprocess.snv.overview",
        popoverUseKey: "blocks.preprocess.snv.popover_use",
      },
      math: [],
      params: [],
      limits: [],
      refs: [],
      animation: () => Promise.resolve({ default: () => <span>moving</span> }),
    };
    cleanups.push(registerLearnContent("test.anim", () => Promise.resolve({ default: content })));
    render(panel("test.anim"));
    const moving = await screen.findByText("moving");
    expect(moving.closest('[data-learn-slot="animation"][data-motion="explain"]')).not.toBeNull();
  });
});
