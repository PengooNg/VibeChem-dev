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

    const library = window.getByRole("complementary", { name: "Nodes" });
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
    const windowReadout = windowField.locator('button[title="Click to type a value"]');
    await expect(windowReadout).toContainText("11");

    // Text that is no number brings the old value back and closes the field; an even number snaps to odd.
    await windowReadout.click();
    const windowInput = windowField.locator('input[type="text"]');
    await expect(windowInput).toHaveValue("11");
    await windowInput.fill("wide");
    await expect(windowInput).toHaveAttribute("aria-invalid", "true");
    await windowInput.press("Enter");
    await expect(windowInput).toHaveCount(0);
    await expect(windowReadout).toContainText("11");
    await windowReadout.click();
    await windowInput.fill("12");
    await windowInput.press("Enter");
    await expect(windowReadout).toContainText("13");

    // Window 3 with polynomial order 3 breaks `polyorder < window`: BLOCK_PARAM_INVALID.
    await windowReadout.click();
    await windowInput.fill("3");
    await windowInput.press("Enter");
    const orderField = panel.locator('[data-param-id="polyorder"]');
    await orderField.getByRole("button", { name: "Increase Polynomial degree" }).click();
    await expect(orderField.getByRole("alert").first()).toHaveText(
      "“Polynomial degree” must be smaller than “Smoothing window”.",
    );

    // One panel-level Reset restores all defaults (11 and 2) and clears the error.
    await panel.getByRole("button", { name: "Reset settings" }).click();
    await expect(windowReadout).toContainText("11");
    await expect(orderField.getByRole("alert")).toHaveCount(0);
    await expect(orderField.getByTestId("integer-stepper")).toHaveText("2");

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
