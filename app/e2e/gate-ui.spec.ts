// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/gate-ui.spec.ts — Phase 4 UI gate fixes (TASKS.md T5.00b; RISKS.md R106, R107) at
// 1280 × 800: a failing block's reason in the Block panel, the Problems tab and the Jobs row, the
// running pill text fits, the Right drawer leaves the zoom buttons clickable, `<html lang>` follows
// the language switch, the Spectra plot has an accessible name and a text summary, and edges are
// announced by block names.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, type ElectronApplication, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { box, inspect } from "./pointer";
import {
  blockPanel,
  clickOpenProject,
  closeBlockPanel,
  closeDrawer,
  openDrawerTab,
  openProjectButton,
  rightDrawer,
  showResults,
  toggleJobs,
} from "./qa";

const APP_DIR = resolve(import.meta.dirname, "..");
const GASOLINE_CSV = join(resolve(APP_DIR, ".."), "testdata", "datasets", "gasoline_nir.csv");

interface PreloadBridge {
  engine(): Promise<{ port: number; token: string }>;
}
interface Roles {
  sample_id: string | null;
  group_id: string | null;
  y: string[];
  class_label: string | null;
  metadata: string[];
  spectral_columns: { from: string; to: string; axis_unit: string | null };
}

/** Six NIR-like spectra, the third flat: SNV cannot scale it (BLOCK_CONSTANT_SPECTRA). */
function flatCsv(): string {
  const axis = Array.from({ length: 11 }, (_, i) => 900 + 2 * i);
  const rows = Array.from({ length: 6 }, (_, r) => {
    const values = axis.map((_, i) => (r === 2 ? 0.5 : 0.1 * r + 0.01 * i * (r + 1)));
    return [String(r + 1), String(80 + r), ...values.map(String)].join(",");
  });
  return [["sample", "octane", ...axis.map(String)].join(","), ...rows].join("\n") + "\n";
}

async function launch(folder: string): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (() =>
      Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  return app;
}

