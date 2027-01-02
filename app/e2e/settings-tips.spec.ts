// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/settings-tips.spec.ts — T6.17b: the theme choice survives a restart and reaches the engine,
// the removed tooltip/motion switches stay absent, hover-rest tooltips and the Learn card stay on,
// and at 640×400 CSS px (200 % zoom of 1280×800) Settings and Run stay inside the viewport without
// overlap.
import { expect, type Page, test } from "@playwright/test";

import { box } from "./pointer";
import { withApp } from "./qa";
import { engineApi } from "./seed";

interface Settings {
  theme: string;
  show_student_tips: boolean;
}

const settingsButton = (window: Page) =>
  window.getByRole("button", { name: "Settings", exact: true });
const nightSwitch = (window: Page) => window.getByRole("switch", { name: "Night theme" });
const SNV = "Standard normal variate (SNV)";

test("theme survives a restart, tooltips have no switch and fit 640×400", async () => {
  await withApp(async (_folder, launch) => {
    const first = await launch();
    const window = first.window;
    const library = window.getByRole("complementary", { name: "Nodes" });
    await expect(library.getByRole("button", { name: SNV, exact: true })).toBeVisible({
      timeout: 90_000,
    });
    const api = await engineApi(window);

    // Switch to the night theme in the Settings popover.
    await settingsButton(window).click();
    const popover = window.getByRole("dialog", { name: "Settings", exact: true });
    await expect(popover).toBeVisible();
    await expect(window.getByRole("switch", { name: "Show tooltips" })).toHaveCount(0);
    await expect(nightSwitch(window)).toHaveAttribute("aria-checked", "false");
    await nightSwitch(window).click();
    await expect(window.locator("html")).toHaveAttribute("data-theme", "moonlight");
    // The old tooltip and animation switches are gone from All settings too.
    await popover.getByRole("button", { name: "All settings…" }).click();
    const all = window.getByRole("dialog", { name: "All settings" });
    await expect(all).toBeVisible();
    await expect(all.getByRole("switch", { name: "Show tooltips" })).toHaveCount(0);
    await expect(all.getByRole("combobox", { name: "Animations" })).toHaveCount(0);
    await window.keyboard.press("Escape");
    await expect(all).toHaveCount(0);
    await expect(window.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
    await expect
      .poll(
        async () => {
          const saved = await api<Settings>("/settings");
          return [saved.theme, saved.show_student_tips];
        },
        { timeout: 15_000 },
      )
      .toEqual(["moonlight", true]);
    await first.app.close();

    // Relaunch on the same user data: the theme comes back and the engine gets it again.
    const second = await launch();
    const reopened = second.window;
    const lib = reopened.getByRole("complementary", { name: "Nodes" });
    await expect(lib.getByRole("button", { name: SNV, exact: true })).toBeVisible({
      timeout: 90_000,
    });
    await expect(reopened.locator("html")).toHaveAttribute("data-theme", "moonlight");
    const api2 = await engineApi(reopened);
    await expect
      .poll(
        async () => {
          const saved = await api2<Settings>("/settings");
          return [saved.theme, saved.show_student_tips];
        },
        { timeout: 15_000 },
      )
      .toEqual(["moonlight", true]);
    await settingsButton(reopened).click();
    await expect(reopened.getByRole("dialog", { name: "Settings", exact: true })).toBeVisible();
    await expect(reopened.getByRole("switch", { name: "Show tooltips" })).toHaveCount(0);
    await expect(nightSwitch(reopened)).toHaveAttribute("aria-checked", "true");
    await reopened.keyboard.press("Escape");
    await expect(reopened.getByRole("dialog", { name: "Settings" })).toHaveCount(0);

    // A quick pass over a block opens no Learn card; resting on it opens the hover card.
    const snv = lib.getByRole("button", { name: SNV, exact: true });
    await snv.hover();
    await reopened.mouse.move(1, 1);
    await reopened.waitForTimeout(500);
    await expect(reopened.locator('[data-learn-popover="preprocess.snv"]')).toHaveCount(0);
    await snv.hover();
    await expect(reopened.locator('[data-learn-popover="preprocess.snv"]')).toBeVisible();
    await reopened.mouse.move(1, 1);
    await expect(reopened.locator('[data-learn-popover="preprocess.snv"]')).toHaveCount(0);

    // Toolbar tooltips work after the restart too.
    const run = reopened.getByRole("button", { name: "Run", exact: true });
    await run.hover();
    await expect(reopened.getByRole("tooltip")).toBeVisible();
    await reopened.mouse.move(1, 1);

    // 200 % zoom of a 1280×800 content area gives a 640×400 CSS px viewport (R127 (c)).
    await second.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.setContentSize(1280, 800);
      win?.webContents.setZoomFactor(2);
    });
    await reopened.waitForFunction(
      () => globalThis.innerWidth <= 640 && globalThis.innerHeight <= 400,
      null,
      {
        timeout: 5_000,
      },
    );
    const viewport = await reopened.evaluate(() => ({
      width: globalThis.innerWidth,
      height: globalThis.innerHeight,
    }));
    // A small screen (the macOS runner) may clamp the window: it can only be smaller than 640×400.
    expect(viewport.width).toBeLessThanOrEqual(640);
    expect(viewport.height).toBeLessThanOrEqual(400);
    expect(viewport.width).toBeGreaterThan(300);
    await expect(settingsButton(reopened)).toBeVisible();
    const runButton = reopened.getByRole("button", { name: "Run", exact: true });
    await expect(runButton).toBeVisible();
    const settingsBox = await box(settingsButton(reopened));
    const runBox = await box(runButton);
    for (const [name, bounds] of [
      ["Settings", settingsBox],
      ["Run", runBox],
    ] as const) {
      expect(bounds.width, name).toBeGreaterThan(0);
      expect(bounds.height, name).toBeGreaterThan(0);
      expect(bounds.x, name).toBeGreaterThanOrEqual(0);
      expect(bounds.y, name).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width, name).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(bounds.y + bounds.height, name).toBeLessThanOrEqual(viewport.height + 0.5);
    }
    const intersects =
      Math.min(settingsBox.x + settingsBox.width, runBox.x + runBox.width) >
        Math.max(settingsBox.x, runBox.x) &&
      Math.min(settingsBox.y + settingsBox.height, runBox.y + runBox.height) >
        Math.max(settingsBox.y, runBox.y);
    expect(intersects).toBe(false);
    const horizontalOverflow = await reopened.evaluate(
      () => document.documentElement.scrollWidth - globalThis.innerWidth,
    );
    expect(horizontalOverflow).toBeLessThanOrEqual(1);

    // Esc closes Settings and leaves keyboard focus on the Settings button at this size too.
    await settingsButton(reopened).click();
    await expect(reopened.getByRole("dialog", { name: "Settings", exact: true })).toBeVisible();
    await reopened.keyboard.press("Escape");
    await expect(reopened.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
    const focusOnSettings = await reopened.evaluate(() => {
      const button = document.querySelector('button[aria-label="Settings"]');
      return button !== null && document.activeElement === button;
    });
    expect(focusOnSettings).toBe(true);
  });
});
