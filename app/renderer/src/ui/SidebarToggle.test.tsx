// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/SidebarToggle.test.tsx — unit tests for the Gemini-style sidebar toggle.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SidebarToggle } from "./SidebarToggle";

afterEach(cleanup);

describe("SidebarToggle", () => {
  it("uses crisp default labels, size-8 button, and crossfades resting and directional icons", () => {
    const onClick = vi.fn();
    const { rerender } = render(<SidebarToggle open onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Close sidebar" });
    expect(button.title).toBe("Close sidebar");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.classList).toContain("size-8");
    expect(button.classList).toContain("rounded-md");

    const rest = button.querySelector('[data-icon="rest"]');
    const hover = button.querySelector('[data-icon="hover"]');
    expect(rest?.classList).toContain("opacity-100");
    expect(rest?.classList).toContain("group-hover:opacity-0");
    expect(rest?.classList).toContain("group-focus-visible:opacity-0");
    expect(hover?.classList).toContain("opacity-0");
    expect(hover?.classList).toContain("group-hover:opacity-100");
    expect(hover?.classList).toContain("group-focus-visible:opacity-100");
    const closeHoverMarkup = hover?.innerHTML;

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();

    rerender(<SidebarToggle open={false} onClick={onClick} />);
    expect(button.getAttribute("aria-label")).toBe("Open sidebar");
    expect(button.title).toBe("Open sidebar");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.querySelector('[data-icon="hover"]')?.innerHTML).not.toBe(closeHoverMarkup);
  });

  it("supports left-side icons and custom label overrides", () => {
    const { rerender } = render(<SidebarToggle open side="right" />);
    const rightRest = screen.getByRole("button").querySelector('[data-icon="rest"]')?.innerHTML;

    rerender(<SidebarToggle open side="left" label="Hide node library" />);
    const button = screen.getByRole("button", { name: "Hide node library" });
    expect(button.title).toBe("Hide node library");
    expect(button.querySelector('[data-icon="rest"]')?.innerHTML).not.toBe(rightRest);
  });
});
