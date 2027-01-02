// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/LearnPanel.test.tsx — unit tests for LearnPanel (§7, §7.1, KaTeX)
// covering all three pilot blocks (SNV, Savitzky-Golay, PLS).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LearnPanel from "./LearnPanel";
import { clearLearnCache } from "./registry";
import { useLearn } from "./state";

const mockRequest = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

function renderPanel(blockId: string | null, onSelectBlock = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LearnPanel blockId={blockId} onSelectBlock={onSelectBlock} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  mockRequest.mockReset();
  clearLearnCache();
  useLearn.getState().reset();
});

const EXPECTED_SECTIONS = [
  "What it does",
  "When to use it",
  "What each setting changes",
  "Watch out",
  "Formula",
  "References",
];

describe("LearnPanel", () => {
  it.each([
    {
      blockId: "preprocess.snv",
      blockClass: "preprocess",
      title: "Standard normal variate (SNV)",
      references: ["barnes1989snv"],
      refPattern: /Barnes, R\. J\., Dhanoa/i,
      minFormulas: 2,
      animated: true,
    },
    {
      blockId: "preprocess.savgol",
      blockClass: "preprocess",
      title: "Savitzky–Golay",
      references: ["savitzky1964", "steinier1972"],
      refPattern: /Savitzky, A\., & Golay/i,
      minFormulas: 1,
      animated: true,
    },
    {
      blockId: "model.pls",
      blockClass: "model",
      title: "Partial least squares (PLS)",
      references: [
        "wold1984collinearity",
        "geladi1986pls",
        "hoskuldsson1988",
        "wold2001pls",
        "mevik2007pls",
        "dejong1993simpls",
        "wold1993vip",
        "pedregosa2011sklearn",
      ],
      refPattern: /de Jong, S\. \(1993\)/i,
      minFormulas: 3,
      animated: true,
    },
  ])(
    "renders the reading order with folded formula and references and no empty slots for $blockId",
    async ({ blockId, blockClass, title, references, refPattern, minFormulas, animated }) => {
      mockRequest.mockImplementation((path: string) => {
        if (path === "/blocks") return Promise.resolve({ blocks: [] });
        if (path === `/blocks/${blockId}`) {
          return Promise.resolve({
            block_id: blockId,
            block_class: blockClass,
            references,
          });
        }
        return Promise.reject(new Error(`unexpected ${path}`));
      });

      renderPanel(blockId);

      await screen.findByRole("heading", { level: 2, name: title });
      const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
      expect(headings).toEqual(EXPECTED_SECTIONS);
      expect(screen.queryByText(/intuition|spectroscopy use/i)).toBeNull();
      // The formula and the references are folded until asked for.
      expect(screen.getByText("Formula").closest("details")?.open).toBe(false);
      expect(screen.getByText("References").closest("details")?.open).toBe(false);

      // KaTeX renders display formulas and symbol definitions asynchronously.
      await waitFor(() => {
        expect(
          document.querySelectorAll('[data-katex-rendered="true"]').length,
        ).toBeGreaterThanOrEqual(minFormulas);
      });

      // A block with an animation shows it; empty slots render no container or placeholder.
      if (animated) {
        await waitFor(() => {
          expect(
            document.querySelector('[data-learn-slot="animation"] [data-motion="explain"]'),
          ).not.toBeNull();
        });
      } else {
        expect(document.querySelector('[data-learn-slot="animation"]')).toBeNull();
        expect(document.querySelector('[data-motion="explain"]')).toBeNull();
      }
      expect(document.querySelector('[data-learn-slot="demo"]')).toBeNull();

      // Real reference from block metadata is displayed.
      expect(screen.getByText(refPattern)).toBeDefined();
    },
  );

  it("shows the index of all pages when no block is selected", async () => {
    mockRequest.mockResolvedValue({ blocks: [] });
    const onSelect = vi.fn();
    renderPanel(null, onSelect);

    expect(await screen.findByRole("searchbox")).toBeDefined();
    expect(screen.getByRole("button", { name: "Savitzky–Golay" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Partial least squares (PLS)" })).toBeDefined();
    const snvButton = screen.getByRole("button", { name: "Standard normal variate (SNV)" });
    fireEvent.click(snvButton);
    expect(onSelect).toHaveBeenCalledWith("preprocess.snv");
  });

  it("shows unavailable state for a block without Learn content", async () => {
    mockRequest.mockResolvedValue({ blocks: [] });
    renderPanel("unknown.block");
    expect(await screen.findByText(/not written yet/i)).toBeDefined();
  });
});
