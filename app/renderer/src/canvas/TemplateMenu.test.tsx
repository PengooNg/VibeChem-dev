// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateMenu.test.tsx — the tab-bar "New from template" list (T6.15).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

beforeEach(() => {
  mockRequest.mockReset();
  openTemplate.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("TemplateMenu", () => {
  it("lists templates when opened and starts the picked one", async () => {
    mockRequest.mockResolvedValue({
      templates: [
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
      ],
    });
    render(<TemplateMenu />);
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New from template" }));
    // A user's name is shown as text, never as markup.
    expect(await screen.findByText("<b>My PLS</b>")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Explore: PCA" }));
    expect(openTemplate).toHaveBeenCalledWith("tpl_explore_pca", "Explore: PCA");
    expect(screen.queryByRole("list")).toBeNull();
  });
});
