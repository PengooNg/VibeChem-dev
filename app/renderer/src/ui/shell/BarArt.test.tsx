// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/BarArt.test.tsx — the decorative beam and prism stay in the menu band.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PrismArt } from "./BarArt";

afterEach(cleanup);

async function prismCss() {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "../../index.css"), "utf8");
  const rule = (selector: string) =>
    new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  return { css, rule };
}

describe("PrismArt", () => {
  it("renders decorative beam, glass and rays without pointer events", () => {
    render(<PrismArt />);
    const art = screen.getByTestId("prism-art");
    expect(art.getAttribute("aria-hidden")).toBe("true");
    expect(art.className).toContain("prism-art");
    expect(art.querySelectorAll(".prism-ray")).toHaveLength(7);
    expect(art.querySelector(".prism-beam")).not.toBeNull();
    expect(art.querySelector(".prism-glass")).not.toBeNull();
  });

  it("keeps the beam and prism in the upper menu-bar band, clear of CPU and RAM", async () => {
    const { css, rule } = await prismCss();
    const art = rule(".prism-art");
    expect(art).toMatch(/--beam-y:\s*16px/);
    expect(art).toMatch(/--prism-x:\s*calc\(100% - 148px\)/);
    expect(art).toMatch(/pointer-events:\s*none/);
    const beam = rule(".prism-beam");
    expect(beam).toMatch(/top:\s*calc\(var\(--beam-y\) - 2px\)/);
    const glass = rule(".prism-glass");
    expect(glass).toMatch(/top:\s*2px/);
    expect(glass).toMatch(/left:\s*calc\(var\(--prism-x\) - 16px\)/);
    expect(glass).toMatch(/width:\s*32px/);
    expect(glass).toMatch(/height:\s*28px/);
    expect(css).toContain(':root:not([data-motion="reduced"]) .prism-ray::before');
  });
});
