// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/predict.spec.ts — T6.13b: train a PLS model, save it as a `.vcm` package from the
// Block panel, open Predict mode, import a second CSV with an intentional outlier sample, run
// prediction, verify the flagged sample is shown in text (not colour alone), and export CSV.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { inspect } from "./pointer";
import {
  autoRunOff,
  blockPanel,
  closeBlockPanel,
  engineEvents,
  nodeOnCanvas,
  openProject,
  pickInMenu,
  runAll,
  withApp,
} from "./qa";
import { edge, engineApi, GASOLINE_CSV, importCsv, node, seedPipeline } from "./seed";

/** Build a 3-sample unknown CSV from the reference gasoline file: 2 in-domain + 1 outlier. */
function writeUnknownsCsv(targetPath: string): void {
  const lines = readFileSync(GASOLINE_CSV, "utf8").trim().split(/\r?\n/);
  const header = (lines[0] ?? "").split(",");
  // Drop the `octane` reference column (index 1) to mirror real unknown samples.
  const outHeader = [header[0], ...header.slice(2)].join(",");
  const rowSpectra = (lineIndex: number): number[] =>
    (lines[lineIndex] ?? "")
      .split(",")
      .slice(2)
      .map((cell) => Number(cell));

  // Averaging calibration rows places the two normal unknowns near the centroid (strictly in-domain).
  const meanRows = (from: number, to: number): number[] => {
    const group = Array.from({ length: to - from + 1 }, (_, k) => rowSpectra(from + k));
    return (group[0] ?? []).map(
      (_, col) => group.reduce((acc, row) => acc + (row[col] ?? 0), 0) / group.length,
    );
  };
  const normal1 = meanRows(1, 10);
  const normal2 = meanRows(11, 20);
  // Corrupt the first 50 wavelengths so the third sample is far outside both T² and Q limits.
  const outlier = normal1.map((val, idx) => (idx < 50 ? val + 5.0 : val));

  const csv = [
    outHeader,
    ["unk_1", ...normal1].join(","),
    ["unk_2", ...normal2].join(","),
    ["unk_outlier", ...outlier].join(","),
  ].join("\n");
  writeFileSync(targetPath, `${csv}\n`, "utf8");
}

test("train, save model package, predict on a second file with one flagged sample, and export CSV", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    // Trains on "absorbance"; predicting on the Stage 5 import ("arbitrary") succeeds with a warning.
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 120),
        node("nd_snv", "preprocess.snv", {}, 300, 120),
        node(
          "nd_pls",
          "model.pls",
          { n_components: 4, n_components_mode: "fixed" },
          560,
          120,
          "1.1.0",
        ),
      ],
      [
        edge("nd_src", "spectra", "nd_snv", "spectra"),
        edge("nd_snv", "spectra", "nd_pls", "spectra"),
      ],
    );

    await autoRunOff(window);
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Step 1: inspect the PLS model block and save it as a `.vcm` package.
    const dock = blockPanel(window);
    await inspect(
      window,
      nodeOnCanvas(window, "nd_pls").getByText("PLSR"),
      dock.getByRole("button", { name: "Save model" }),
    );
    const modelPath = join(folder, "gasoline_pls.vcm");
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showSaveDialog = (() =>
        Promise.resolve({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
    }, modelPath);
    await dock.getByRole("button", { name: "Save model" }).click();
    await expect(
      dock.getByRole("status").filter({ hasText: /^Saved to gasoline_pls\.vcm$/ }),
    ).toBeVisible({ timeout: 30_000 });
    expect(existsSync(modelPath)).toBe(true);
    await closeBlockPanel(window);

    // Step 2: open Predict mode and pick the saved `.vcm` package.
    await pickInMenu(window, "More ways to bring in data", "Apply a saved model (.vcm)");
    const predictPanel = window.getByRole("complementary", { name: "Predict" });
    await expect(predictPanel).toBeVisible();

    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, modelPath);
    await predictPanel.getByRole("button", { name: "Choose model…" }).click();
    await expect(predictPanel.getByText("gasoline_pls.vcm")).toBeVisible();

    // Step 3: import a second CSV containing 2 normal spectra + 1 outlier via the same import window.
    const unknownsPath = join(folder, "unknowns.csv");
    writeUnknownsCsv(unknownsPath);
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, unknownsPath);
    await predictPanel.getByRole("button", { name: "Import…" }).click();

    const importPanel = window.getByRole("dialog", { name: "Import data" });
    await expect(importPanel.getByRole("combobox", { name: "sample" })).toHaveValue("sample_id");
    await importPanel.getByRole("button", { name: /^Import/ }).click();
    await expect(importPanel).toBeHidden({ timeout: 30_000 });
    await expect(predictPanel).toBeVisible();
    // Predict import must not add an extra Dataset block to the training canvas.
    await expect(window.locator(".react-flow__node")).toHaveCount(3);

    // Wait for the newly imported dataset to be selected in the Predict dataset picker.
    const datasetSelect = predictPanel.getByRole("combobox", { name: "Spectra to predict" });
    await expect(datasetSelect).toContainText("unknowns (3 samples)");

    // Step 4: run prediction and verify the applicability flags are shown in text.
    await predictPanel.getByRole("button", { name: "Predict", exact: true }).click();
    await expect(predictPanel.getByRole("status")).toContainText(
      "1 of 3 spectra is unlike the training data",
      {
        timeout: 30_000,
      },
    );
    const table = predictPanel.getByRole("table", { name: "Predictions" });
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("unk_1");
    await expect(rows.nth(0)).not.toContainText("Unlike");
    await expect(rows.nth(1)).toContainText("unk_2");
    await expect(rows.nth(1)).not.toContainText("Unlike");
    await expect(rows.nth(2)).toContainText("unk_outlier");
    await expect(rows.nth(2)).toContainText("Unlike the training data");

    // Filter to flagged rows only, then show all again.
    await predictPanel.getByRole("button", { name: "Only doubtful samples" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText("unk_outlier");
    await predictPanel.getByRole("button", { name: "Only doubtful samples" }).click();
    await expect(rows).toHaveCount(3);

    // Step 5: export predictions as CSV via Electron's download path and inspect the saved file.
    const csvPath = join(folder, "exported_predictions.csv");
    const downloadDone = app.evaluate(
      ({ session }, targetPath) =>
        new Promise<{ filename: string; state: string }>((resolve) => {
          session.defaultSession.once("will-download", (_event, item) => {
            item.setSavePath(targetPath);
            item.once("done", (_doneEvent, state) => {
              resolve({ filename: item.getFilename(), state });
            });
          });
        }),
      csvPath,
    );
    await predictPanel.getByRole("button", { name: "Export predictions (CSV)" }).click();
    const download = await downloadDone;
    expect(download).toEqual({ filename: "gasoline_pls_predictions.csv", state: "completed" });
    expect(existsSync(csvPath)).toBe(true);
    const csvLines = readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
    expect(csvLines[0]).toBe("sample_id,y_pred_octane,t2,q,outside_t2,outside_q,outside_y_range");
    expect(csvLines).toHaveLength(4);
    expect(csvLines[1]).toMatch(/^unk_1,.*,false,false,false$/);
    expect(csvLines[2]).toMatch(/^unk_2,.*,false,false,false$/);
    expect(csvLines[3]).toMatch(/^unk_outlier,.*,true,/);
  });
});
