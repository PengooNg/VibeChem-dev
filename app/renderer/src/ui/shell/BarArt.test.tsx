// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/BarArt.test.tsx — the decorative beam and prism stay in the menu band.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EMPTY, EMPTY_HUD, type HudState, useRun } from "@/state/run";

import { PrismArt } from "./BarArt";

afterEach(() => {
  cleanup();
  useRun.setState(EMPTY);
});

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

  it("is laid out beside the menus, so it lies behind no word and no button", async () => {
    const { css, rule } = await prismCss();
    const art = rule(".prism-art");
    expect(art).toMatch(/position:\s*relative/);
    expect(art).toMatch(/flex:\s*1 1 0/);
    expect(art).toMatch(/overflow:\s*hidden/);
    expect(art).toMatch(/pointer-events:\s*none/);
    // A row too full for the light has none, rather than a piece of a prism.
    expect(css).toMatch(/@container \(width < 200px\) \{\s*\.prism-art > \* \{\s*display: none/);
    expect(css).toContain(':root:not([data-motion="reduced"]) .prism-ray::before');
  });

  it("plays once and rests in the full rainbow, so an idle window draws nothing", async () => {
    const { css } = await prismCss();
    const animation = /animation: (prism-ray [^;]+);/.exec(css)?.[1];
    expect(animation).toMatch(/ 1 both$/);
    expect(animation).not.toContain("infinite");
    expect(css).toMatch(
      /@keyframes prism-ray \{[^@]*to \{\s*transform: translateX\(0\);\s*\}\s*\}/,
    );
  });

  it("plays again when a run is done, and not when one starts, fails or is stopped", () => {
    render(<PrismArt />);
    const ray = () => screen.getByTestId("prism-art").querySelector(".prism-ray");
    const go = (kind: HudState["kind"]) => {
      act(() => {
        useRun.setState({ hud: { ...EMPTY_HUD, kind } });
      });
    };
    const first = ray();
    for (const kind of ["running", "error", "running", "idle", "done", "running"] as const) {
      go(kind);
      expect(ray(), kind).toBe(first);
    }
    go("done");
    expect(ray()).not.toBe(first);
    expect(screen.getByTestId("prism-art").querySelectorAll(".prism-ray")).toHaveLength(7);
  });

  it("keeps the whole fan of colours inside the 32 px menu row", async () => {
    const { rule } = await prismCss();
    const length = Number(/width:\s*(\d+)px/.exec(rule(".prism-ray"))?.[1]);
    render(<PrismArt />);
    const angles = [
      ...screen.getByTestId("prism-art").querySelectorAll<HTMLElement>(".prism-ray"),
    ].map((ray) => Math.abs(Number.parseFloat(ray.style.rotate)));
    expect(length).toBeGreaterThan(0);
    expect(length * Math.sin((Math.max(...angles) * Math.PI) / 180)).toBeLessThan(16);
  });
});
