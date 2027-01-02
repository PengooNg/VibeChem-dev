// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/library.spec.ts — block library: the engine's blocks are listed and dragged onto the canvas (TASKS.md T4.05).
import { resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";

const APP_DIR = resolve(import.meta.dirname, "..");

test("every engine block is listed; search, tooltip and drag onto the canvas work", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await app.firstWindow();
    const library = window.getByRole("complementary", { name: "Nodes" });
    const entries = library.getByRole("listitem");
    await expect(entries.first()).toBeVisible({ timeout: 90_000 });
    // The live registry: every block has translated strings, and rows are text only (DC-15).
    expect(await entries.count()).toBeGreaterThanOrEqual(28);
    // Every row shows the drawing of its block; none is missing.
    await expect(library.locator('[data-glyph="missing"]')).toHaveCount(0);
    await expect(library.locator("[data-glyph]")).not.toHaveCount(0);
    await expect(library).not.toContainText("blocks.");
    // T6.01a blocks, found by title.
    const search = library.getByRole("searchbox", { name: "Search nodes" });
    await expect(search).toHaveAttribute("placeholder", "Search (/)");

    // A class banner has a plain tint, no gradient, and folds its rows away.
    const section = library.getByRole("region", { name: "Preprocessing" });
    const banner = section.getByRole("button", { name: "Preprocessing" });
    await expect(banner).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(banner).toHaveCSS("background-image", "none");
    await expect(banner).toHaveAttribute("aria-expanded", "true");
    await banner.click();
    await expect(banner).toHaveAttribute("aria-expanded", "false");
    await expect(section.getByRole("listitem")).toHaveCount(0);
    await banner.click();
    await expect(section.getByRole("listitem")).not.toHaveCount(0);

    for (const title of ["Smoothing", "Signal conversion"]) {
      await search.fill(title);
      await expect(library.getByRole("button", { name: title, exact: true })).toBeVisible();
    }
    // One Feature scaling block stands for the five old scaling blocks and is found by their names.
    for (const old of ["Shift and scale", "Range scaling"]) {
      await search.fill(old);
      await expect(
        library.getByRole("button", { name: "Feature scaling", exact: true }),
      ).toBeVisible();
      await expect(library.getByRole("button", { name: old, exact: true })).toHaveCount(0);
    }

    await search.fill("savitzky");
    await expect(entries).toHaveCount(1);
    const savgol = library.getByRole("button", { name: "Savitzky–Golay", exact: true });
    await savgol.hover();
    await expect(window.locator('[data-learn-popover="preprocess.savgol"]')).toContainText(
      "moving window",
    );

    const canvas = window.locator(".react-flow");
    const nodes = canvas.locator(".react-flow__node");
    await expect(nodes).toHaveCount(0);
    const box = await canvas.boundingBox();
    if (box === null) throw new Error("canvas has no box");
    // Beside the start screen, whose panel lies over the middle of an empty canvas.
    const target = { x: 24, y: 24 };
    await savgol.dragTo(canvas, { targetPosition: target });
    await expect(nodes).toHaveCount(1);
    const dropped = canvas.getByRole("group", { name: "Savitzky–Golay", exact: true });
    await expect(dropped).toBeVisible();
    // The node's top-left corner is at the drop point.
    const placed = await dropped.boundingBox();
    expect(Math.abs((placed?.x ?? 0) - (box.x + target.x))).toBeLessThan(5);
    expect(Math.abs((placed?.y ?? 0) - (box.y + target.y))).toBeLessThan(5);

    // Keyboard alternative to dragging.
    await savgol.press("Enter");
    await expect(nodes).toHaveCount(2);

    // Recent shows only while the search field has the focus.
    const recent = library.getByRole("region", { name: "Recent" });
    await expect(recent).toHaveCount(0);
    await search.fill("");
    await expect(recent.getByRole("button", { name: "Savitzky–Golay", exact: true })).toBeVisible();
    await banner.focus();
    await expect(recent).toHaveCount(0);
  } finally {
    await app.close();
  }
});
