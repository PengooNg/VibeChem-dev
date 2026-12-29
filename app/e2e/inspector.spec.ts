// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/inspector.spec.ts — the settings of a block (TASKS.md T4.07) in the Block panel: a
// double-click opens it with the focus inside, a number snaps to one the block takes, a setting that
// breaks a constraint shows BLOCK_PARAM_INVALID, reset restores the default, and `visible_if`
// hides/shows dependent fields.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { inspect, roomy } from "./pointer";
import { blockPanel, clickNewProject } from "./qa";

const APP_DIR = resolve(import.meta.dirname, "..");

test("the Block panel edits parameters live, shows BLOCK_PARAM_INVALID on bad values, and toggles visible_if", async () => {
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
    const panel = blockPanel(window);
    await expect(panel).toHaveCount(0);

    // Add Savitzky–Golay; one click only selects it, a double-click opens its settings.
    await library
      .getByRole("button", { name: "Savitzky–Golay", exact: true })
      .first()
      .press("Enter", {
        timeout: 90_000,
      });
    const canvas = window.locator(".react-flow");
    const savgolNode = canvas.getByRole("group", { name: "Savitzky–Golay", exact: true });
    await expect(savgolNode).toBeVisible();
    await savgolNode.getByText("Savitzky–Golay").click();
    await expect(panel).toHaveCount(0);
    await savgolNode.getByText("Savitzky–Golay").dblclick();

    await expect(panel.getByRole("heading", { name: "Savitzky–Golay" })).toBeVisible();
    await expect(panel).toBeFocused(); // Tab goes on to the first setting
    const windowField = panel.locator('[data-param-id="window"]');
    const windowInput = windowField.locator('input[type="text"]');
    await expect(windowInput).toHaveValue("11");

    // What was typed stays, marked: an even window (12) is not changed to 13, nor is text replaced.
    await windowInput.fill("12");
    await windowInput.press("Enter");
    await expect(windowInput).toHaveValue("12");
    await expect(windowInput).toHaveAttribute("aria-invalid", "true");
    await expect(windowField.getByRole("alert")).toHaveText("Enter an odd number, for example 11.");
    await windowInput.fill("wide");
    await windowInput.press("Enter");
    await expect(windowInput).toHaveValue("wide");
    await expect(windowInput).toHaveAttribute("aria-invalid", "true");

    // Window 3 with polynomial order 3 breaks `polyorder < window`: BLOCK_PARAM_INVALID.
    await windowInput.fill("3");
    await windowInput.press("Enter");
    const orderField = panel.locator('[data-param-id="polyorder"]');
    await orderField.getByRole("radio", { name: "3", exact: true }).click();
    await expect(orderField.getByRole("alert").first()).toHaveText(
      "“Polynomial degree” must be smaller than “Smoothing window”.",
    );

    // Reset restores the defaults (11 and 2) and clears the error.
    await windowField.getByRole("button", { name: /^Reset / }).click();
    await expect(windowInput).toHaveValue("11");
    await expect(orderField.getByRole("alert")).toHaveCount(0);
    await orderField.getByRole("button", { name: /^Reset / }).click();
    await expect(orderField.getByRole("radio", { name: "2", exact: true })).toBeChecked();

    // Add Random split and verify `visible_if` toggles `test_fraction` <-> `n_test`.
    await library.getByRole("button", { name: "Random split", exact: true }).first().press("Enter");
    const splitNode = canvas.getByRole("group", { name: "Random split", exact: true });
    await expect(splitNode).toBeVisible();
    await inspect(
      window,
      splitNode.getByText("Random split"),
      panel.locator('[data-param-id="test_fraction"]'),
    );
    await expect(panel.getByRole("heading", { name: "Random split" })).toBeVisible();
    await expect(panel.locator('[data-param-id="n_test"]')).toHaveCount(0);

    await panel
      .locator('[data-param-id="size_by"]')
      .getByRole("radio", { name: "Number of samples", exact: true })
      .click();
    await expect(panel.locator('[data-param-id="test_fraction"]')).toHaveCount(0);
    await expect(panel.locator('[data-param-id="n_test"]')).toBeVisible();
  } finally {
    await app.close();
  }
});
