// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/LearnPanel.test.tsx — unit tests for LearnPanel (§7, §7.1, KaTeX).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LearnPanel from "./LearnPanel";
import { clearLearnCache } from "./registry";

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
});

describe("LearnPanel", () => {
  it("renders all unnumbered sections in §7 order with KaTeX math and hides empty slots", async () => {
    mockRequest.mockImplementation((path: string) => {
      if (path === "/blocks") return Promise.resolve({ blocks: [] });
      if (path === "/blocks/preprocess.snv") {
        return Promise.resolve({
          block_id: "preprocess.snv",
          block_class: "preprocess",
          references: ["barnes1989snv"],
        });
      }
      return Promise.reject(new Error(`unexpected ${path}`));
    });

    renderPanel("preprocess.snv");

    await screen.findByRole("heading", { level: 2, name: "SNV" });
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual([
      "Overview",
      "Intuition",
      "Mathematics",
      "Spectroscopy use",
      "Parameters",
      "Limitations and pitfalls",
      "References",
    ]);

    // KaTeX renders the formula asynchronously.
    await waitFor(() => {
      expect(document.querySelector('[data-katex-rendered="true"]')).not.toBeNull();
    });

    // Empty animation and demo slots must not render any container or placeholder.
    expect(document.querySelector('[data-learn-slot="animation"]')).toBeNull();
    expect(document.querySelector('[data-learn-slot="demo"]')).toBeNull();
    expect(document.querySelector('[data-motion="explain"]')).toBeNull();

    // Real reference from block metadata is displayed.
    expect(screen.getByText(/Barnes, R\. J\., Dhanoa/i)).toBeDefined();
  });

  it("shows empty state with available guides when no block is selected", async () => {
    mockRequest.mockResolvedValue({ blocks: [] });
    const onSelect = vi.fn();
    renderPanel(null, onSelect);

    expect(await screen.findByText(/Select a block/i)).toBeDefined();
    const snvButton = screen.getByRole("button", { name: "SNV" });
    fireEvent.click(snvButton);
    expect(onSelect).toHaveBeenCalledWith("preprocess.snv");
  });

  it("shows unavailable state for a block without Learn content", async () => {
    mockRequest.mockResolvedValue({ blocks: [] });
    renderPanel("preprocess.detrend");
    expect(await screen.findByText(/not written yet/i)).toBeDefined();
  });
});
