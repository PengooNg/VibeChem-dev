// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/SplitButton.test.tsx — the top bar's look of the split button, and the motion of
// its menu. What the button does is tested in uiPrimitives.test.tsx.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SplitButton } from "./SplitButton";

afterEach(cleanup);

const button = (brutal: boolean) =>
  render(
    <SplitButton brutal={brutal} variant="data" menuLabel="More" items={[]} onClick={vi.fn()}>
      Import data
    </SplitButton>,
  );

async function indexCss() {
  const fs = await import("node:fs");
  const path = await import("node:path");
  return fs.readFileSync(path.resolve(import.meta.dirname, "../index.css"), "utf8");
}

describe("SplitButton", () => {
  it("presses as one piece onto one hard shadow in the top bar, and stays plain elsewhere", () => {
    button(true);
    const main = screen.getByRole("button", { name: "Import data" });
    expect(main.classList).toContain("brutal-btn");
    expect(main.classList).toContain("bg-(--block-data)");
    expect(main.classList).not.toContain("active:scale-[0.97]");
    expect(main.parentElement?.classList).toContain("brutal-split");
    cleanup();
    button(false);
    const plain = screen.getByRole("button", { name: "Import data" });
    expect(plain.classList).not.toContain("brutal-btn");
    expect(plain.parentElement?.classList).not.toContain("brutal-split");
  });

  it("opens its menu at once for the keyboard, and lets it grow for the pointer", async () => {
    button(true);
    const more = screen.getByRole("button", { name: "More" });
    fireEvent.keyDown(more, { key: "Enter" });
    expect((await screen.findByRole("menu")).hasAttribute("data-instant")).toBe(true);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    expect((await screen.findByRole("menu")).hasAttribute("data-instant")).toBe(false);
  });

  it("moves nothing under either switch for reduced motion", async () => {
    const css = await indexCss();
    const moving = css
      .split("@media (prefers-reduced-motion: no-preference) {")
      .filter((_, i) => i > 0)
      .join("");
    for (const rule of [
      ':root:not([data-motion="reduced"]) .brutal-btn:enabled:active',
      ':is(.menu-pop, .popover-pop)[data-state="open"]:not([data-instant])',
      ':is(.menu-pop, .popover-pop)[data-state="closed"]:not([data-instant])',
    ])
      expect(moving).toContain(rule);
    // Out in 0.7 of the time in (C7): 126 of 180 ms.
    expect(css).toContain("menu-pop-out calc(var(--dur-2) * 0.7) var(--ease-out)");
  });
});
