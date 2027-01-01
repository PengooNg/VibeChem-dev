// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/qa-5-import.spec.ts — QA.md §9.1 item 5: the reference CSV is imported through the
// import window and its column roles are suggested correctly (testdata/datasets/PROVENANCE.md:
// sample id, octane, 900–1700 nm). Only the system file dialogs are answered by the test.
import { expect, test } from "@playwright/test";

import { clickNewProject, expectOutputShape, withApp } from "./qa";
import { GASOLINE_CSV, projectDatasets } from "./seed";

test("the reference CSV gets the right suggested roles and runs in the app", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 30_000,
    });

    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, GASOLINE_CSV);
    await window.getByRole("banner").getByRole("button", { name: "Import data" }).click();

    const panel = window.getByRole("dialog", { name: "Import data" });
    await expect(panel.getByRole("combobox", { name: "sample", exact: true })).toHaveValue(
      "sample_id",
    );
    await expect(panel.getByRole("combobox", { name: "octane", exact: true })).toHaveValue("y");
    // The file names no unit: the axis is an index until the user says what it is.
    const unit = panel.getByRole("combobox", { name: "Axis unit" });
    await expect(unit).toHaveValue("index");
    await unit.selectOption("nm");
    await expect(panel.getByTestId("import-summary")).toHaveText(
      "60 samples, 401 variables from 900 to 1700 nm. Target (Y): octane. 0 missing",
    );
    await panel.getByRole("button", { name: "Import 60 samples" }).click();

    await expect(panel).toBeHidden({ timeout: 30_000 });
    // The chosen axis unit goes in with the data.
    expect(await projectDatasets(window, folder)).toMatchObject([
      { n_samples: 60, n_variables: 401, axis: { unit: "nm", min: 900, max: 1700 } },
    ]);
    await expect(window.locator(".react-flow__node")).toHaveCount(1);
    await window.getByRole("button", { name: "Run", exact: true }).click();
    const dataset = window.locator(".react-flow__node");
    await expect(dataset.locator('[data-state="done"]')).toBeVisible({ timeout: 90_000 });
    // 60 samples × 401 wavelengths reached the canvas.
    await expect(dataset).toContainText("60 × 401"); // a dataset is no output: its size is on its card
  });
});
