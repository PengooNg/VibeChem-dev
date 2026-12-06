// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/tokens.test.ts — every theme block of tokens.css defines the same colour token names (UI_GUIDE §1.2).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { THEMES } from "@/settings/theme";

const css = readFileSync(resolve(import.meta.dirname, "tokens.css"), "utf8");

/** Token names declared by the block whose selector starts with `selector`. */
function names(selector: string): string[] {
  const start = css.indexOf(selector);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  return [...body.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1] ?? "").sort();
}

describe("theme tokens", () => {
  const golden = names('[data-theme="golden-hour"]');
  it.each(THEMES.filter((t) => t !== "golden-hour"))(
    "%s defines the same names as golden hour",
    (theme) => {
      expect(names(`[data-theme="${theme}"]`)).toEqual(golden);
    },
  );
  it("has no `.dark` alias left", () => {
    expect(css).not.toMatch(/\.dark\b/);
  });
  it("has the A+B colour list", () => {
    for (const name of [
      "--bg",
      "--surface",
      "--surface-2",
      "--border",
      "--node-border",
      "--node-border-done",
      "--node-border-selected",
      "--state-ring",
      "--text",
      "--text-muted",
      "--primary",
      "--focus",
      "--state-error",
      "--state-warning",
      "--shadow-float",
      "--block-data",
      "--block-deploy",
    ])
      expect(golden).toContain(name);
    expect(golden.filter((n) => n.startsWith("--block-"))).toHaveLength(10);
  });
  it("defines the unthemed tokens once, in :root", () => {
    const root = names(":root {");
    for (const name of [
      "--radius-inner",
      "--dur-1",
      "--dur-3",
      "--ease-out",
      "--z-modal",
      "--font-read",
    ])
      expect(root).toContain(name);
    expect(root.filter((n) => golden.includes(n))).toEqual([]);
  });
});
