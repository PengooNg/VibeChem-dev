// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/project.spec.ts — the canvas autosaves into a new project and reloads unchanged after a
// restart (TASKS.md T4.06b; New / Open project: Decision by Quan, 2026-12-05, A).
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, type ElectronApplication, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { drawEdge, roomy } from "./pointer";
import { clickNewProject, clickOpenProject } from "./qa";

const APP_DIR = resolve(import.meta.dirname, "..");

async function launch(folder: string): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  // The native folder dialog cannot be driven: it answers `folder`.
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (() =>
      Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  return app;
}

/** The saved pipeline file of the project (DATA_MODEL.md §6.3), or null before the first save. */
async function pipelineFile(folder: string): Promise<string | null> {
  const dir = join(folder, "pipelines");
  const names = await readdir(dir).catch(() => []);
  const name = names.find((n) => n.endsWith(".vcp.json"));
  return name === undefined ? null : readFile(join(dir, name), "utf8");
}

test("the canvas is saved into a new project and reloads unchanged after a restart", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-"));
  let saved: string;

  const first = await launch(folder);
  try {
    const window = await roomy(first);
    const library = window.getByRole("complementary", { name: "Nodes" });
    await library
      .getByRole("button", { name: "Savitzky–Golay", exact: true })
      .first()
      .press("Enter", {
        timeout: 90_000,
      });
    await library
      .getByRole("button", { name: "Partial least squares (PLS)", exact: true })
      .first()
      .press("Enter");
    const canvas = window.locator(".react-flow");
    const port = (block: string, side: "source" | "target") =>
      canvas
        .getByRole("group", { name: block, exact: true })
        .locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(0);
    await drawEdge(
      window,
      port("Savitzky–Golay", "source"),
      port("Partial least squares (PLS)", "target"),
    );
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(1);

    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved");
    await expect.poll(async () => (await pipelineFile(folder)) ?? "").toContain('"eg_');
    saved = (await pipelineFile(folder)) ?? "";
    const doc = JSON.parse(saved) as { nodes: { block_id: string }[]; edges: unknown[] };
    expect(doc.nodes.map((n) => n.block_id)).toEqual(["preprocess.savgol", "model.pls"]);
    expect(doc.edges).toHaveLength(1);
  } finally {
    await first.close();
  }

  const second = await launch(folder);
  try {
    const window = await roomy(second);
    await clickOpenProject(window, { timeout: 90_000 });
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved");
    const canvas = window.locator(".react-flow");
    await expect(canvas.getByRole("group", { name: "Savitzky–Golay", exact: true })).toBeVisible();
    await expect(
      canvas.getByRole("group", { name: "Partial least squares (PLS)", exact: true }),
    ).toBeVisible();
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(1);
    // Loading changed nothing, so nothing was written back (an autosave would bump the revision).
    await window.waitForTimeout(1500);
    expect(await pipelineFile(folder)).toBe(saved);
  } finally {
    await second.close();
  }
});
