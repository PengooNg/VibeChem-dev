// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/learn.spec.ts — Learn popover and panel framework (TASKS.md T4.10b):
// bundle split check (Learn & KaTeX chunks not in start chunk), fast-sweep suppression,
// 450 ms hover intent, "Learn more" opens the Docs tab with KaTeX rendered and viewport unchanged.
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { rightDrawer } from "./qa";

const APP_DIR = resolve(import.meta.dirname, "..");

test("Learn chunks and KaTeX stay out of the renderer start chunk", async () => {
  const outRenderer = resolve(APP_DIR, "out/renderer");
  const indexHtml = await readFile(resolve(outRenderer, "index.html"), "utf8");
  const match = /src="\.\/assets\/(index-[^"]+\.js)"/.exec(indexHtml);
  expect(match).not.toBeNull();
  const entryName = match?.[1] ?? "";
  const entryJs = await readFile(resolve(outRenderer, "assets", entryName), "utf8");

  // Neither KaTeX nor per-block Learn content nor the Learn panel may be inlined in the start chunk.
  expect(entryJs).not.toContain("barnes1989snv");
  expect(entryJs).not.toContain("savitzky1964");
  expect(entryJs).not.toContain("dejong1993simpls");
  expect(entryJs).not.toContain("data-katex-rendered");
  expect(entryJs).not.toContain("katex-html");

  const assets = await readdir(resolve(outRenderer, "assets"));
  expect(assets.some((f) => /^LearnPanel-.*\.js$/.test(f))).toBe(true);
  expect(assets.some((f) => /^preprocess\.snv-.*\.js$/.test(f))).toBe(true);
  expect(assets.some((f) => /^preprocess\.savgol-.*\.js$/.test(f))).toBe(true);
  expect(assets.some((f) => /^model\.pls-.*\.js$/.test(f))).toBe(true);
  expect(assets.some((f) => /^katex-.*\.js$/.test(f))).toBe(true);
});

test("hover 450 ms opens Learn popover, fast sweep does not, Learn more keeps canvas viewport unchanged", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Nodes" });
    const snvButton = library
      .getByRole("button", { name: "Standard normal variate (SNV)", exact: true })
      .first();
    await expect(snvButton).toBeVisible({ timeout: 90_000 });

    const viewport = window.locator(".react-flow__viewport");
    await expect(viewport).toBeVisible();
    const initialTransform = await viewport.getAttribute("style");

    await snvButton.scrollIntoViewIfNeeded();
    const snvBox = await snvButton.boundingBox();
    expect(snvBox).not.toBeNull();
    const cx = (snvBox?.x ?? 0) + (snvBox?.width ?? 0) / 2;
    const cy = (snvBox?.y ?? 0) + (snvBox?.height ?? 0) / 2;

    // Fast sweep across SNV (< 400 ms) must not open the Learn popover (UI_GUIDE §0 C8).
    await window.mouse.move(cx, cy);
    await window.waitForTimeout(120);
    await window.mouse.move(cx + 320, cy);
    await window.waitForTimeout(450);
    await expect(window.locator('[data-learn-popover="preprocess.snv"]')).toHaveCount(0);

    // Resting for 450 ms opens the Learn popover.
    await window.mouse.move(cx, cy);
    await window.waitForTimeout(450);
    const popover = window.locator('[data-learn-popover="preprocess.snv"]');
    await expect(popover).toBeVisible();
    // SNV has an animation (UI_GUIDE §7.1).
    await expect(popover.locator('[data-learn-slot="animation"]')).toHaveCount(1);

    // Clicking "Learn more" opens the Docs tab with KaTeX rendered and leaves the canvas viewport unchanged (C11).
    await popover.getByRole("button", { name: "Learn more" }).click();
    const dock = rightDrawer(window);
    await expect(dock.getByRole("tab", { name: "Docs" })).toHaveAttribute("aria-selected", "true");
    const panel = dock.locator('[data-learn-panel="preprocess.snv"]');
    await expect(panel).toBeVisible();
    await panel.locator("summary").first().click(); // the formula is folded away (UI_GUIDE §7)
    await expect(panel.locator('[data-katex-rendered="true"]').first()).toBeVisible();
    await expect(panel.locator('[data-learn-slot="animation"]')).toHaveCount(1);
    await expect(panel.locator('[data-learn-slot="demo"]')).toHaveCount(0);

    const afterTransform = await viewport.getAttribute("style");
    expect(afterTransform).toBe(initialTransform);

    // The other two pilot blocks (Savitzky-Golay and PLS) also open popover + panel with dedicated animations.
    for (const pilot of [
      { blockId: "preprocess.savgol", name: "Savitzky–Golay", animations: 1 },
      { blockId: "model.pls", name: "Partial least squares (PLS)", animations: 1 },
    ]) {
      const btn = library.getByRole("button", { name: pilot.name, exact: true }).first();
      await btn.scrollIntoViewIfNeeded();
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      await window.mouse.move(
        (box?.x ?? 0) + (box?.width ?? 0) / 2,
        (box?.y ?? 0) + (box?.height ?? 0) / 2,
      );
      await window.waitForTimeout(450);
      const pop = window.locator(`[data-learn-popover="${pilot.blockId}"]`);
      await expect(pop).toBeVisible();
      await expect(pop.locator('[data-learn-slot="animation"]')).toHaveCount(pilot.animations);
      await pop.getByRole("button", { name: "Learn more" }).click();
      const pilotPanel = dock.locator(`[data-learn-panel="${pilot.blockId}"]`);
      await expect(pilotPanel).toBeVisible();
      await pilotPanel.locator("summary").first().click();
      await expect(pilotPanel.locator('[data-katex-rendered="true"]').first()).toBeVisible();
      await expect(pilotPanel.locator('[data-learn-slot="animation"]')).toHaveCount(
        pilot.animations,
      );
      await expect(pilotPanel.locator('[data-learn-slot="demo"]')).toHaveCount(0);
    }
  } finally {
    await app.close();
  }
});
