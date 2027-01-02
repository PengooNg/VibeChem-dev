// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/tokens.test.ts — Day & Night blocks in tokens.css declare identical token
// names and meet WCAG AA contrast requirements (including solid category banners and warning text).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { PALE } from "@/canvas/cardLook";
import { BLOCK_CLASSES } from "@/canvas/glyphs/glyphs";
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

/** `color` drawn with `opacity` on `ground`, as the browser mixes them (sRGB). */
function over(color: string, ground: string, opacity: number): string {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  const mixed = [1, 3, 5].map((at) =>
    Math.round(channel(color, at) * opacity + channel(ground, at) * (1 - opacity))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${mixed.join("")}`;
}

/** WCAG contrast ratio between two colours (1–21). */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 1) + 0.05) / ((lo ?? 0) + 0.05);
}

describe("theme tokens", () => {
  const day = names('[data-theme="daylight"]');

  it.each(THEMES.filter((t) => t !== "daylight"))(
    "%s defines the exact same token names as daylight",
    (theme) => {
      expect(names(`[data-theme="${theme}"]`)).toEqual(day);
    },
  );

  it("removes legacy golden-hour and campfire blocks and any .dark alias", () => {
    expect(css).not.toMatch(/golden-hour/);
    expect(css).not.toMatch(/campfire/);
    expect(css).not.toMatch(/\.dark\b/);
  });

  it("declares core surfaces, Transformative Teal accent, titlebar, and a glyph and a banner colour per class", () => {
    for (const name of [
      "--chrome-bg",
      "--bg",
      "--surface",
      "--surface-2",
      "--stripe",
      "--hover",
      "--selected",
      "--border",
      "--chrome-divider",
      "--canvas-dot",
      "--import-action",
      "--import-action-fg",
      "--run-badge",
      "--node-border",
      "--node-border-done",
      "--node-border-selected",
      "--state-ring",
      "--text",
      "--text-muted",
      "--primary",
      "--primary-fg",
      "--focus",
      "--titlebar",
      "--titlebar-fg",
      "--state-error",
      "--state-warning",
      "--shadow-control",
      "--shadow-solid",
      "--shadow-card",
      "--shadow-float",
      "--thumb-shadow",
      "--block-data",
      "--block-deploy",
      "--banner-data",
      "--banner-validation",
      "--banner-groups",
      "--banner-plot",
    ]) {
      expect(day).toContain(name);
    }
    // The favourites are a section of the block menu too, with no glyphs of their own.
    for (const [kind, classes] of [
      ["--block-", BLOCK_CLASSES],
      ["--banner-", [...BLOCK_CLASSES, "favorites"]],
    ] as const)
      expect(day.filter((n) => n.startsWith(kind))).toEqual(
        classes.map((cls) => `${kind}${cls}`).sort(),
      );
  });

  it("defines unthemed tokens once in :root including Phase 7 motion curves", () => {
    const root = names(":root {");
    for (const name of [
      "--radius-inner",
      "--dur-1",
      "--dur-3",
      "--ease-out",
      "--ease-in-out",
      "--ease-drawer",
      "--z-modal",
      "--font-display",
      "--font-read",
    ]) {
      expect(root).toContain(name);
    }
    expect(root.filter((n) => day.includes(n))).toEqual([]);
  });

  it.each(THEMES)(
    "%s keeps --state-warning, --primary-fg, --titlebar-fg, and all --banner-* at >= 4.5:1",
    (theme) => {
      const selector = `[data-theme="${theme}"]`;
      const warning = token(selector, "--state-warning");
      for (const background of ["--surface", "--bg"]) {
        expect(
          contrast(warning, token(selector, background)),
          `${theme}: ${warning} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(token(selector, "--primary-fg"), token(selector, "--primary")),
        `${theme}: --primary-fg on --primary`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(token(selector, "--titlebar-fg"), token(selector, "--titlebar")),
        `${theme}: --titlebar-fg on --titlebar`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const banner of day.filter((n) => n.startsWith("--banner-"))) {
        const bg = token(selector, banner);
        expect(
          contrast("#ffffff", bg),
          `${theme}: white on ${banner} (${bg})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(THEMES)(
    "%s keeps UI states and focus rings at >= 3:1, and white banners at >= 3:1",
    (theme) => {
      const selector = `[data-theme="${theme}"]`;
      // Day's surfaces are white; Night's are charcoal, so UI states must stand out from both.
      for (const state of [
        "--focus",
        "--primary",
        "--node-border-selected",
        "--state-error",
        "--state-warning",
        "--state-done",
      ]) {
        for (const background of ["--chrome-bg", "--surface", "--surface-2", "--bg"]) {
          expect(
            contrast(token(selector, state), token(selector, background)),
            `${theme}: ${state} on ${background}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      for (const banner of day.filter((n) => n.startsWith("--banner-"))) {
        expect(
          contrast("#ffffff", token(selector, banner)),
          `${theme}: white on ${banner}`,
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it.each(THEMES)(
    "%s keeps the marks of the role chips and the text on the L-frame readable",
    (theme) => {
      const selector = `[data-theme="${theme}"]`;
      const of = (name: string) => token(selector, name);
      const marks = day.filter((n) => n.startsWith("--role-") && !n.endsWith("-fg"));
      expect(marks).toHaveLength(7);
      const pairs = [
        ...marks.map((n) => [n === "--role-skip" ? "--role-skip-fg" : "--role-fg", n] as const),
        ...["--chrome-bg", "--surface", "--surface-2", "--bg"].flatMap((background) =>
          ["--text", "--text-muted", "--primary", "--state-error", "--state-warning"].map(
            (text) => [text, background] as const,
          ),
        ),
      ];
      for (const [text, background] of pairs) {
        expect(
          contrast(of(text), of(background)),
          `${theme}: ${text} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(THEMES)("%s parts the L-frame from the canvas and the tabs", (theme) => {
    const of = (name: string) => token(`[data-theme="${theme}"]`, name);
    expect(new Set(["--bg", "--surface", "--surface-2"].map(of)).size).toBe(3);
    for (const ground of ["--chrome-bg", "--bg", "--surface", "--surface-2"]) {
      const line = contrast(of("--chrome-divider"), of(ground));
      expect(line, `${theme}: divider on ${ground}`).toBeGreaterThanOrEqual(1.25);
      expect(line).toBeGreaterThan(contrast(of("--border"), of(ground)));
    }
  });

  it.each(THEMES)("%s keeps the glyphs clear on a card, also those that never ran", (theme) => {
    const of = (name: string) => token(`[data-theme="${theme}"]`, name);
    const surface = of("--surface");
    for (const cls of BLOCK_CLASSES) {
      const glyph = of(`--block-${cls}`);
      expect(contrast(glyph, surface), `${theme}: ${cls}`).toBeGreaterThanOrEqual(5);
      const pale = contrast(over(glyph, surface, PALE), surface);
      expect(pale, `${theme}: pale ${cls}`).toBeGreaterThanOrEqual(3);
      // By day a section header and its glyphs are one colour.
      if (theme === "daylight") expect(of(`--banner-${cls}`), cls).toBe(glyph);
    }
  });

  it.each(THEMES)("%s draws the seams of the frame at >= 3:1", (theme) => {
    const of = (name: string) => token(`[data-theme="${theme}"]`, name);
    for (const ground of ["--chrome-bg", "--bg", "--surface", "--surface-2"]) {
      const line = contrast(of("--chrome-divider"), of(ground));
      expect(line, `${theme}: divider on ${ground}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(of("--primary-fg"), of("--primary"))).toBeGreaterThanOrEqual(5);
  });

  it.each(THEMES)("%s keeps Import data and the Auto | Run control at >= 4.5:1", (theme) => {
    const of = (name: string) => token(`[data-theme="${theme}"]`, name);
    expect(contrast(of("--import-action-fg"), of("--import-action"))).toBeGreaterThanOrEqual(4.5);
    // Stop is the ink of the text, with the surface as its letters.
    expect(contrast(of("--surface"), of("--text")), theme).toBeGreaterThanOrEqual(4.5);
    // The number of waiting nodes, on its translucent badge over the solid Run.
    const badge = /^rgb\(0 0 0 \/ (0\.\d+)\)$/.exec(of("--run-badge"))?.[1];
    const ground = over("#000000", of("--primary"), Number(badge));
    expect(contrast(of("--primary-fg"), ground), theme).toBeGreaterThanOrEqual(4.5);
  });

  it.each(THEMES)("%s draws the dots of the canvas crisp but quiet", (theme) => {
    const of = (name: string) => token(`[data-theme="${theme}"]`, name);
    const dots = contrast(of("--canvas-dot"), of("--bg"));
    expect(dots).toBeGreaterThanOrEqual(1.6);
    expect(dots).toBeLessThan(3);
  });

  it("sets headings a little tighter, never by more than 0.015 em", () => {
    const index = readFileSync(resolve(import.meta.dirname, "../index.css"), "utf8");
    const spacings = [...index.matchAll(/letter-spacing:\s*([^;]+);/g)].map((m) => m[1]);
    expect(spacings).toEqual(["-0.015em", "-0.015em"]);
  });

  it("gives the favorites a gold header of their own (B3)", () => {
    for (const theme of THEMES) {
      const of = (name: string) => token(`[data-theme="${theme}"]`, name);
      const others = BLOCK_CLASSES.map((cls) => of(`--banner-${cls}`));
      expect(others).not.toContain(of("--banner-favorites"));
    }
    expect(token('[data-theme="daylight"]', "--banner-favorites")).toBe("#a16207");
    expect(token('[data-theme="moonlight"]', "--banner-favorites")).toBe("#854d0e");
  });

  it.each(THEMES)("%s keeps text readable on --hover and --selected", (theme) => {
    const selector = `[data-theme="${theme}"]`;
    for (const background of ["--hover", "--selected"]) {
      for (const text of ["--text", "--text-muted", "--primary", "--state-error"]) {
        expect(
          contrast(token(selector, text), token(selector, background)),
          `${theme}: ${text} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("has a display face with a face behind it for Japanese and Chinese", () => {
    const list = (selector: string) => token(selector, "--font-display").replace(/\s+/g, " ");
    expect(list(":root {")).toMatch(/^"Inter Variable", .*"IBM Plex Sans JP"/);
    expect(list(":root:lang(zh)")).toMatch(/^"Inter Variable", .*"Microsoft YaHei"/);
    expect(list(":root:lang(zh)")).not.toContain("Plex Sans JP");
  });

  it("reads Learn and Docs in the UI face, and keeps the serif for figures", () => {
    const index = readFileSync(resolve(import.meta.dirname, "../index.css"), "utf8");
    expect(index).toMatch(/--font-read: var\(--font-ui\);/);
    expect(token(":root {", "--font-read")).toMatch(/^"Source Serif 4 Variable"/);
    // At the start only the faces that every window uses (Japanese and the serif come when needed).
    const fonts = [...index.matchAll(/^@import "(@fontsource[^"]+)";/gm)].map((m) => m[1]);
    expect(fonts).toEqual([
      "@fontsource-variable/inter",
      "@fontsource/ibm-plex-mono/400.css",
      "@fontsource/ibm-plex-mono/500.css",
    ]);
  });

  it("moonlight sets color-scheme: dark", () => {
    expect(block('[data-theme="moonlight"]')).toMatch(/^\s*color-scheme:\s*dark;/m);
  });
});
