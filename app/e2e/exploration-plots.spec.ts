// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/exploration-plots.spec.ts — T6.11a cp4: every exploration view from real stored engine
// output, plus a timed 2,000-row render switch in the Electron bottom drawer.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import {
  edge,
  engineApi,
  GASOLINE_CSV,
  importCsv,
  node,
  post,
  seedPipeline,
  type Api,
  type Roles,
} from "./seed";

async function importLargeDataset(
  api: Api,
  at: string,
  folder: string,
  sourceRoles: Roles,
): Promise<string> {
  // Reuse the real gasoline schema and units, but only twelve spectral columns keep the 2,000-row
  // UI fixture quick to import. Values are deterministic; the responsiveness test never uses mocks.
  const csv = await readFile(GASOLINE_CSV, "utf8");
  const sourceHeaders = (csv.split(/\r?\n/, 1)[0] ?? "").split(",");
  const spectralFrom = sourceHeaders.indexOf(sourceRoles.spectral_columns.from);
  if (spectralFrom < 0) throw new Error("gasoline spectral start column not found");
  const spectra = sourceHeaders.slice(spectralFrom, spectralFrom + 12);
  const specialNames = new Set(
    [
      sourceRoles.sample_id,
      sourceRoles.group_id,
      sourceRoles.class_label,
      ...sourceRoles.y,
      ...sourceRoles.metadata,
    ].filter((name): name is string => name !== null),
  );
  const base = sourceHeaders.filter((name) => specialNames.has(name));
  const headers = [...base, ...spectra];
  const lines = [headers.join(",")];
  for (let row = 0; row < 2000; row++) {
    const values = headers.map((name) => {
      if (name === sourceRoles.sample_id) return `sample-${row}`;
      if (name === sourceRoles.group_id) return `group-${row % 4}`;
      if (name === sourceRoles.class_label) return `class-${row % 3}`;
      if (sourceRoles.y.includes(name)) {
        return (50 + 20 * Math.sin(row / 31) + (row % 17) / 10).toFixed(6);
      }
      if (sourceRoles.metadata.includes(name)) return `metadata-${row % 5}`;
      const column = spectra.indexOf(name);
      return (Math.sin(row / 23 + column / 4) + column * 0.02 + row * 0.0001).toFixed(7);
    });
    lines.push(values.join(","));
  }
  const path = join(folder, "large-nir-2000.csv");
  await writeFile(path, `${lines.join("\n")}\n`, "utf8");
  const imported = await post<{ import_id: string }>(api, `${at}/imports`, {
    paths: [path],
    format_hint: "auto",
  });
  const dataset = await post<{ dataset_id: string }>(
    api,
    `${at}/imports/${imported.import_id}/commit`,
    {
      name: "Large NIR 2000",
      roles: {
        sample_id: sourceRoles.sample_id,
        group_id: sourceRoles.group_id,
        y: sourceRoles.y,
        class_label: sourceRoles.class_label,
        metadata: sourceRoles.metadata,
        spectral_columns: { from: spectra[0], to: spectra[spectra.length - 1] },
        axis_unit: sourceRoles.spectral_columns.axis_unit,
        signal_unit: "absorbance",
      },
      interpolate_to: null,
    },
  );
  return dataset.dataset_id;
}

async function canvasHasInk(plot: ReturnType<Page["getByRole"]>): Promise<boolean> {
  return plot.locator("canvas").evaluateAll((canvases) =>
    canvases.some((element) => {
      const canvas = element as HTMLCanvasElement;
      if (canvas.width === 0 || canvas.height === 0) return false;
      const ctx = canvas.getContext("2d");
      if (ctx === null) return false;
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const colours = new Set<string>();
      for (let i = 0; i < pixels.length; i += 4 * 997) {
        if ((pixels[i + 3] ?? 0) === 0) continue;
        colours.add(
          `${String(pixels[i])},${String(pixels[i + 1])},${String(pixels[i + 2])},${String(pixels[i + 3])}`,
        );
        if (colours.size > 1) return true;
      }
      return false;
    }),
  );
}

