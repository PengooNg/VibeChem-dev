// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/diagnostic-plots.spec.ts — T6.10b cp4, on the Stage 8 UI: diagnostics of real engine runs
// in the Right drawer's Results tab, drawn there or by plot blocks. No view draws the influence,
// selection-stability, permutation, outer-fold, confusion-matrix or ROC plot since the bottom drawer
// went, so for those the test checks the data the engine stored.
import { join, resolve } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";
import { tableFromIPC } from "apache-arrow";

import { engineEvents, expectDrawnChart, openProject, runAll, showResults, withApp } from "./qa";
import { type Api, edge, engineApi, importCsv, node, post, seedPipeline } from "./seed";

const OLIVE_CSV = join(
  resolve(import.meta.dirname, "..", ".."),
  "testdata",
  "datasets",
  "olive_oil_ftir.csv",
);

interface Stored {
  port_id: string;
  result_key: string;
  summary: {
    confusion?: { classes: string[]; matrix: number[][] };
    cv_curve?: { lv?: number[] } | null;
    outer?: unknown[] | null;
    selections?: { selected: number[] }[] | null;
    permutation?: { n_permutations: number; p_value: number | null } | null;
  };
}

/** The stored `results` output of a block. */
async function storedResults(api: Api, at: string, pipelineId: string, nodeId: string) {
  const { outputs } = await api<{ outputs: Stored[] }>(
    `${at}/pipelines/${pipelineId}/nodes/${nodeId}/outputs`,
  );
  const found = outputs.find((output) => output.port_id === "results");
  if (found === undefined) throw new Error(`${nodeId} stored no results`);
  return found;
}

/** One Arrow preview of a stored result, which the JSON helper of `seed.ts` cannot read. */
async function preview(window: Page, at: string, resultKey: string, view: "scatter" | "curve") {
  const { port, token } = await window.evaluate(() =>
    (
      globalThis as unknown as { vibechem: { engine(): Promise<{ port: number; token: string }> } }
    ).vibechem.engine(),
  );
  const response = await fetch(
    `http://127.0.0.1:${String(port)}/api/v1${at}/results/${resultKey}/preview?view=${view}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.status).toBe(200);
  return tableFromIPC(new Uint8Array(await response.arrayBuffer()));
}

/** The numbers of the `results` output; a CV block's `model` output has its own. */
const keyNumbers = (tab: Locator) =>
  tab.getByRole("group", { name: "Results", exact: true }).getByLabel("Key numbers", {
    exact: true,
  });

/** The Results tab's predicted-against-measured plot of a regression result. */
async function expectPredictions(results: Locator) {
  await expect(keyNumbers(results)).toBeVisible({ timeout: 30_000 });
  const scatter = results.locator('figure[data-plot="scatter"]');
  await expect(scatter.getByRole("img", { name: /points\./ })).toBeVisible();
  await expect(scatter.locator("path[data-group]").first()).toHaveAttribute("d", /^M/);
}

/** The chart of one plot block, in the Results tab. */
async function plotOf(window: Page, id: string, kind: string): Promise<Locator> {
  const results = await showResults(window, id);
  return expectDrawnChart(results, kind);
}

const points = async (plot: Locator) => Number(await plot.getAttribute("data-point-count"));

test("regression diagnostics come from real engine output", async () => {
  test.setTimeout(300_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    const pipelineId = await seedPipeline(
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
        node("nd_curve", "plot.line", { preset: "rmsecv_vs_lv" }, 1020, 240),
        node("nd_coef", "plot.bar", { preset: "coefficients" }, 500, 360),
        node("nd_vip", "plot.bar", { preset: "vip" }, 500, 500),
        node("nd_load", "plot.line", { preset: "loadings" }, 500, 640),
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
        edge("nd_cv", "results", "nd_curve", "results"),
        edge("nd_pls", "model", "nd_coef", "model"),
        edge("nd_pls", "model", "nd_vip", "model"),
        edge("nd_pls", "model", "nd_load", "model"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Selecting a completed validation node and pressing Shift+F fits it at near zoom (100–125 %).
    const cvNode = window.locator('.react-flow__node[data-id="nd_cv"]');
    await cvNode.focus();
    await window.keyboard.press("Space");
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

    await expectPredictions(await showResults(window, "nd_cv"));
    // RMSECV against latent variables.
    const curve = await plotOf(window, "nd_curve", "line");
    await expect(curve).toHaveAttribute("data-x-label", /lv/i);
    expect(await points(curve)).toBeGreaterThan(1);

    // PLS model spectra: coefficients, VIP and the four loadings, over the same variables.
    const variables = await points(await plotOf(window, "nd_coef", "bar"));
    expect(variables).toBeGreaterThan(0);
    const vip = await plotOf(window, "nd_vip", "bar");
    await expect(vip).toHaveAttribute("data-y-label", /vip/i);
    await expect(vip).toHaveAttribute("data-point-count", String(variables));
    const loadings = await plotOf(window, "nd_load", "line");
    await expect(loadings).toHaveAttribute("data-point-count", String(4 * variables));

    // Nested CV: three outer folds, the influence data (leverage, T², Q) and the selections.
    await expectPredictions(await showResults(window, "nd_ncv"));
    const nested = await storedResults(api, at, pipelineId, "nd_ncv");
    expect(nested.summary.outer).toHaveLength(3);
    expect(nested.summary.selections?.length).toBeGreaterThan(0);
    expect(nested.summary.selections?.[0]?.selected.length).toBeGreaterThan(0);
    const influence = await preview(window, at, nested.result_key, "scatter");
    expect(influence.numRows).toBeGreaterThan(0);
    expect(influence.schema.fields.map((field) => field.name)).toEqual(
      expect.arrayContaining(["leverage", "t2", "q"]),
    );

    // Permutation test on the regression model.
    await expect(keyNumbers(await showResults(window, "nd_perm"))).toBeVisible();
    const { summary } = await storedResults(api, at, pipelineId, "nd_perm");
    expect(summary.permutation?.n_permutations).toBe(5);
    expect(summary.permutation?.p_value).toBeGreaterThan(0);
    expect(summary.permutation?.p_value).toBeLessThanOrEqual(1);
  });
});

test("PLS-DA cross-validation stores a confusion matrix and ROC curves", async () => {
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
    const pipelineId = await seedPipeline(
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

    await expect(keyNumbers(await showResults(window, "nd_cv"))).toBeVisible({ timeout: 30_000 });
    const stored = await storedResults(api, at, pipelineId, "nd_cv");
    expect(stored.summary.confusion?.classes).toHaveLength(4);
    const counts = stored.summary.confusion?.matrix.flat() ?? [];
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(120);
    const roc = await preview(window, at, stored.result_key, "curve");
    const classes = Array.from(roc.getChild("class") ?? [], String);
    expect(new Set(classes).size).toBe(4);
    const auc = JSON.parse(roc.schema.metadata.get("auc") ?? "{}") as Record<string, number>;
    expect(Object.keys(auc)).toHaveLength(4);
  });
});
