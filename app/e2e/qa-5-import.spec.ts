// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/qa-5-import.spec.ts — QA.md §9.1 item 5: the reference CSV is imported through the
// import screen and its column roles are suggested correctly (testdata/datasets/PROVENANCE.md:
// sample id, octane, 900–1700 nm). Only the system file dialogs are answered by the test.
import { expect, test } from "@playwright/test";

import { clickNewProject, expectOutputShape, withApp } from "./qa";
import { GASOLINE_CSV } from "./seed";

test("the reference CSV gets the right suggested roles and runs in the app", async () => {
  await withApp(async (_folder, launch) => {
    const { app, window } = await launch();
    await clickNewProject(window);
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 30_000 });

    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, GASOLINE_CSV);
    await window.getByRole("banner").getByRole("button", { name: "Import data" }).click();

    const panel = window.getByRole("complementary", { name: "Import data" });
    await expect(panel.getByRole("combobox", { name: "sample" })).toHaveValue("sample_id");
    await expect(panel.getByRole("combobox", { name: "octane" })).toHaveValue("y");
    await expect(panel.getByRole("textbox", { name: "First column" })).toHaveValue("900");
    await expect(panel.getByRole("textbox", { name: "Last column" })).toHaveValue("1700");
    await expect(panel.getByRole("combobox", { name: "Axis unit" })).toHaveValue("nm");
    await panel.getByRole("button", { name: "Import", exact: true }).click();

    await expect(panel).toBeHidden({ timeout: 30_000 });
    await expect(window.locator(".react-flow__node")).toHaveCount(1);
    await window.getByRole("button", { name: "Run", exact: true }).click();
    const dataset = window.locator(".react-flow__node");
    await expect(dataset.locator('[data-state="done"]')).toBeVisible({ timeout: 90_000 });
    // 60 samples × 401 wavelengths reached the canvas.
    await expectOutputShape(window, dataset.getByText("Dataset"), "60 × 401");
  });
});
