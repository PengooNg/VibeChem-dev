// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "@playwright/test";
import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { clickNewProject, withApp } from "./qa";

const JCAMP_A = resolveJcamp("ethanol2.jdx");

function resolveJcamp(name: string): string {
  return join(process.cwd(), "..", "packages", "core", "tests", "io", "data", name);
}

test("import two JCAMP files together, merge metadata CSV, delete Dataset block and pick dataset again", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 30_000,
    });
    const secondJcamp = join(folder, "ethanol2-copy.jdx");
    const metaCsv = join(folder, "meta.csv");
    await copyFile(JCAMP_A, secondJcamp);
    await writeFile(
      metaCsv,
      "sample_id,origin\nethanol2.jdx,lab\nethanol2-copy.jdx,field\n",
      "utf-8",
    );

    // Queue file dialog answers: import (2 JCAMPs), then metadata merge CSV.
    await app.evaluate(
      ({ dialog }, paths) => {
        const queue = [paths.importPaths, paths.mergePaths];
        dialog.showOpenDialog = ((...args: unknown[]) => {
          const options = args[args.length - 1] as {
            filters?: { extensions: string[] }[];
            properties?: string[];
          };
          if (
            options.properties?.includes("multiSelections") &&
            !options.filters?.some((filter) => filter.extensions.includes("*"))
          ) {
            throw new Error("Data import dialog must include an all-files filter");
          }
          return Promise.resolve({
            canceled: false,
            filePaths: (queue.shift() ?? []) as string[],
          });
        }) as typeof dialog.showOpenDialog;
        dialog.showSaveDialog = (() =>
          Promise.resolve({ canceled: true, filePath: "" })) as typeof dialog.showSaveDialog;
      },
      { importPaths: [JCAMP_A, secondJcamp], mergePaths: [metaCsv] },
    );

    await window.getByRole("main").getByRole("button", { name: "Import data" }).click();
    const panel = window.getByRole("dialog", { name: "Import data" });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText(/^2 samples × /)).toBeVisible();
    await panel.getByRole("button", { name: "Import", exact: true }).click();
    await expect(panel).toBeHidden({ timeout: 30_000 });
    await expect(window.locator(".react-flow__node")).toHaveCount(1);

    // Select dataset node and merge metadata.
    await window.locator(".react-flow__node").first().click();
    const inspector = window.getByRole("complementary", { name: "Inspector" });
    const datasetSelect = inspector.getByRole("combobox", { name: "Dataset" });
    await expect(datasetSelect).toBeVisible({ timeout: 30_000 });
    const importedDatasetId = await datasetSelect.inputValue();
    expect(importedDatasetId).not.toBe("");
    await inspector.getByRole("button", { name: "Merge metadata…" }).click();
    await expect(inspector.getByLabel("Sample ID column")).toBeVisible({ timeout: 30_000 });
    await inspector.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(inspector.getByText(/Metadata merged|unmatched/)).toBeVisible({ timeout: 30_000 });
    const mergedDatasetId = await datasetSelect.inputValue();
    expect(mergedDatasetId).not.toBe(importedDatasetId);

    // Delete Dataset block and pick dataset again.
    await window.locator(".react-flow__node").first().click();
    await window.keyboard.press("Delete");
    await expect(window.locator(".react-flow__node")).toHaveCount(0);

    await window
      .getByRole("complementary", { name: "Blocks" })
      .getByRole("button", { name: "Dataset", exact: true })
      .first()
      .click();
    await expect(window.locator(".react-flow__node")).toHaveCount(1);
    await window.locator(".react-flow__node").first().click();
    await expect(datasetSelect).toBeVisible();
    await expect
      .poll(() =>
        datasetSelect
          .locator("option")
          .evaluateAll(
            (options, ids) =>
              ids.every((id) => options.some((option) => option.getAttribute("value") === id)),
            [importedDatasetId, mergedDatasetId],
          ),
      )
      .toBe(true);
    await datasetSelect.selectOption(importedDatasetId);
    await expect(datasetSelect).toHaveValue(importedDatasetId);

    await window.locator(".react-flow__node").first().click();
    await window.keyboard.press("Delete");
    await expect(window.locator(".react-flow__node")).toHaveCount(0);
    await app.evaluate(
      ({ dialog }, missingFile) => {
        dialog.showOpenDialog = (() =>
          Promise.resolve({
            canceled: false,
            filePaths: [missingFile],
          })) as typeof dialog.showOpenDialog;
      },
      join(folder, "missing.csv"),
    );
    await window.getByRole("main").getByRole("button", { name: "Import data" }).click();
    // The window stays open and says why the file cannot be read.
    await expect(panel.getByRole("alert")).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  });
});
