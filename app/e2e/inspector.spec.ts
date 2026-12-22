// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/inspector.spec.ts — auto-generated inspector (TASKS.md T4.07): double-click focuses
// first field, bad value stays in the field and shows BLOCK_PARAM_INVALID, reset restores default,
// and `visible_if` hides/shows dependent fields.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { clickNewProject } from "./qa";

const APP_DIR = resolve(import.meta.dirname, "..");

test("inspector edits parameters live, shows BLOCK_PARAM_INVALID on bad values, and toggles visible_if", async () => {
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
    await clickNewProject(window, { timeout: 90_000 });

    const library = window.getByRole("complementary", { name: "Blocks" });
    const inspector = window.getByRole("complementary", { name: "Inspector" });
    await expect(inspector).toBeVisible();

    // Add Savitzky–Golay and double-click it to select + focus the first field (`window`).
    await library
      .getByRole("button", { name: "Savitzky–Golay", exact: true })
      .first()
      .press("Enter", {
        timeout: 90_000,
      });
    const canvas = window.locator(".react-flow");
    const savgolNode = canvas.getByRole("group", { name: "Savitzky–Golay", exact: true });
    await expect(savgolNode).toBeVisible();
    await savgolNode.dblclick();

    await expect(inspector.getByRole("heading", { name: "Savitzky–Golay" })).toBeVisible();
    const windowField = inspector.locator('[data-param-id="window"]');
    const windowInput = windowField.locator("input");
    await expect(windowInput).toBeFocused();
    await expect(windowInput).toHaveValue("11");

    // Enter an even integer (12): stays in the field and shows BLOCK_PARAM_INVALID (`not_odd`).
    await windowInput.fill("12");
    await expect(windowInput).toHaveValue("12");
    await expect(windowField.getByRole("alert")).toContainText(/odd integer/i);

    // Reset restores default (11) and clears the error.
    await windowField.getByRole("button", { name: /^Reset / }).click();
    await expect(windowInput).toHaveValue("11");
    await expect(windowField.getByRole("alert")).toHaveCount(0);

    // Add Random split and verify `visible_if` toggles `test_fraction` <-> `n_test`.
    await library.getByRole("button", { name: "Random split", exact: true }).first().press("Enter");
    const splitNode = canvas.getByRole("group", { name: "Random split", exact: true });
    await splitNode.click();
    await expect(inspector.getByRole("heading", { name: "Random split" })).toBeVisible();
    await expect(inspector.locator('[data-param-id="test_fraction"]')).toBeVisible();
    await expect(inspector.locator('[data-param-id="n_test"]')).toHaveCount(0);

    await inspector.locator('[data-param-id="size_by"] select').selectOption("1");
    await expect(inspector.locator('[data-param-id="test_fraction"]')).toHaveCount(0);
    await expect(inspector.locator('[data-param-id="n_test"]')).toBeVisible();
  } finally {
    await app.close();
  }
});
