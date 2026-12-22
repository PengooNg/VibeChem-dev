// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/guided.spec.ts — T6.16: Guided mode on grouped olive-oil FTIR data: switch with the
// keyboard, start from the Classification: PLS-DA template card, see the replicate warning, run
// with Ctrl+Enter, and check that Canvas -> Guided -> Canvas leaves the saved pipeline identical.
import { join, resolve } from "node:path";

import { expect, test } from "@playwright/test";

import { engineEvents, openProject, withApp } from "./qa";
import { engineApi, post, type Api } from "./seed";

const OLIVE_CSV = join(
  resolve(import.meta.dirname, "..", ".."),
  "testdata",
  "datasets",
  "olive_oil_ftir.csv",
);

/** Import the grouped olive-oil FTIR CSV (`country` has 4 groups) and return the project id. */
async function importOliveOil(api: Api, folder: string): Promise<{ projectId: string }> {
  const { project_id } = await post<{ project_id: string }>(api, "/projects", {
    path: folder,
    name: "Guided demo",
  });
  const at = `/projects/${project_id}`;
  const imp = await post<{ import_id: string }>(api, `${at}/imports`, {
    paths: [OLIVE_CSV],
    format_hint: "auto",
  });
  await post<{ dataset_id: string }>(api, `${at}/imports/${imp.import_id}/commit`, {
    name: "Olive oil FTIR",
    roles: {
      sample_id: "sample",
      group_id: "country",
      y: [],
      class_label: "oil",
      metadata: [],
      spectral_columns: { from: "798.892", to: "1896.8085" },
      axis_unit: "cm-1",
      signal_unit: "absorbance",
    },
    interpolate_to: null,
  });
  return { projectId: project_id };
}

test("guided mode: keyboard template, replicate warning, Ctrl+Enter run, unchanged saved pipeline", async () => {
  // Stage 3.3 took the Canvas | Guided switch out of the top bar and no menu item or shortcut
  // replaces it yet, so no user can reach GuidedView. Stage 4.4 brings an entry back: point
  // `guidedButton` and `canvasButton` at it and drop this line.
  test.skip(true, "Guided mode has no entry in the UI until Stage 4.4");
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { projectId } = await importOliveOil(api, folder);
    await openProject(window);
    const tabs = window.getByRole("tablist", { name: "Pipelines" });
    await expect(tabs.getByRole("tab")).toHaveCount(1, { timeout: 15_000 });

    // Switch to Guided with the keyboard: focus the "Guided" button and press Enter.
    const guidedButton = window.getByRole("button", { name: "Guided", exact: true });
    const canvasButton = window.getByRole("button", { name: "Canvas", exact: true });
    await expect(guidedButton).toBeVisible({ timeout: 15_000 });
    await guidedButton.focus();
    await window.keyboard.press("Enter");
    await expect(guidedButton).toHaveAttribute("aria-pressed", "true");

    // On the empty pipeline pick the Classification: PLS-DA template card with the keyboard.
    const card = window.getByRole("button", { name: "Classification: PLS-DA", exact: true });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.focus();
    await window.keyboard.press("Enter");

    const steps = window.getByRole("list", { name: "Steps" });
    await expect(steps).toBeVisible({ timeout: 15_000 });
    await expect(steps.getByRole("button")).toHaveCount(5, { timeout: 15_000 });
    // The grouped dataset feeds validate.kfold: Guided mode warns about random row splits.
    await expect(window.getByText(/Replicates detected: 4 groups in the data/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(window.getByText(/Use Group k-fold so replicates stay together/)).toBeVisible();

    // Ctrl+Enter runs the whole pipeline (the hidden canvas keeps its window shortcut).
    const events = await engineEvents(window);
    const before = (await events()).length;
    await window.keyboard.press("Control+Enter");
    const mine = async () => (await events()).slice(before);
    await expect
      .poll(async () => (await mine()).find((e) => e.type === "run.finished")?.data["status"], {
        timeout: 120_000,
      })
      .toBe("succeeded");
    const buttons = steps.getByRole("button");
    for (let i = 0; i < 5; i += 1) {
      await expect(buttons.nth(i)).toContainText("Done", { timeout: 15_000 });
    }

    // Saved pipeline identity across Canvas -> Guided -> Canvas, with the 500 ms autosave settled.
    const { pipelines } = await api<{ pipelines: { pipeline_id: string }[] }>(
      `/projects/${projectId}/pipelines`,
    );
    const pipelineId = pipelines[0]?.pipeline_id;
    if (pipelineId === undefined) throw new Error("no pipeline in the open project");
    const stored = () =>
      api<Record<string, unknown>>(`/projects/${projectId}/pipelines/${pipelineId}`);

    await canvasButton.click();
    await expect(canvasButton).toHaveAttribute("aria-pressed", "true");
    await window.waitForTimeout(700);
    const beforeSwitch = await stored();

    await guidedButton.click();
    await expect(guidedButton).toHaveAttribute("aria-pressed", "true");
    await expect(steps).toBeVisible({ timeout: 15_000 });
    await canvasButton.click();
    await expect(canvasButton).toHaveAttribute("aria-pressed", "true");
    await window.waitForTimeout(700);
    const afterSwitch = await stored();

    expect(afterSwitch).toEqual(beforeSwitch);
    expect(afterSwitch["revision"]).toBe(beforeSwitch["revision"]);
  });
});
