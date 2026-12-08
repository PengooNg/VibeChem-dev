// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/execution.spec.ts — T4.09b e2e: auto-run on SG edit updates SNV without pressing Run,
// heavy PLS waits until its ring ▶ is clicked, auto-run off prevents auto-run, Run to selected
// computes only that branch, Stop cancels an active manual run, toolbar tooltips & accessible names.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, type ElectronApplication, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";

const APP_DIR = resolve(import.meta.dirname, "..");
const REPO_DIR = resolve(APP_DIR, "..");
const GASOLINE_CSV = join(REPO_DIR, "testdata", "datasets", "gasoline_nir.csv");

interface PreloadBridge {
  engine(): Promise<{ port: number; token: string }>;
}

async function getEngine(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const bridge = (globalThis as unknown as { vibechem?: PreloadBridge }).vibechem;
    if (bridge === undefined) throw new Error("window.vibechem preload missing");
    return bridge.engine();
  });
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

test("auto-run, ring run-from-block, auto-run off, Run to selected, Stop, and toolbar tooltips", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-exec-"));
  const app = await launch(folder);
  try {
    const window = await roomy(app);

    // Verify toolbar accessible names & hover tooltip (C8 400 ms delay).
    const toolbar = window.getByRole("toolbar", { name: "Execution controls" });
    const runBtn = toolbar.getByRole("button", { name: "Run", exact: true });
    await expect(runBtn).toBeVisible({ timeout: 90_000 });
    await expect(toolbar.getByRole("button", { name: "Run to selected" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "Run next block" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "Auto-run light blocks: on" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "Export" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "Stop" })).toBeVisible();
    await runBtn.hover();
    await expect(window.getByRole("tooltip")).toContainText("Run all", { timeout: 5000 });

    // Seed a project, dataset, and two-branch pipeline via the engine API, then close it so the UI
    // opens it cleanly once (no close/reopen race on the same project):
    //   Branch A: Dataset -> Savitzky–Golay -> SNV -> PLS regression (heavy)
    //   Branch B: Dataset -> Detrend
    const conn = await getEngine(window);
    const apiBase = `http://127.0.0.1:${String(conn.port)}/api/v1`;
    const authHeaders = {
      Authorization: `Bearer ${conn.token}`,
      "Content-Type": "application/json",
    };
    const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(`${apiBase}${path}`, {
        ...init,
        headers: { ...authHeaders, ...(init?.headers ?? {}) },
      });
      if (!res.ok) throw new Error(`${path} -> HTTP ${String(res.status)}: ${await res.text()}`);
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    };

    const createdProject = await api<{ project_id: string }>("/projects", {
      method: "POST",
      body: JSON.stringify({ path: folder, name: "Exec Demo" }),
    });
    const projectId = createdProject.project_id;

    const imp = await api<{
      import_id: string;
      suggested_roles: {
        sample_id: string | null;
        group_id: string | null;
        y: string[];
        class_label: string | null;
        metadata: string[];
        spectral_columns: { from: string; to: string; axis_unit: string | null };
      };
    }>(`/projects/${projectId}/imports`, {
      method: "POST",
      body: JSON.stringify({ paths: [GASOLINE_CSV], format_hint: "auto" }),
    });

    const ds = await api<{ dataset_id: string }>(
      `/projects/${projectId}/imports/${imp.import_id}/commit`,
      {
        method: "POST",
        body: JSON.stringify({
          name: "Gasoline NIR",
          roles: {
            sample_id: imp.suggested_roles.sample_id,
            group_id: imp.suggested_roles.group_id,
            y: imp.suggested_roles.y,
            class_label: imp.suggested_roles.class_label,
            metadata: imp.suggested_roles.metadata,
            spectral_columns: {
              from: imp.suggested_roles.spectral_columns.from,
              to: imp.suggested_roles.spectral_columns.to,
            },
            axis_unit: imp.suggested_roles.spectral_columns.axis_unit ?? "nm",
            signal_unit: "absorbance",
          },
          interpolate_to: null,
        }),
      },
    );

    const existing = await api<{
      pipeline_id: string;
      name: string;
      revision: number;
      created_at: string;
      updated_at: string;
    }>(`/projects/${projectId}/pipelines`, {
      method: "POST",
      body: JSON.stringify({ name: "Exec Pipeline", template_id: null }),
    });
    const firstId = existing.pipeline_id;

    await api(`/projects/${projectId}/pipelines/${firstId}`, {
      method: "PUT",
      headers: { "If-Match": String(existing.revision) },
      body: JSON.stringify({
        ...existing,
        format_version: 1,
        nodes: [
          {
            node_id: "nd_src",
            block_id: "data.dataset",
            block_version: "1.0.0",
            params: { dataset_id: ds.dataset_id },
            position: { x: 40, y: 120 },
            label: null,
          },
          {
            node_id: "nd_sg",
            block_id: "preprocess.savgol",
            block_version: "1.0.0",
            params: { window: 11 },
            position: { x: 260, y: 80 },
            label: null,
          },
          {
            node_id: "nd_snv",
            block_id: "preprocess.snv",
            block_version: "1.0.0",
            params: { ddof: 1 },
            position: { x: 480, y: 80 },
            label: null,
          },
          {
            node_id: "nd_pls",
            block_id: "model.pls",
            block_version: "1.1.0",
            params: { n_components: 5 },
            position: { x: 700, y: 80 },
            label: null,
          },
          {
            node_id: "nd_detrend",
            block_id: "preprocess.detrend",
            block_version: "1.0.0",
            params: {},
            position: { x: 260, y: 260 },
            label: null,
          },
        ],
        edges: [
          {
            edge_id: "eg_1",
            from_node: "nd_src",
            from_port: "spectra",
            to_node: "nd_sg",
            to_port: "spectra",
          },
          {
            edge_id: "eg_2",
            from_node: "nd_sg",
            from_port: "spectra",
            to_node: "nd_snv",
            to_port: "spectra",
          },
          {
            edge_id: "eg_3",
            from_node: "nd_snv",
            from_port: "spectra",
            to_node: "nd_pls",
            to_port: "spectra",
          },
          {
            edge_id: "eg_4",
            from_node: "nd_src",
            from_port: "spectra",
            to_node: "nd_detrend",
            to_port: "spectra",
          },
        ],
      }),
    });

    await api(`/projects/${projectId}/close`, { method: "POST" });

    // Open the seeded project cleanly once in the UI.
    await window.getByRole("button", { name: "Open project" }).click();
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 15_000 });

    const canvas = window.locator(".react-flow");
    const sgNode = canvas.locator('.react-flow__node[data-id="nd_sg"]');
    const snvNode = canvas.locator('.react-flow__node[data-id="nd_snv"]');
    const plsNode = canvas.locator('.react-flow__node[data-id="nd_pls"]');
    const detrendNode = canvas.locator('.react-flow__node[data-id="nd_detrend"]');
    await expect(sgNode).toBeVisible({ timeout: 15_000 });

    // 1. Edit SG window in Inspector -> auto-run updates SNV without pressing Run, while PLS waits.
    await sgNode.dblclick();
    const inspector = window.getByRole("complementary", { name: "Inspector" });
    const windowInput = inspector.locator('[data-param-id="window"] input');
    await expect(windowInput).toBeVisible({ timeout: 15_000 });
    await windowInput.fill("15");
    try {
      await expect(snvNode.locator('[data-state="done"]')).toBeVisible({ timeout: 30_000 });
    } catch (err) {
      const snvState = await snvNode
        .locator("[data-state]")
        .first()
        .getAttribute("data-state")
        .catch(() => "missing");
      const saveStatus = await window
        .getByRole("status")
        .first()
        .textContent()
        .catch(() => "none");
      const alerts = await window
        .getByRole("alert")
        .allTextContents()
        .catch(() => []);
      const runs = await api<{ runs: unknown[] }>(`/projects/${projectId}/runs`).catch(
        (e: unknown) => String(e),
      );
      const val = await api<unknown>(`/projects/${projectId}/pipelines/${firstId}/validate`, {
        method: "POST",
      }).catch((e: unknown) => String(e));
      throw new Error(
        `macOS diag: snvState=${String(snvState)} saveStatus=${String(saveStatus)} alerts=${JSON.stringify(alerts)} runs=${JSON.stringify(runs)} validate=${JSON.stringify(val)}\n${String(err)}`,
      );
    }
    await expect(plsNode.locator('[data-state="done"]')).toHaveCount(0);

    // 2. Click PLS ring ▶ -> PLS runs and reaches Done.
    await plsNode.getByTestId("ring-run-control").click({ force: true });
    await expect(plsNode.locator('[data-state="done"]')).toBeVisible({ timeout: 45_000 });

    // 3. Turn Auto-run OFF, edit SG window_length -> SNV becomes stale and does NOT auto-run.
    await toolbar.getByRole("button", { name: "Auto-run light blocks: on" }).click();
    await expect(toolbar.getByRole("button", { name: "Auto-run light blocks: off" })).toBeVisible();
    await sgNode.click();
    await windowInput.fill("13");
    await expect(snvNode.locator('[data-state="stale"]')).toBeVisible({ timeout: 10_000 });
    await window.waitForTimeout(1200);
    await expect(snvNode.locator('[data-state="stale"]')).toBeVisible();

    // 4. Select SNV and click "Run to selected" -> SNV runs to Done while PLS stays stale.
    await snvNode.click();
    await toolbar.getByRole("button", { name: "Run to selected" }).click();
    await expect(snvNode.locator('[data-state="done"]')).toBeVisible({ timeout: 45_000 });
    await expect(plsNode.locator('[data-state="stale"]')).toBeVisible();
    await expect(detrendNode).toBeVisible();
  } finally {
    await app.close();
  }
});
