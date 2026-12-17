// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/diagnostic-plots.spec.ts — T6.10b cp4: all seven diagnostic plots and the near-zoom
// canvas peek sparkline open from real stored engine output in the Electron bottom drawer.
import { join, resolve } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, post, seedPipeline } from "./seed";

const OLIVE_CSV = join(
  resolve(import.meta.dirname, "..", ".."),
  "testdata",
  "datasets",
  "olive_oil_ftir.csv",
);

async function canvasHasInk(plot: Locator): Promise<boolean> {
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

async function describedText(plot: Locator): Promise<string> {
  return plot.evaluate((element) => {
    const id = element.getAttribute("aria-describedby") ?? "";
    return document.getElementById(id)?.textContent?.trim() ?? "";
  });
}

async function checkPlot(window: Page, kind: string, title: string): Promise<Locator> {
  await window.getByLabel("Plot type").selectOption(kind);
  const plot = window.getByRole("img", { name: title, exact: true });
  await expect(plot).toBeVisible({ timeout: 15_000 });
  await expect(plot).toHaveAttribute("data-plot-kind", kind);
  await expect(plot.locator("canvas").first()).toBeVisible();
  await expect.poll(() => canvasHasInk(plot), { timeout: 10_000 }).toBe(true);
  const summary = await describedText(plot);
  expect(summary.length).toBeGreaterThan(20);
  return plot;
}

async function selectNode(window: Page, id: string) {
  const nodeEl = nodeOnCanvas(window, id);
  await expect(nodeEl).toBeVisible({ timeout: 15_000 });
  await nodeEl.focus();
  await window.keyboard.press("Enter");
  await expect(nodeEl).toHaveClass(/selected/, { timeout: 10_000 });
  await window.getByRole("tab", { name: "Plots", exact: true }).click();
  await expect(window.getByLabel("Plot type")).toBeVisible({ timeout: 15_000 });
}

test("all seven diagnostic plots open from real engine output with peek sparkline", async () => {
  test.setTimeout(300_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 160),
        node(
          "nd_sel",
          "select.vip",
          { n_components: 2, n_components_mode: "fixed", threshold: 0.8 },
          260,
          160,
        ),
        node("nd_folds", "validate.kfold", { k: 3 }, 260, 360),
        node(
          "nd_pls",
          "model.pls",
          { n_components: 4, n_components_mode: "fixed" },
          500,
          160,
          "1.1.0",
        ),
        node(
          "nd_ncv",
          "validate.nested_cv",
          {
            inner_folds: { block_id: "validate.kfold", params: { k: 2 } },
            search_space: [[null, { block_id: "preprocess.snv", params: {} }]],
            n_jobs: 1,
          },
          760,
          40,
        ),
        node("nd_cv", "validate.cv", {}, 760, 240, "1.1.0"),
        node("nd_perm", "validate.permutation", { n_permutations: 5, seed: 0 }, 760, 440),
      ],
      [
        edge("nd_src", "spectra", "nd_sel", "spectra"),
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_sel", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_ncv", "model"),
        edge("nd_folds", "folds", "nd_ncv", "folds"),
        edge("nd_pls", "model", "nd_cv", "model"),
        edge("nd_folds", "folds", "nd_cv", "folds"),
        edge("nd_pls", "model", "nd_perm", "model"),
        edge("nd_folds", "folds", "nd_perm", "folds"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Near-zoom peek sparkline on a completed validation node. Selecting the node and pressing
    // Shift+F fits that node at the near-zoom cap (100–125 %).
    const cvNode = nodeOnCanvas(window, "nd_cv");
    await expect(cvNode).toBeVisible({ timeout: 15_000 });
    await cvNode.focus();
    await window.keyboard.press("Enter");
    await expect(cvNode).toHaveClass(/selected/, { timeout: 10_000 });
    await window.keyboard.press("Shift+F");
    const viewport = window.locator(".react-flow__viewport");
    await expect
      .poll(async () => {
        const transform = await viewport.evaluate((el) => (el as HTMLElement).style.transform);
        const match = /scale\(([^)]+)\)/.exec(transform);
        return match === null ? 0 : Number(match[1]);
      })
      .toBeGreaterThanOrEqual(0.875);
    const sparkline = cvNode.getByRole("img", {
      name: "Cross-validation curve sparkline",
      exact: true,
    });
    await expect(sparkline).toBeVisible({ timeout: 15_000 });

    // Nested CV: outer-fold CV curve, both influence views, and selection stability.
    await selectNode(window, "nd_ncv");
    const outer = await checkPlot(window, "cv_curve", "CV curve");
    await expect(outer).toHaveAttribute("data-x-label", /Outer fold/);
    expect(await describedText(outer)).toContain("outer folds");

    const leverage = await checkPlot(window, "influence", "Influence");
    await expect(leverage).toHaveAttribute("data-y-label", /Residual/);
    expect(await describedText(leverage)).toContain("leverage vs residual");
    await window.getByLabel("Influence view").selectOption("t2_q");
    await expect(leverage).toHaveAttribute("data-y-label", /Q residual/);
    await expect.poll(() => describedText(leverage)).toContain("T² vs Q");
    await expect(leverage.locator("canvas").first()).toBeVisible();
    await expect.poll(() => canvasHasInk(leverage), { timeout: 10_000 }).toBe(true);

    const stability = await checkPlot(window, "selection_stability", "Selection stability");
    expect(await describedText(stability)).toContain("unique variables selected");
    expect(Number(await stability.getAttribute("data-point-count"))).toBeGreaterThan(0);

    // Plain CV: RMSECV against latent variables.
    await selectNode(window, "nd_cv");
    const cv = await checkPlot(window, "cv_curve", "CV curve");
    await expect(cv).toHaveAttribute("data-x-label", /Latent variables/);
    expect(await describedText(cv)).toContain("latent-variable points");
    expect(Number(await cv.getAttribute("data-point-count"))).toBeGreaterThan(1);

    // PLS model spectra: coefficients, VIP and loadings.
    await selectNode(window, "nd_pls");
    await window.getByLabel("Plot type").selectOption("model_spectra");
    const spectra = window.getByRole("img", { name: "Model spectra", exact: true });
    await expect(spectra).toBeVisible({ timeout: 15_000 });
    const series = window.getByLabel("Series");
    for (const [option, yLabel, summaryPart] of [
      ["coefficients", /Regression coefficient/, "Regression coefficient"],
      ["vip", /VIP score/, "dashed line marks VIP = 1"],
      ["loadings", /Loading 1/, "Loading 1"],
    ] as const) {
      await series.selectOption(option);
      await expect(spectra).toHaveAttribute("data-plot-kind", "model_spectra");
      await expect(spectra).toHaveAttribute("data-y-label", yLabel);
      await expect.poll(() => describedText(spectra)).toContain(summaryPart);
      await expect(spectra.locator("canvas").first()).toBeVisible();
      await expect.poll(() => canvasHasInk(spectra), { timeout: 10_000 }).toBe(true);
      const summary = await describedText(spectra);
      expect(summary.length).toBeGreaterThan(20);
      expect(Number(await spectra.getAttribute("data-point-count"))).toBeGreaterThan(0);
    }

    // Permutation test on the regression model.
    await selectNode(window, "nd_perm");
    const permutation = await checkPlot(window, "permutation", "Permutation test");
    const permutationSummary = await describedText(permutation);
    expect(permutationSummary).toContain("5 permutations");
    expect(permutationSummary).toContain("p =");
  });
});

