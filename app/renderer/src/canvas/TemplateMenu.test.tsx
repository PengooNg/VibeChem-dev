// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateMenu.test.tsx — the "New from template" menu attached to the
// tab bar's + (T6.15, plan_phase7.md §2.3).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";

import { TemplateMenu } from "./TemplateMenu";

const mockRequest = vi.fn();
const openTemplate = vi.fn();

vi.mock("@/api/client", async (actual) => ({
  ...(await actual<typeof import("@/api/client")>()),
  getEngineConnection: vi.fn().mockResolvedValue({ port: 9999, token: "tok" }),
  request: (...args: unknown[]) => mockRequest(...args) as Promise<unknown>,
}));

vi.mock("@/state/tabs", async (actual) => ({
  ...(await actual<typeof import("@/state/tabs")>()),
  newFromTemplate: (...args: unknown[]) => openTemplate(...args) as Promise<void>,
}));

const ENTRIES = [
  {
    template_id: "tpl_nir_pls",
    kind: "builtin",
    title_key: "templates.nir_pls.title",
    name: null,
    description_key: null,
    task: "regression",
    n_nodes: 6,
  },
  {
    template_id: "tpl_explore_pca",
    kind: "builtin",
    title_key: "templates.explore_pca.title",
    name: null,
    description_key: null,
    task: "exploration",
    n_nodes: 3,
  },
  {
    template_id: "tpl_01JD",
    kind: "user",
    title_key: null,
    name: "<b>My PLS</b>",
    description_key: null,
    task: null,
    n_nodes: 5,
  },
];

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  mockRequest.mockReset();
  openTemplate.mockReset();
  mockRequest.mockResolvedValue({ templates: ENTRIES });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const trigger = () => screen.getByRole("button", { name: "New from template" });

describe("TemplateMenu", () => {
  it("lists templates when opened and starts the picked one", async () => {
    render(<TemplateMenu />);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
    fireEvent.pointerDown(trigger(), { button: 0 });
    // A user's name is shown as text, never as markup.
    expect(await screen.findByText("<b>My PLS</b>")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: /Find groups and outliers \(PCA\)/ }));
    expect(openTemplate).toHaveBeenCalledWith("tpl_explore_pca", "Find groups and outliers (PCA)");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("draws each template's flow and says what it answers", async () => {
    render(<TemplateMenu />);
    fireEvent.pointerDown(trigger(), { button: 0 });
    const pls = await screen.findByRole("menuitem", {
      name: /Predict a value \(PLS\)/,
    });
    const pca = screen.getByRole("menuitem", { name: /Find groups and outliers \(PCA\)/ });
    const own = screen.getByRole("menuitem", { name: /<b>My PLS<\/b>/ });
    // Data → preprocess → model → validate; exploring ends at the third step.
    expect(pls.querySelectorAll("svg rect")).toHaveLength(4);
    expect(pca.querySelectorAll("svg rect")).toHaveLength(3);
    expect(own.querySelectorAll("svg rect")).toHaveLength(4);
    expect(pls.textContent).toContain("Needs spectra and a reference value");
    expect(pca.textContent).toContain("Needs only spectra");
    expect(own.textContent).toBe("<b>My PLS</b>");
  });

  it("closes on Esc and gives the focus back to its button", async () => {
    render(<TemplateMenu />);
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(trigger());
    });
  });

  it("says why the templates could not be read", async () => {
    mockRequest.mockRejectedValue(new Error("boom"));
    render(<TemplateMenu />);
    fireEvent.pointerDown(trigger(), { button: 0 });
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
