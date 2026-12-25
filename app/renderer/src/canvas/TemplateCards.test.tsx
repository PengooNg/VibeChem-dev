// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateCards.test.tsx — the empty-canvas template cards (TASK.md T6.15).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";

import { EngineRequestError } from "@/api/client";

import { TemplateCards } from "./TemplateCards";

const mockRequest = vi.fn();
const openTemplate = vi.fn();

vi.mock("@/api/client", async (actual) => {
  const real = await actual<typeof import("@/api/client")>();
  return {
    ...real,
    getEngineConnection: vi.fn().mockResolvedValue({ port: 9999, token: "tok" }),
    request: (...args: unknown[]) => mockRequest(...args) as Promise<unknown>,
  };
});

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
    description_key: "templates.nir_pls.description",
    task: "regression",
    n_nodes: 6,
  },
  {
    template_id: "tpl_01JD",
    kind: "user",
    title_key: null,
    name: "My PLS",
    description_key: null,
    task: null,
    n_nodes: 5,
  },
];

beforeEach(() => {
  mockRequest.mockReset();
  openTemplate.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("TemplateCards", () => {
  it("renders built-in and user templates and opens one on click", async () => {
    mockRequest.mockResolvedValue({ templates: ENTRIES });
    render(<TemplateCards />);

    expect(screen.getByRole("heading", { name: "Start from a template" })).toBeTruthy();
    const builtin = await screen.findByRole("button", {
      name: /^NIR calibration: PLS with nested CV/,
    });
    expect(builtin.textContent).toContain("nested cross-validation estimates the error");
    expect(screen.getByRole("button", { name: /^My PLS/ }).textContent).toBe("My PLS");

    fireEvent.click(builtin);
    await waitFor(() => {
      expect(openTemplate).toHaveBeenCalledWith(
        "tpl_nir_pls",
        "NIR calibration: PLS with nested CV",
      );
    });
  });

  it("names each card by all its visible text (axe label-content-name-mismatch)", async () => {
    mockRequest.mockResolvedValue({ templates: ENTRIES, warnings: [] });
    render(<TemplateCards />);
    const card = await screen.findByRole("button", {
      name: /NIR calibration: PLS with nested CV.*SNV, first-derivative/,
    });
    expect(card.hasAttribute("aria-label")).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("names every damaged template file and why it was skipped (U07, R144)", async () => {
    mockRequest.mockResolvedValue({
      templates: ENTRIES,
      warnings: [
        { file: "tpl_bad.vct.json", reason: "json" },
        { file: "tpl_new.vct.json", reason: "version" },
        { file: "tpl_odd.vct.json", reason: "something_new" },
      ],
    });
    render(<TemplateCards />);
    const warning = await screen.findByRole("status");
    expect(warning.textContent).toContain("3 templates could not be loaded");
    expect(
      within(warning)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "tpl_bad.vct.json: The file is damaged. Delete it, or save the template again.",
      "tpl_new.vct.json: It was made with another version of VibeChem. Save it again with this one.",
      "tpl_odd.vct.json: The file is damaged. Delete it, or save the template again.",
    ]);
    expect(screen.getByRole("button", { name: /^My PLS/ })).toBeTruthy();
  });

  it("shows a failed fetch as an alert", async () => {
    mockRequest.mockRejectedValue(new EngineRequestError(500));
    render(<TemplateCards />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "VibeChem could not do this. Try again; if it fails again, restart VibeChem.",
    );
  });
});