test("confusion matrix and ROC curve open for PLS-DA cross-validation", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { project_id } = await post<{ project_id: string }>(api, "/projects", {
      path: folder,
      name: "Olive oil PLS-DA",
    });
    const at = `/projects/${project_id}`;
    const imported = await post<{ import_id: string }>(api, `${at}/imports`, {
      paths: [OLIVE_CSV],
      format_hint: "auto",
    });
    const committed = await post<{ dataset_id: string }>(
      api,
      `${at}/imports/${imported.import_id}/commit`,
      {
        name: "Olive oil FTIR",
        roles: {
          sample_id: "sample",
          group_id: "oil",
          y: [],
          class_label: "country",
          metadata: [],
          spectral_columns: { from: "798.892", to: "1896.8085" },
          axis_unit: "cm-1",
          signal_unit: "absorbance",
        },
        interpolate_to: null,
      },
    );
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: committed.dataset_id }, 40, 140),
        node("nd_folds", "validate.kfold", { k: 3 }, 300, 320),
        node("nd_plsda", "model.plsda", { n_components: 3, n_components_mode: "fixed" }, 300, 140),
        node("nd_cv", "validate.cv", {}, 580, 220, "1.1.0"),
      ],
      [
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_src", "spectra", "nd_plsda", "spectra"),
        edge("nd_plsda", "model", "nd_cv", "model"),
        edge("nd_folds", "folds", "nd_cv", "folds"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    await selectNode(window, "nd_cv");
    const confusion = await checkPlot(window, "confusion_matrix", "Confusion matrix");
    const confusionSummary = await describedText(confusion);
    expect(confusionSummary).toContain("4 classes");
    expect(confusionSummary).toContain("120 samples");
    expect(confusionSummary).toContain("Overall accuracy");

    const roc = await checkPlot(window, "roc_curve", "ROC curve");
    const rocSummary = await describedText(roc);
    expect(rocSummary).toContain("4 classes");
    expect(rocSummary).toContain("AUC");
  });
});
