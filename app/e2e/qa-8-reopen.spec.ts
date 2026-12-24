// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/qa-8-reopen.spec.ts — QA.md §9.1 item 8: the app is closed and the project reopened.
// The pipeline comes back unchanged. Results are kept per engine session (DATA_MODEL.md §2.6), so
// the next Run restores them from the project's cache: nothing is computed and they are the same.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

const NODES = ["nd_snv", "nd_pls", "nd_cv"];

interface Output {
  port_id: string;
  result_key: string;
  summary: unknown;
}

/** Result key and summary (shapes, metrics) of every output of the pipeline's blocks. */
async function results(window: Page, at: string, pipelineId: string) {
  const api = await engineApi(window);
  return Promise.all(
    NODES.map(async (id) => {
      const { outputs } = await api<{ outputs: Output[] }>(
        `${at}/pipelines/${pipelineId}/nodes/${id}/outputs`,
      );
      expect(outputs.length, `${id} has outputs`).toBeGreaterThan(0);
      return outputs.map(({ port_id, result_key, summary }) => ({ port_id, result_key, summary }));
    }),
  );
}

async function pipelineFile(folder: string): Promise<string> {
  const dir = join(folder, "pipelines");
  const name = (await readdir(dir)).find((n) => n.endsWith(".vcp.json")) ?? "";
  return readFile(join(dir, name), "utf8");
}

test("a closed and reopened project has the same pipeline and results", async () => {
  await withApp(async (folder, launch) => {
    const first = await launch();
    const api = await engineApi(first.window);
    const { at, datasetId } = await importCsv(api, folder);
    const pipelineId = await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 320),
        node("nd_folds", "validate.repeated_kfold", { k: 5, repeats: 2 }, 320, 260),
        node("nd_pls", "model.pls", { n_components: 3 }, 600, 100, "1.1.0"),
        node("nd_cv", "validate.cv", {}, 880, 100, "1.1.0"),
      ],
      [
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_src", "spectra", "nd_snv", "spectra"),
        edge("nd_snv", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_cv", "model"),
        edge("nd_folds", "folds", "nd_cv", "folds"),
      ],
    );
    await openProject(first.window);
    // Opening upgrades the fold block and Cross-validate to one Validation node (ADR-015).
    await expect(nodeOnCanvas(first.window, "nd_folds")).toHaveCount(0);
    await runAll(first.window, await engineEvents(first.window));
    const before = await results(first.window, at, pipelineId);
    const saved = await pipelineFile(folder);
    await first.app.close();

    const { window } = await launch();
    await openProject(window);
    for (const id of ["nd_src", ...NODES]) {
      await expect(nodeOnCanvas(window, id)).toBeVisible();
    }
    await expect(window.locator(".react-flow__edge")).toHaveCount(3);
    expect(await pipelineFile(folder)).toBe(saved);

    const events = await engineEvents(window);
    const run = await runAll(window, events);
    const computed = run.filter((e) => e.type === "node.state" && e.data["state"] === "running");
    expect(computed).toEqual([]);
    expect(await results(window, at, pipelineId)).toEqual(before);
  });
});
