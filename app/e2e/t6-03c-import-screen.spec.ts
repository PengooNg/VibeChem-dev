// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { withApp } from "./qa";

const JCAMP_A = resolveJcamp("ethanol2.jdx");
const JCAMP_B = resolveJcamp("isopropanol_ASDF.jdx");

function resolveJcamp(name: string): string {
  return join(process.cwd(), "..", "packages", "core", "tests", "io", "data", name);
}

test("import two JCAMP files together, merge metadata CSV, delete Dataset block and pick dataset again", async () => {
  await withApp(async (folder, launch) => {
    const metaCsv = join(folder, "meta.csv");
    await writeFile(metaCsv, "sample_id,origin\ns1,lab\ns2,field\n", "utf-8");

    const { app, window } = await launch();
    await window.getByRole("button", { name: "New project" }).click();
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 30_000 });

    // Queue file dialog answers: import (2 JCAMPs), then metadata merge CSV.
    await app.evaluate(({ dialog }, paths) => {
      const queue = [paths.importPaths, paths.mergePaths];
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: (queue.shift() ?? []) as string[] })) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = (() =>
        Promise.resolve({ canceled: true, filePath: undefined })) as typeof dialog.showSaveDialog;
    }, { importPaths: [JCAMP_A, JCAMP_B], mergePaths: [metaCsv] });

    await window.getByRole("button", { name: "Import data" }).click();
    const panel = window.getByRole("complementary", { name: "Import data" });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText(/2 rows/)).toBeVisible();
    await panel.getByRole("button", { name: "Import", exact: true }).click();
    await expect(panel).toBeHidden({ timeout: 30_000 });
    await expect(window.locator(".react-flow__node")).toHaveCount(1);

    // Select dataset node and merge metadata.
    await window.locator(".react-flow__node").first().click();
    const inspector = window.getByRole("complementary", { name: "Inspector" });
    await expect(inspector.getByLabel("Dataset")).toBeVisible({ timeout: 30_000 });
    await inspector.getByRole("button", { name: "Merge metadata…" }).click();
    await expect(inspector.getByText(/Metadata merged|unmatched/)).toBeVisible({ timeout: 30_000 });

    // Delete Dataset block and pick dataset again.
    await window.locator(".react-flow__node").first().click();
    await window.keyboard.press("Delete");
    await expect(window.locator(".react-flow__node")).toHaveCount(0);

    await window.getByRole("complementary", { name: "Blocks" }).getByRole("button", { name: "Dataset" }).click();
    await expect(window.locator(".react-flow__node")).toHaveCount(1);
    await window.locator(".react-flow__node").first().click();
    const datasetSelect = inspector.getByLabel("Dataset");
    await expect(datasetSelect).toBeVisible();
    const options = datasetSelect.locator("option");
    await expect(options).toHaveCount(3); // none + original + merged
    await datasetSelect.selectOption({ index: 2 });
    await expect(datasetSelect).not.toHaveValue("");
  });
});
