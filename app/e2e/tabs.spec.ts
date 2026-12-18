// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/tabs.spec.ts — canvas tabs (TASKS.md T4.06g): run in tab 1, edit in tab 2, tab 1's
// result stays; closing a tab keeps its pipeline.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { seedSnvProject } from "./seed";

const APP_DIR = resolve(import.meta.dirname, "..");

test("two tabs: a run stays with its tab while the other is edited", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-"));
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, folder);
    const window = await roomy(app);
    // Tab 1 holds a Dataset → SNV pipeline over gasoline NIR.
    await seedSnvProject(window, folder);
    await window.getByRole("button", { name: "Open project" }).click({ timeout: 90_000 });
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 15_000 });
    const tabs = window.getByRole("tablist", { name: "Pipelines" });
    await expect(tabs.getByRole("tab")).toHaveCount(1);

    // A second tab by the + button, then back to the first, which runs.
    await window.getByRole("button", { name: "New pipeline" }).click();
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    await expect(tabs.getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab").nth(0).click();
    await window.getByRole("button", { name: "Run", exact: true }).click();

    // While it runs, tab 2 is shown and edited.
    await tabs.getByRole("tab").nth(1).click();
    const library = window.getByRole("complementary", { name: "Blocks" });
    await library
      .getByRole("button", { name: "Savitzky–Golay", exact: true })
      .first()
      .press("Enter", {
        timeout: 90_000,
      });
    const canvas = window.locator(".react-flow");
    await expect(canvas.getByRole("group", { name: "Savitzky–Golay", exact: true })).toBeVisible();
    await expect(canvas.locator('.react-flow__node[data-id="nd_snv"]')).toHaveCount(0);

    // Tab 1: its result is still there and the block of tab 2 is not.
    await tabs.getByRole("tab").nth(0).click();
    await expect(window.getByText("Data here · 60 × 401")).toBeVisible({ timeout: 90_000 });
    await expect(canvas.getByRole("group", { name: "Savitzky–Golay", exact: true })).toHaveCount(0);

    // Ctrl+Tab shows the next tab, where the block is.
    await window.keyboard.press("Control+Tab");
    await expect(canvas.getByRole("group", { name: "Savitzky–Golay", exact: true })).toBeVisible();

    // Ctrl+T opens a third tab; closing it keeps the pipeline in the closed list.
    await window.keyboard.press("Control+t");
    await expect(tabs.getByRole("tab")).toHaveCount(3);
    await window
      .getByRole("button", { name: /^Close / })
      .last()
      .click();
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    await expect(window.getByRole("button", { name: "Closed pipelines: 1" })).toBeVisible();
  } finally {
    await app.close();
  }
});
