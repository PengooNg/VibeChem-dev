// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/figure-composer.spec.ts — T6.12b cp3a: the figure composer builds a two-panel
// single-column figure from the plots of two plot blocks, warns live about small text, and saves real
// TIFF and PDF files to disk.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { clickAppMenu, engineEvents, openProject, runAll, showResults, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

function hasTiffMagic(bytes: Buffer): boolean {
  return (
    bytes.length >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  );
}

test("figure composer exports a two-panel TIFF and PDF and shows live warnings", async () => {
  test.setTimeout(300_000);
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 160),
        node("nd_pca", "explore.pca", { n_components: 2 }, 300, 60),
        node("nd_scores", "plot.scatter", { preset: "pca_scores" }, 560, 60),
        node("nd_spectra", "plot.spectra", { show: "mean" }, 300, 260),
      ],
      [
        edge("nd_src", "spectra", "nd_pca", "spectra"),
        edge("nd_pca", "scores", "nd_scores", "table"),
        { ...edge("nd_src", "spectra", "nd_spectra", "spectra"), edge_id: "eg_spectra" },
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Results tab: add the PCA score plot (panel a) and the mean spectrum (panel b).
    for (const [id, title] of [
      ["nd_scores", "Scatter plot"],
      ["nd_spectra", "Spectra plot"],
    ] as const) {
      const results = await showResults(window, id);
      await expect(results.getByRole("heading", { name: title })).toBeVisible();
      await results.getByRole("button", { name: "Add to figure" }).click();
    }

    // File → Export → Figures: single-column template, two labelled panels and the scaled preview.
    await clickAppMenu(app, "file.export_figure");
    const figure = window.getByRole("dialog", { name: "Figure composer" });
    await expect(figure.getByRole("combobox", { name: "Size", exact: true })).toHaveValue(
      "generic one",
    );
    const save = figure.getByRole("button", { name: /^Save figure as/ });
    await expect(save).toHaveText("Save figure as PDF, 85 × 32 mm");
    const panels = figure.getByRole("listitem");
    await expect(panels).toHaveCount(2);
    await expect(panels.nth(0).getByText("a", { exact: true })).toBeVisible();
    await expect(panels.nth(1).getByText("b", { exact: true })).toBeVisible();
    const preview = figure.getByRole("img", { name: "Preview of the figure" });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.locator("polyline").count()).toBeGreaterThan(0);

    // A warning about small text comes and goes as the slider moves.
    const textSize = figure.getByRole("slider", { name: "Text size" });
    const warning = figure.locator("[data-preflight-warning]");
    await textSize.fill("5");
    await expect(warning).toHaveCount(1);
    await textSize.fill("8");
    await expect(warning).toHaveCount(0);

    // Save a PDF and a TIFF into a temporary folder outside the project directory.
    const outDir = await mkdtemp(join(tmpdir(), "vibechem-figure-out-"));
    try {
      await app.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = (() =>
          Promise.resolve({
            canceled: false,
            filePaths: [chosen],
          })) as typeof dialog.showOpenDialog;
      }, outDir);

      await figure.getByRole("button", { name: "TIFF", exact: true }).click();
      await save.click();
      await expect(figure.getByText(/^Saved to/)).toBeVisible({ timeout: 120_000 });

      const tiff = await readFile(join(outDir, "figure.tiff"));
      const pdf = await readFile(join(outDir, "figure.pdf"));
      expect(tiff.length).toBeGreaterThan(1024);
      expect(pdf.length).toBeGreaterThan(1024);
      expect(hasTiffMagic(tiff)).toBe(true);
      expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    } finally {
      await rm(outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});
