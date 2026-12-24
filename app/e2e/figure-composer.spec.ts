// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/figure-composer.spec.ts — T6.12b cp3a: the figure composer builds a two-panel
// single-column figure from the plots of two plot blocks, warns live on low font/DPI, and batch-exports
// real TIFF and PDF files to disk, then shows the post-export file size.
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

function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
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
    await expect(figure.getByRole("combobox", { name: "Template", exact: true })).toHaveValue(
      "single",
    );
    await expect(figure.getByText("85.0 × 31.9 mm")).toBeVisible();
    const panels = figure.getByRole("listitem");
    await expect(panels).toHaveCount(2);
    await expect(panels.nth(0).getByText("a", { exact: true })).toBeVisible();
    await expect(panels.nth(1).getByText("b", { exact: true })).toBeVisible();
    const preview = figure.getByRole("img", { name: "Figure composer", exact: true });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.locator("polyline").count()).toBeGreaterThan(0);

    // Live preflight warnings: font below 6 pt and DPI below 300 appear and clear immediately.
    const fontInput = window.getByLabel("Font size (pt)");
    const dpiInput = window.getByRole("spinbutton", { name: "DPI" });
    const fontWarning = window.locator('[data-preflight-warning="FONT_BELOW_6PT"]');
    const dpiWarning = window.locator('[data-preflight-warning="DPI_BELOW_300"]');

    await fontInput.fill("5");
    await expect(fontWarning).toBeVisible();
    await expect(figure.getByText("5 pt")).toBeVisible();

    await dpiInput.fill("150");
    await expect(dpiWarning).toBeVisible();
    await expect(fontWarning).toBeVisible();

    await fontInput.fill("8");
    await expect(fontWarning).toHaveCount(0);
    await expect(dpiWarning).toBeVisible();

    await dpiInput.fill("300");
    await expect(dpiWarning).toHaveCount(0);
    await expect(window.locator("[data-preflight-warning]")).toHaveCount(0);

    // Batch export TIFF + PDF into a temporary folder outside the project directory.
    const outDir = await mkdtemp(join(tmpdir(), "vibechem-figure-out-"));
    try {
      await app.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = (() =>
          Promise.resolve({
            canceled: false,
            filePaths: [chosen],
          })) as typeof dialog.showOpenDialog;
      }, outDir);

      await expect(figure.getByRole("checkbox", { name: "TIFF" })).toBeChecked();
      await expect(figure.getByRole("checkbox", { name: "PDF" })).toBeChecked();
      await figure.getByRole("button", { name: "Batch export" }).click();

      const status = figure.locator('p[role="status"]').filter({ hasText: "figure.pdf" });
      await expect(status).toBeVisible({ timeout: 120_000 });

      const tiff = await readFile(join(outDir, "figure.tiff"));
      const pdf = await readFile(join(outDir, "figure.pdf"));
      expect(tiff.length).toBeGreaterThan(1024);
      expect(pdf.length).toBeGreaterThan(1024);
      expect(hasTiffMagic(tiff)).toBe(true);
      expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      await expect(status).toContainText(formatFileSize(pdf.length));
    } finally {
      await rm(outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }

    // Every number field shows its whole value; "Tự động" of the empty height field is the longest
    // (audit F24).
    await window.keyboard.press("Escape");
    await expect(figure).toHaveCount(0);
    await window.getByRole("button", { name: "Settings", exact: true }).click();
    await window.locator('select:has(option[value="ja"])').selectOption("vi");
    await window.keyboard.press("Escape");
    await clickAppMenu(app, "file.export_figure");
    const fields = window.getByRole("dialog").getByRole("spinbutton");
    await expect(fields).toHaveCount(4);
    const cut = await fields.evaluateAll((all) =>
      all.flatMap((field) => {
        const input = field as HTMLInputElement;
        const { font, paddingLeft, paddingRight } = getComputedStyle(input);
        const pen = document.createElement("canvas").getContext("2d");
        if (pen === null) throw new Error("no canvas");
        pen.font = font;
        const text = pen.measureText(input.value || input.placeholder).width;
        const room = input.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
        const name = input.labels?.[0]?.textContent ?? input.id;
        return room < text ? [`${name}: ${String(room)} < ${String(text)} px`] : [];
      }),
    );
    expect(cut).toEqual([]);
  });
});
