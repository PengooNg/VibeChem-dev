// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/SettingsMenu.test.tsx — "All settings" from the small settings panel.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn(() => new Promise<never>(() => undefined)));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

import { SettingsMenu } from "./SettingsMenu";

afterEach(cleanup);

describe("SettingsMenu", () => {
  it("uses a translucent hover on its top-bar trigger", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsMenu />
      </QueryClientProvider>,
    );
    const button = screen.getByRole("button", { name: "Settings" });
    expect(button.classList).toContain("hover:bg-hover");
    expect(button.classList).not.toContain("hover:bg-surface-2");
  });

  it("opens All settings in place of the panel and gives the focus back on Escape", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsMenu />
      </QueryClientProvider>,
    );
    const button = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "All settings…" }));

    expect(screen.queryByRole("group", { name: "Settings" })).toBeNull();
    const dialog = screen.getByRole("dialog", { name: "All settings" });

    fireEvent.keyDown(dialog, { key: "Escape" });
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the name of each quick setting on one line", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsMenu />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("combobox", { name: "CPU cores to use" })).toBeDefined();
    const name = screen.getByText("CPU cores to use");
    expect(name.classList).toContain("whitespace-nowrap");
    expect(name.parentElement?.classList).toContain("grid-cols-[max-content_minmax(0,1fr)]");
  });

  it("grows from its button for the pointer, and is there at once for the keyboard", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsMenu />
      </QueryClientProvider>,
    );
    const button = screen.getByRole("button", { name: "Settings" });
    const panel = () => screen.getByRole("dialog", { name: "Settings" });
    fireEvent.click(button, { detail: 1 });
    expect(panel().classList).toContain("popover-pop");
    expect(panel().hasAttribute("data-instant")).toBe(false);
    fireEvent.click(button, { detail: 1 });
    fireEvent.click(button, { detail: 0 }); // Enter or Space
    expect(panel().hasAttribute("data-instant")).toBe(true);
  });

  it("claims the Escape that closes it, before any other listener of the page", () => {
    const claimed: boolean[] = [];
    const canvas = (event: KeyboardEvent) => claimed.push(event.defaultPrevented);
    window.addEventListener("keydown", canvas); // there first, as the canvas is
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsMenu />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Settings" })).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    window.removeEventListener("keydown", canvas);
    expect(claimed).toEqual([true, false]);
  });
});
