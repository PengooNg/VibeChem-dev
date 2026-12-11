// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/validation.spec.ts — T5.05c: a run with a missing wire says which block lacks which input
// (BUG #174); after the wire is drawn, the Inspector of the nested cross-validation shows the
// metrics the engine returned.
import { expect, test } from "@playwright/test";

import { drawEdge, inspect } from "./pointer";
import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

interface Outputs {
  outputs: { summary: { metrics: Record<string, number> } }[];
}

test("a missing wire is named, then the validation metrics are shown", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    // The k-fold CV block's input is left unconnected.
    const pipelineId = await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_folds", "validate.kfold", { k: 5 }, 320, 300),
        node("nd_pls", "model.pls", { n_components: 8 }, 320, 80, "1.1.0"),
        node("nd_ncv", "validate.nested_cv", {}, 640, 180),
      ],
      [
        edge("nd_src", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_ncv", "model"),
        edge("nd_folds", "folds", "nd_ncv", "folds"),
      ],
    );
    // Auto-run would start its own run when the wire is drawn.
    await window.getByRole("button", { name: "Auto-run light blocks: on" }).click();
    await openProject(window);

    await window.getByRole("button", { name: "Run", exact: true }).click();
    await expect(window.getByRole("alert")).toContainText(
      "Cannot run. k-fold CV: the input “spectra” is not connected.",
    );

    await window.getByRole("alert").getByRole("button", { name: "Dismiss" }).click();
    const handle = (id: string, side: "source" | "target") =>
      nodeOnCanvas(window, id).locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    await drawEdge(window, handle("nd_src", "source"), handle("nd_folds", "target"));
    await expect(window.locator(".react-flow__edge")).toHaveCount(4);
    await runAll(window, await engineEvents(window));

    const dock = window.getByRole("complementary", { name: "Inspector" });
    await inspect(
      window,
      nodeOnCanvas(window, "nd_ncv").getByText("Nested cross-validation"),
      dock.getByText("Prediction error (RMSECV)"),
    );
    // The project is open again under the same id, so the API gives the numbers to compare with.
    const { outputs } = await (
      await engineApi(window)
    )<Outputs>(`${at}/pipelines/${pipelineId}/nodes/nd_ncv/outputs`);
    const metrics = outputs[0]?.summary.metrics ?? {};
    const shown = async (label: string) =>
      Number(
        (await dock.locator("dt", { hasText: label }).locator("+ dd").innerText()).replace(
          "−",
          "-",
        ),
      );
    for (const [label, name] of [
      ["Prediction error (RMSECV)", "rmsecv"],
      ["R² (cross-validation)", "r2cv"],
    ] as const) {
      expect(await shown(label)).toBe(Number(metrics[name]?.toPrecision(3)));
    }
  });
});
