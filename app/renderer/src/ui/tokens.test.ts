// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/tokens.test.ts — every theme block of tokens.css defines the same colour token names (UI_GUIDE §1.2).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { THEMES } from "@/settings/theme";

const css = readFileSync(resolve(import.meta.dirname, "tokens.css"), "utf8");

/** The declarations of the block whose selector starts with `selector`. */
function block(selector: string): string {
  const start = css.indexOf(selector);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
}

/** Token names declared by the block whose selector starts with `selector`. */
function names(selector: string): string[] {
  return [...block(selector).matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1] ?? "").sort();
}

/** The declared value of one token in a theme block. */
function token(selector: string, name: string): string {
  const match = new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m").exec(block(selector));
  expect(match, `${selector} ${name}`).not.toBeNull();
  return (match?.[1] ?? "").trim();
}

/** WCAG relative luminance of a #rrggbb colour (independent sRGB formula, WCAG 2.x). */
function luminance(hex: string): number {
  const parsed = /^#([0-9a-f]{6})$/i.exec(hex);
  if (parsed === null) throw new Error(`not a #rrggbb colour: ${hex}`);
  const digits = parsed[1] ?? "";
  const linear = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(digits.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

/** WCAG contrast ratio between two colours (1–21). */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 1) + 0.05) / ((lo ?? 0) + 0.05);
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
  it.each(THEMES)(
    "%s keeps --state-warning text at 4.5:1 or more on --surface and --bg (R127 (d))",
    (theme) => {
      const selector = `[data-theme="${theme}"]`;
      const warning = token(selector, "--state-warning");
      for (const background of ["--surface", "--bg"]) {
        const ratio = contrast(warning, token(selector, background));
        expect(ratio, `${theme}: ${warning} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
  it.each(["moonlight", "campfire"] as const)("%s sets color-scheme: dark (R88 (f))", (theme) => {
    expect(block(`[data-theme="${theme}"]`)).toMatch(/^\s*color-scheme:\s*dark;/m);
  });
});
