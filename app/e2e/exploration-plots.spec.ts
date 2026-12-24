// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/exploration-plots.spec.ts — T6.11a cp4, on the Stage 8 UI: exploration results of real
// engine runs drawn by plot blocks in the Right drawer, plus a timed 2,000-row render switch. No view
// draws a dendrogram since the bottom drawer went: its table is checked instead.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  engineEvents,
  expectDrawnChart,
  nodeOnCanvas,
  openProject,
  runAll,
  showResults,
  withApp,
} from "./qa";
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

/** The chart of one plot block, in the Results tab. */
async function plotOf(window: Page, id: string, kind: string) {
  const results = await showResults(window, id);
  return expectDrawnChart(results, kind);
}

/** Plot blocks of `source`'s output `port`, one row of the canvas each. */
const plots = (
  source: string,
  port: string,
  input: string,
  x: number,
  blocks: [id: string, blockId: string, params: object][],
) => ({
  nodes: blocks.map(([id, blockId, params], row) => node(id, blockId, params, x, 40 + row * 140)),
  edges: blocks.map(([id]) => ({
    ...edge(source, port, id, input),
    edge_id: `eg_${id.slice(3)}`,
  })),
});

test("exploration plots draw real engine output and 2,000 rows stay responsive", async () => {
  test.setTimeout(300_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId: smallDataset, roles } = await importCsv(api, folder);
    const largeDataset = await importLargeDataset(api, at, folder, roles);
    const scores = plots("nd_pca", "scores", "table", 700, [
      ["nd_scores", "plot.scatter", { preset: "pca_scores" }],
      ["nd_line", "plot.line", { x: "pc_1", y: "pc_2" }],
      ["nd_box", "plot.box", { value: "pc_1" }],
      ["nd_violin", "plot.violin", { value: "pc_1" }],
      ["nd_histogram", "plot.distribution", { value: "pc_1", curve: "kde" }],
      ["nd_bar", "plot.bar", { value: "pc_1" }],
      ["nd_heat", "plot.heatmap", {}],
    ]);
    const others = [
      plots("nd_pca", "model", "model", 920, [
        ["nd_loadings", "plot.line", { preset: "loadings" }],
      ]),
      plots("nd_large", "spectra", "spectra", 1140, [["nd_biplot", "plot.linear_projection", {}]]),
      plots("nd_corrspectrum", "correlation", "table", 1360, [
        ["nd_corrline", "plot.line", { x: "wavelength", y: "r_octane" }],
      ]),
      plots("nd_corrsamples", "correlation", "table", 1580, [["nd_corrmap", "plot.heatmap", {}]]),
    ];
    await seedPipeline(
      api,
      at,
      [
        node("nd_large", "data.dataset", { dataset_id: largeDataset }, 40, 40),
        node("nd_pca", "explore.pca", { n_components: 3 }, 260, 40),
        node("nd_corrspectrum", "explore.correlation", { mode: "spectrum" }, 480, 40),
        node("nd_small", "data.dataset", { dataset_id: smallDataset }, 40, 210),
        node("nd_corrsamples", "explore.correlation", { mode: "samples" }, 260, 210),
        node("nd_hierarchical", "explore.hierarchical", {}, 480, 210),
        ...scores.nodes,
        ...others.flatMap((group) => group.nodes),
      ],
      [
        edge("nd_large", "spectra", "nd_pca", "spectra"),
        edge("nd_large", "spectra", "nd_corrspectrum", "spectra"),
        edge("nd_small", "spectra", "nd_corrsamples", "spectra"),
        edge("nd_small", "spectra", "nd_hierarchical", "spectra"),
        ...scores.edges,
        ...others.flatMap((group) => group.edges),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // PCA: explained variance on the block itself, the rest through plot blocks.
    const pca = await showResults(window, "nd_pca");
    // A scree plot: a bar for every component of the 12 variables, not only the 3 kept.
    await expect(pca.locator('figure[data-plot="bar"] rect[data-bar]')).toHaveCount(12, {
      timeout: 30_000,
    });
    for (const [id, kind] of [
      ["nd_loadings", "line"],
      ["nd_biplot", "pca_biplot"],
      ["nd_box", "box_violin"],
      ["nd_violin", "box_violin"],
      ["nd_histogram", "histogram_kde"],
      ["nd_bar", "bar"],
      ["nd_heat", "heatmap"],
    ] as const) {
      await plotOf(window, id, kind);
    }

    // Warm caches and the dynamically imported uPlot renderer, then time a real 2,000-point view.
    await plotOf(window, "nd_line", "line");
    await expect(await plotOf(window, "nd_scores", "scatter")).toHaveAttribute(
      "data-point-count",
      "2000",
    );
    const lineNode = nodeOnCanvas(window, "nd_line");
    await lineNode.focus();
    const started = Date.now();
    await window.keyboard.press("Space");
    const line = await expectDrawnChart(
      window.getByRole("complementary", { name: "Data and results" }),
      "line",
    );
    await expect(line).toHaveAttribute("data-point-count", "2000");
    const elapsed = Date.now() - started;
    test
      .info()
      .annotations.push({ type: "2000-row plot switch (ms)", description: String(elapsed) });
    expect(elapsed).toBeLessThan(500);

    await plotOf(window, "nd_corrline", "line");
    await plotOf(window, "nd_corrmap", "heatmap");
    // 60 spectra are joined in 59 steps.
    const tree = await showResults(window, "nd_hierarchical");
    const dendrogram = tree.getByRole("group", { name: "dendrogram", exact: true });
    await expect(dendrogram.getByRole("region", { name: "Table" })).toBeVisible();
    await expect(dendrogram.locator("tbody tr").first()).toBeVisible();
  });
});
