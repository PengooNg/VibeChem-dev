// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/jobs.spec.ts — Jobs e2e (the panel under the top bar's CPU · RAM button and the run
// pill): live progress & ETA, cancel keeps app responsive
// (QA.md §9.1 item 7), and "CPU cores to use" setting sent to /settings (TASKS.md T4.09).
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, type ElectronApplication, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { clickNewProject } from "./qa";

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

/** With its own profile: the test changes the cores, and the app keeps that choice. */
async function launch(folder: string, profile: string): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: [".", `--user-data-dir=${profile}`],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (() =>
      Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  return app;
}

test("Jobs panel under the resource meter shows progress, cancels a long run while staying responsive, and saves CPU cores", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-jobs-"));
  const profile = await mkdtemp(join(tmpdir(), "vibechem-e2e-profile-"));
  const app = await launch(folder, profile);
  try {
    const window = await roomy(app);
    await clickNewProject(window, { timeout: 90_000 });
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved");

    const manifest = JSON.parse(await readFile(join(folder, "project.json"), "utf8")) as {
      project_id: string;
    };
    const projectId = manifest.project_id;

    // The runs and the cores are behind the CPU · RAM button of the top bar.
    const meter = window.getByTestId("resource-meter").locator('button[aria-haspopup="dialog"]');
    await meter.click();
    const coresSelect = window.getByLabel("CPU cores to use");
    await expect(coresSelect).toBeEnabled({ timeout: 15_000 });

    // Check default CPU cores (engine rule) and verify PUT /settings round-trip.
    const conn = await getEngine(window);
    const authHeaders = { Authorization: `Bearer ${conn.token}` };
    const apiBase = `http://127.0.0.1:${String(conn.port)}/api/v1`;
    const sys = (await fetch(`${apiBase}/system`, { headers: authHeaders }).then((r) =>
      r.json(),
    )) as {
      cpu_cores_physical: number;
      memory_total_bytes: number;
      memory_available_bytes: number;
    };
    const initialSettings = (await fetch(`${apiBase}/settings`, { headers: authHeaders }).then(
      (r) => r.json(),
    )) as { cores_to_use: number };
    // A third of the physical cores, 1 to 8, fewer when memory is short (A10, `default_cores`).
    const gib = 1024 ** 3;
    const expectedDefault = Math.max(
      1,
      Math.min(
        Math.floor(sys.cpu_cores_physical / 3),
        sys.memory_total_bytes <= 8 * gib ? 2 : 8,
        Math.floor(sys.memory_available_bytes / (gib / 2)),
      ),
    );
    expect(initialSettings.cores_to_use).toBe(expectedDefault);
    await expect(coresSelect).toHaveValue(String(expectedDefault));

    await coresSelect.selectOption("1");
    await expect
      .poll(async () => {
        const res = (await fetch(`${apiBase}/settings`, { headers: authHeaders }).then((r) =>
          r.json(),
        )) as { cores_to_use: number };
        return res.cores_to_use;
      })
      .toBe(1);
    if (expectedDefault !== 1) {
      // The choice is kept for the next engine start (R79, main/settings.ts).
      await expect
        .poll(() => readFile(join(profile, "settings.json"), "utf8").catch(() => ""))
        .toContain('"cores_to_use": 1');
    }

    // Import gasoline_nir.csv, save a multi-repeat CV pipeline, and start a real run.
    const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(`${apiBase}${path}`, {
        ...init,
        headers: {
          ...authHeaders,
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      });
      if (!res.ok) {
        throw new Error(`${path} -> HTTP ${String(res.status)}: ${await res.text()}`);
      }
      return (await res.json()) as T;
    };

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

    const created = await api<{
      pipeline_id: string;
      revision: number;
      created_at: string;
      updated_at: string;
    }>(`/projects/${projectId}/pipelines`, {
      method: "POST",
      body: JSON.stringify({ name: "Long CV", template_id: null }),
    });

    const doc = {
      ...created,
      name: "Long CV",
      format_version: 3,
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
          node_id: "nd_snv",
          block_id: "preprocess.snv",
          block_version: "1.0.0",
          params: { ddof: 1 },
          position: { x: 240, y: 80 },
          label: null,
        },
        {
          node_id: "nd_folds",
          block_id: "validate.repeated_kfold",
          block_version: "1.0.0",
          params: { k: 10, repeats: 50 },
          position: { x: 240, y: 220 },
          label: null,
        },
        {
          node_id: "nd_pls",
          block_id: "model.pls",
          block_version: "1.1.0",
          params: { n_components: 15 },
          position: { x: 440, y: 80 },
          label: null,
        },
        {
          node_id: "nd_cv",
          block_id: "validate.cv",
          block_version: "1.1.0",
          params: {},
          position: { x: 640, y: 140 },
          label: null,
        },
      ],
      edges: [
        {
          edge_id: "eg_1",
          from_node: "nd_src",
          from_port: "spectra",
          to_node: "nd_folds",
          to_port: "spectra",
        },
        {
          edge_id: "eg_2",
          from_node: "nd_src",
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
          from_node: "nd_pls",
          from_port: "model",
          to_node: "nd_cv",
          to_port: "model",
        },
        {
          edge_id: "eg_5",
          from_node: "nd_folds",
          from_port: "folds",
          to_node: "nd_cv",
          to_port: "folds",
        },
      ],
    };

    const saved = await api<{ pipeline_id: string; revision: number }>(
      `/projects/${projectId}/pipelines/${created.pipeline_id}`,
      {
        method: "PUT",
        headers: { "If-Match": String(created.revision) },
        body: JSON.stringify(doc),
      },
    );

    const started = await api<{ run_id: string }>(`/projects/${projectId}/runs`, {
      method: "POST",
      body: JSON.stringify({
        pipeline_id: saved.pipeline_id,
        revision: saved.revision,
        targets: [],
        mode: "full",
        lane: "manual",
        cores: 1,
        seed: 42,
      }),
    });
    const runId = started.run_id;

    // The top bar shows the run; a first click on its pill finds the running block, a second one
    // opens the runs.
    const jobsSection = window.getByRole("region", { name: "Jobs" });
    const pill = window.getByTestId("progress-pill");
    await expect(pill).toBeVisible({ timeout: 15_000 });
    await meter.click(); // close the panel, so that the pill is what opens it
    await expect(jobsSection).toHaveCount(0);
    await pill.click();
    await pill.click();

    // Jobs panel shows live progress and Cancel button.
    await expect(jobsSection.getByRole("progressbar")).toBeVisible({ timeout: 15_000 });
    const cancelButton = jobsSection.getByRole("button", { name: "Cancel" });
    await expect(cancelButton).toBeVisible({ timeout: 15_000 });

    // Cancel the run and verify the UI stays responsive immediately after clicking Cancel.
    await cancelButton.click();
    const search = window.getByRole("searchbox", { name: "Search blocks" });
    await search.fill("SNV");
    await expect(search).toHaveValue("SNV");

    // Typing in the library closed the panel: open it again.
    await expect(jobsSection).toHaveCount(0);
    await meter.click();
    await expect(jobsSection.getByText("Cancelled", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(jobsSection.getByRole("button", { name: "Cancel" })).toHaveCount(0);

    // Confirm engine reports cancelled status and restore default CPU cores setting.
    const finalSnapshot = (await fetch(`${apiBase}/projects/${projectId}/runs/${runId}`, {
      headers: authHeaders,
    }).then((r) => r.json())) as { status: string };
    expect(finalSnapshot.status).toBe("cancelled");

    await coresSelect.selectOption(String(expectedDefault));
  } finally {
    await app.close();
  }
});
