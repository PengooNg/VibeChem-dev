// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/settings-tips.spec.ts — T6.17b: the theme and student-tips choices survive a restart and
// reach the engine, the tips switch gates the library's explanatory hover card, and at 640×400 CSS
// px (200 % zoom of 1280×800) Settings and Run stay inside the viewport without overlap.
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
const tipsSwitch = (window: Page) => window.getByRole("switch", { name: "Show tips for students" });

test("theme and tips survive a restart, reach the engine, gate library tips and fit 640×400", async () => {
  await withApp(async (_folder, launch) => {
    const first = await launch();
    const window = first.window;
    const library = window.getByRole("complementary", { name: "Blocks" });
    await expect(library.getByRole("button", { name: "SNV", exact: true })).toBeVisible({
      timeout: 90_000,
    });
    const api = await engineApi(window);

    // Switch to the night theme and switch the student tips off.
    await settingsButton(window).click();
    await expect(nightSwitch(window)).toHaveAttribute("aria-checked", "false");
    await nightSwitch(window).click();
    await expect(window.locator("html")).toHaveAttribute("data-theme", "moonlight");
    const tips = tipsSwitch(window);
    await expect(tips).toHaveAttribute("aria-checked", "true");
    await tips.click();
    await expect(tips).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(
        async () => {
          const saved = await api<Settings>("/settings");
          return [saved.theme, saved.show_student_tips];
        },
        { timeout: 15_000 },
      )
      .toEqual(["moonlight", false]);
    await window.keyboard.press("Escape");
    await expect(window.getByRole("group", { name: "Settings" })).toHaveCount(0);
    await first.app.close();

    // Relaunch on the same user data: both choices come back and the engine gets them again.
    const second = await launch();
    const reopened = second.window;
    const lib = reopened.getByRole("complementary", { name: "Blocks" });
    await expect(lib.getByRole("button", { name: "SNV", exact: true })).toBeVisible({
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
      .toEqual(["moonlight", false]);
    await settingsButton(reopened).click();
    await expect(tipsSwitch(reopened)).toHaveAttribute("aria-checked", "false");
    await expect(nightSwitch(reopened)).toHaveAttribute("aria-checked", "true");
    await reopened.keyboard.press("Escape");

    // With the tips off, hovering a library block shows neither the Learn hover card nor a tip.
    const snv = lib.getByRole("button", { name: "SNV", exact: true });
    await snv.hover();
    await reopened.waitForTimeout(600);
    await expect(reopened.locator('[data-learn-popover="preprocess.snv"]')).toHaveCount(0);
    await expect(reopened.locator('[role="tooltip"]')).toHaveCount(0);

    // Switching the tips on brings the explanatory hover card and Tooltip.Root tips back.
    await settingsButton(reopened).click();
    await tipsSwitch(reopened).click();
    await expect(tipsSwitch(reopened)).toHaveAttribute("aria-checked", "true");
    await reopened.keyboard.press("Escape");
    await snv.hover();
    await expect(reopened.locator('[data-learn-popover="preprocess.snv"]')).toBeVisible();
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
    await expect(reopened.getByRole("group", { name: "Settings" })).toBeVisible();
    await reopened.keyboard.press("Escape");
    await expect(reopened.getByRole("group", { name: "Settings" })).toHaveCount(0);
    const focusOnSettings = await reopened.evaluate(() => {
      const button = document.querySelector('button[aria-label="Settings"]');
      return button !== null && document.activeElement === button;
    });
    expect(focusOnSettings).toBe(true);
  });
});