async function checkPlot(window: Page, kind: string, title: string) {
  await window.getByLabel("Plot type").selectOption(kind);
  const plot = window.getByRole("img", { name: title, exact: true });
  await expect(plot).toBeVisible({ timeout: 15_000 });
  await expect(plot).toHaveAttribute("data-plot-kind", kind);
  await expect(plot).toHaveAttribute("data-x-label", /\([^)]*\)/);
  await expect(plot).toHaveAttribute("data-y-label", /\([^)]*\)/);
  await expect(plot.locator("canvas").first()).toBeVisible();
  await expect.poll(() => canvasHasInk(plot), { timeout: 10_000 }).toBe(true);
  const summary = await plot.evaluate((element) => {
    const id = element.getAttribute("aria-describedby") ?? "";
    return document.getElementById(id)?.textContent?.trim() ?? "";
  });
  expect(summary.length).toBeGreaterThan(20);
  return plot;
}

async function selectNode(window: Page, id: string, title: string) {
  const collapse = window.getByRole("button", { name: "Collapse drawer" });
  if (await collapse.isVisible()) await collapse.click();
  await nodeOnCanvas(window, id).getByText(title, { exact: true }).click();
  await window.getByRole("tab", { name: "Plots", exact: true }).click();
  await expect(window.getByLabel("Plot type")).toBeVisible({ timeout: 15_000 });
}

test("all exploration plots draw real engine output and 2,000 rows stay responsive", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId: smallDataset, roles } = await importCsv(api, folder);
    const largeDataset = await importLargeDataset(api, at, folder, roles);
    await seedPipeline(
      api,
      at,
      [
        node("nd_large", "data.dataset", { dataset_id: largeDataset }, 40, 80),
        node("nd_pca", "explore.pca", { n_components: 3 }, 340, 40),
        node("nd_corrspectrum", "explore.correlation", { mode: "spectrum" }, 640, 40),
        node("nd_small", "data.dataset", { dataset_id: smallDataset }, 40, 380),
        node("nd_corrsamples", "explore.correlation", { mode: "samples" }, 340, 380),
        node("nd_hierarchical", "explore.hierarchical", {}, 640, 380),
      ],
      [
        edge("nd_large", "spectra", "nd_pca", "spectra"),
        edge("nd_large", "spectra", "nd_corrspectrum", "spectra"),
        edge("nd_small", "spectra", "nd_corrsamples", "spectra"),
        edge("nd_small", "spectra", "nd_hierarchical", "spectra"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    await selectNode(window, "nd_pca", "PCA");
    for (const [kind, title] of [
      ["pca_scores", "PCA scores"],
      ["pca_loadings", "PCA loadings"],
      ["pca_biplot", "PCA biplot"],
      ["pca_variance", "PCA explained variance"],
      ["scatter", "Scatter"],
      ["box_violin", "Box & violin"],
      ["histogram_kde", "Histogram & KDE"],
      ["bar", "Bar"],
      ["heatmap", "Heat map"],
    ] as const) {
      await checkPlot(window, kind, title);
    }

    // Warm caches and the dynamically imported uPlot renderer, then time a real 2,000-point view.
    await checkPlot(window, "scatter", "Scatter");
    const started = Date.now();
    const line = await checkPlot(window, "line", "Line");
    const elapsed = Date.now() - started;
    await expect(line).toHaveAttribute("data-point-count", "2000");
    test
      .info()
      .annotations.push({ type: "2000-row plot switch (ms)", description: String(elapsed) });
    expect(elapsed).toBeLessThan(500);

    await selectNode(window, "nd_corrspectrum", "Correlation");
    await checkPlot(window, "correlation_spectrum", "Correlation spectrum");
    await selectNode(window, "nd_corrsamples", "Correlation");
    await checkPlot(window, "correlation_matrix", "Correlation matrix");
    await selectNode(window, "nd_hierarchical", "Hierarchical clustering");
    await checkPlot(window, "dendrogram", "Dendrogram");
  });
});