test("failure reason, pill fits at 1280, Right drawer, html lang, Spectra text alternative", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-gate-"));
  const dataDir = await mkdtemp(join(tmpdir(), "vibechem-e2e-gate-data-"));
  const flat = join(dataDir, "flat.csv");
  await writeFile(flat, flatCsv());
  const app = await launch(folder);
  try {
    const window = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800);
    });
    await expect(openProjectButton(window)).toBeVisible({ timeout: 90_000 });
    const conn = await window.evaluate(async () => {
      const bridge = (globalThis as unknown as { vibechem?: PreloadBridge }).vibechem;
      if (bridge === undefined) throw new Error("window.vibechem preload missing");
      return bridge.engine();
    });
    const base = `http://127.0.0.1:${String(conn.port)}/api/v1`;
    const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
      const res = await fetch(`${base}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${conn.token}`,
          "Content-Type": "application/json",
          ...(init.headers ?? {}),
        },
      });
      if (!res.ok) throw new Error(`${path} -> HTTP ${String(res.status)}: ${await res.text()}`);
      return (res.status === 204 ? undefined : await res.json()) as T;
    };
    const post = <T>(path: string, body: unknown) =>
      api<T>(path, { method: "POST", body: JSON.stringify(body) });
    const { project_id } = await post<{ project_id: string }>("/projects", {
      path: folder,
      name: "Gate demo",
    });
    const at = `/projects/${project_id}`;

    const dataset = async (path: string, name: string) => {
      const imp = await post<{ import_id: string; suggested_roles: Roles }>(`${at}/imports`, {
        paths: [path],
        format_hint: "auto",
      });
      const r = imp.suggested_roles;
      const ds = await post<{ dataset_id: string }>(`${at}/imports/${imp.import_id}/commit`, {
        name,
        roles: {
          sample_id: r.sample_id,
          group_id: r.group_id,
          y: r.y,
          class_label: r.class_label,
          metadata: r.metadata,
          spectral_columns: { from: r.spectral_columns.from, to: r.spectral_columns.to },
          axis_unit: r.spectral_columns.axis_unit ?? "nm",
          signal_unit: "absorbance",
        },
        interpolate_to: null,
      });
      return ds.dataset_id;
    };
    const flatId = await dataset(flat, "Flat");
    const gasolineId = await dataset(GASOLINE_CSV, "Gasoline NIR");

    // One pipeline, two branches: flat → SNV (fails), gasoline → long CV.
    const current = await post<{ pipeline_id: string; revision: number }>(`${at}/pipelines`, {
      name: "Pipeline 1",
      template_id: null,
    });
    const pipelineId = current.pipeline_id;
    const node = (node_id: string, block_id: string, params: object, x: number, y: number) => ({
      node_id,
      block_id,
      block_version: "1.0.0",
      params,
      position: { x, y },
      label: null,
    });
    const edge = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
      edge_id: id,
      from_node: from,
      from_port: fromPort,
      to_node: to,
      to_port: toPort,
    });
    await api(`${at}/pipelines/${pipelineId}`, {
      method: "PUT",
      headers: { "If-Match": String(current.revision) },
      body: JSON.stringify({
        ...current,
        format_version: 3,
        nodes: [
          node("nd_flat", "data.dataset", { dataset_id: flatId }, 40, 40),
          node("nd_snv", "preprocess.snv", { ddof: 1 }, 300, 40),
          node("nd_src", "data.dataset", { dataset_id: gasolineId }, 40, 220),
          node("nd_folds", "validate.repeated_kfold", { k: 10, repeats: 50 }, 300, 320),
          {
            ...node("nd_pls", "model.pls", { n_components: 15 }, 300, 200),
            block_version: "1.1.0",
          },
          { ...node("nd_cv", "validate.cv", {}, 560, 260), block_version: "1.1.0" },
        ],
        edges: [
          edge("eg_1", "nd_flat", "spectra", "nd_snv", "spectra"),
          edge("eg_2", "nd_src", "spectra", "nd_folds", "spectra"),
          edge("eg_3", "nd_src", "spectra", "nd_pls", "spectra"),
          edge("eg_4", "nd_pls", "model", "nd_cv", "model"),
          edge("eg_5", "nd_folds", "folds", "nd_cv", "folds"),
        ],
      }),
    });
    // The app opens the project as a user would.
    await post(`${at}/close`, {});
    await clickOpenProject(window);
    const canvas = window.locator(".react-flow");
    await expect(
      canvas.getByRole("group", { name: "Standard normal variate (SNV)", exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
    // R107 (d): edges are announced by the names of their blocks and ports.
    await expect(
      canvas.getByRole("group", {
        name: "Connection from Dataset to Standard normal variate (SNV): Feature [900, 920] → Spectra",
        exact: true,
      }),
    ).toHaveCount(1);
    // Opening turned the fold and CV blocks into one Validation block: a new revision.
    const opened = await api<{ revision: number }>(`${at}/pipelines/${pipelineId}`);
    const run = (targets: string[]) =>
      post<{ run_id: string }>(`${at}/runs`, {
        pipeline_id: pipelineId,
        revision: opened.revision,
        targets,
        mode: "full",
        lane: "manual",
        cores: 1,
        seed: 42,
      });

    // R106 (1): the failed block's reason in its Block panel, the Problems tab and the Jobs row.
    await run(["nd_snv"]);
    const snv = canvas.getByRole("group", {
      name: "Standard normal variate (SNV)",
      exact: true,
    });
    await expect(snv.locator('[data-state="error"]')).toBeVisible({ timeout: 30_000 });
    const reason =
      "Some samples, or the reference, have the same value in every variable, so this step cannot be calculated. Remove those samples, or check the import.";
    // The title: the glyph in the middle is the Run button.
    await inspect(window, snv.getByText("SNV"), blockPanel(window));
    // The live preview repeats the reason under the block's own message once it has run.
    await expect(blockPanel(window).getByRole("alert").first()).toHaveText(reason);
    await closeBlockPanel(window);
    const problems = await openDrawerTab(window, "Problems");
    await expect(
      problems.getByRole("button", { name: "Error Standard normal variate (SNV)" }),
    ).toContainText(reason);
    const jobs = await toggleJobs(window);
    await expect(jobs.getByTestId("job-error").first()).toHaveText(reason);
    await toggleJobs(window);
    await expect(jobs).toHaveCount(0);

    // R106 (4): the open Right drawer leaves the zoom buttons and the minimap free.
    await expect(problems).toBeVisible();
    await window.getByRole("button", { name: "Zoom in" }).click({ timeout: 5_000 });
    const minimap = canvas.locator(".react-flow__minimap");
    const [drawer, map] = [await box(rightDrawer(window)), await box(minimap)];
    // The drawer floats over the canvas, above the minimap in the corner under it.
    expect(drawer.y + drawer.height).toBeLessThanOrEqual(map.y + 1);
    await closeDrawer(window);

    // R106 (3): the running pill text fits at 1280 px.
    const started = await run(["nd_cv"]);
    try {
      const pill = window.getByTestId("progress-pill");
      await expect(pill).toContainText("Running", { timeout: 30_000 });
      const fits = await pill
        .locator("span.truncate")
        .evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(fits).toBe(true);
    } finally {
      await api(`${at}/runs/${started.run_id}`, { method: "DELETE" }).catch(() => undefined);
    }

    // R107 (b): the spectra of the gasoline dataset have a text summary in the Results tab.
    const results = await showResults(window, "nd_src");
    await expect(results.getByText(/^60 samples, Index.*Absorbance/)).toBeVisible({
      timeout: 30_000,
    });

    // R107 (a), R106 (9): the language switch sets <html lang>.
    await window.getByRole("button", { name: "Settings" }).click();
    await window.getByLabel("Language").selectOption("ja");
    await expect(window.locator("html")).toHaveAttribute("lang", "ja");
    await window.getByLabel("言語").selectOption("en");
    await expect(window.locator("html")).toHaveAttribute("lang", "en");
  } finally {
    await app.close();
  }
});
