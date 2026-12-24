// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/search.spec.ts — a grid search never shows a finished run before it ends, the pill
// names the search block, and Cancel reaches "Cancelled" within 5 s while the engine computes
// the candidates' results after their fold tasks (TASKS.md T5.00c; RISKS.md R106 (2)).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, type Page, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { clickOpenProject, openProjectButton, toggleJobs } from "./qa";
import { seedSnvProject } from "./seed";

const APP_DIR = resolve(import.meta.dirname, "..");

const savgol = (window: number, deriv: number) => ({
  block_id: "preprocess.savgol",
  params: { window, polyorder: 2, deriv },
});
const plain = (block_id: string) => ({ block_id, params: {} });
/** Many windows: with few, the last part of the run is over before a click on Cancel lands. */
const WINDOWS = Array.from({ length: 24 }, (_, i) => 5 + 2 * i);
const SEARCH_SPACE = [
  [null, plain("preprocess.snv"), plain("preprocess.msc")],
  [null, ...WINDOWS.flatMap((w) => [savgol(w, 1), savgol(w, 2)])],
  [null, plain("preprocess.autoscale"), plain("preprocess.pareto")],
];
const CANDIDATES = 3 * (1 + 2 * WINDOWS.length) * 3;

interface PreloadBridge {
  engine(): Promise<{ port: number; token: string }>;
}

interface Snapshot {
  status: string;
  progress: { done_tasks: number; total_tasks: number };
}

/** Record every moment the Jobs row or the pill reads as finished while a run can be cancelled. */
async function watchProgress(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = { finishedWhileActive: [] as string[], pills: [] as string[] };
    (globalThis as unknown as { seen: typeof seen }).seen = seen;
    const look = () => {
      const pill = document.querySelector('[data-testid="progress-pill"]')?.textContent ?? "";
      if (pill !== "") seen.pills.push(pill);
      if (/ETA 0 s/.test(pill)) seen.finishedWhileActive.push(pill);
      for (const bar of document.querySelectorAll('[role="progressbar"]')) {
        const row = bar.closest("li");
        const text = row?.textContent ?? "";
        if (!/Cancel/.test(row?.querySelector("button")?.textContent ?? "")) continue;
        const [, done, total] = /(\d+) \/ (\d+)/.exec(text) ?? [];
        if (
          bar.getAttribute("aria-valuenow") === "100" ||
          /ETA 0 s/.test(text) ||
          (done !== undefined && done === total)
        ) {
          seen.finishedWhileActive.push(text);
        }
      }
    };
    new MutationObserver(look).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
}

test("grid search: no finished progress while running, pill names it, Cancel within 5 s", async () => {
  test.setTimeout(300_000);
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-search-"));
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (() =>
      Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  try {
    const window = await roomy(app);
    await expect(openProjectButton(window)).toBeEnabled({
      timeout: 90_000,
    });
    await seedSnvProject(window, folder);
    const conn = await window.evaluate(async () => {
      const bridge = (globalThis as unknown as { vibechem?: PreloadBridge }).vibechem;
      if (bridge === undefined) throw new Error("window.vibechem preload missing");
      return bridge.engine();
    });
    const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
      const res = await fetch(`http://127.0.0.1:${String(conn.port)}/api/v1${path}`, {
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

    // Turn the seeded Dataset → SNV pipeline into Dataset → PLS → grid search.
    const project = await api<{ project_id: string; pipelines: string[] }>("/projects/open", {
      method: "POST",
      body: JSON.stringify({ path: folder }),
    });
    const at = `/projects/${project.project_id}`;
    const pipelineId = project.pipelines[0] ?? "";
    const doc = await api<{ revision: number; nodes: { node_id: string }[] }>(
      `${at}/pipelines/${pipelineId}`,
    );
    const node = (node_id: string, block_id: string, version: string, params: object) => ({
      node_id,
      block_id,
      block_version: version,
      params,
      position: { x: 300, y: 100 },
      label: null,
    });
    const edge = (from_node: string, from_port: string, to_node: string, to_port: string) => ({
      edge_id: `eg_${`${from_node}${to_node}`.replaceAll("_", "")}`,
      from_node,
      from_port,
      to_node,
      to_port,
    });
    await api(`${at}/pipelines/${pipelineId}`, {
      method: "PUT",
      headers: { "If-Match": String(doc.revision) },
      body: JSON.stringify({
        ...doc,
        nodes: [
          doc.nodes.find((n) => n.node_id === "nd_src"),
          {
            ...node("nd_folds", "validate.kfold", "1.0.0", { k: 5 }),
            position: { x: 300, y: 260 },
          },
          {
            ...node("nd_pls", "model.pls", "1.1.0", { n_components: 6 }),
            position: { x: 520, y: 100 },
          },
          {
            ...node("nd_search", "validate.grid_search", "1.0.0", {
              search_space: SEARCH_SPACE,
              n_jobs: 2,
            }),
            position: { x: 740, y: 180 },
            label: "My search",
          },
        ],
        edges: [
          edge("nd_src", "spectra", "nd_folds", "spectra"),
          edge("nd_src", "spectra", "nd_pls", "spectra"),
          edge("nd_pls", "model", "nd_search", "model"),
          edge("nd_folds", "folds", "nd_search", "folds"),
        ],
      }),
    });
    await api(`${at}/close`, { method: "POST" });

    await clickOpenProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 30_000,
    });
    // Opening turned the search into groups before one Validation block: a new revision.
    const opened = await api<{ revision: number }>(`${at}/pipelines/${pipelineId}`);
    const jobs = await toggleJobs(window);
    await watchProgress(window);

    const start = () =>
      api<{ run_id: string }>(`${at}/runs`, {
        method: "POST",
        body: JSON.stringify({
          pipeline_id: pipelineId,
          revision: opened.revision,
          targets: [],
          mode: "full",
          lane: "manual",
          cores: 2,
          seed: 42,
        }),
      });
    const snapshot = (runId: string) => api<Snapshot>(`${at}/runs/${runId}`);

    // A whole run, to see it end and to learn its task count.
    const first = await start();
    await expect
      .poll(async () => (await snapshot(first.run_id)).status, { timeout: 180_000 })
      .toBe("succeeded");
    const total = (await snapshot(first.run_id)).progress.total_tasks;
    await expect(jobs.getByText("Done", { exact: true })).toBeVisible();

    // Again, and cancel once the engine is past the fold tasks: the last CANDIDATES + 1 tasks
    // are the candidates' results and the search itself, computed in the run thread.
    const second = await start();
    await expect
      .poll(async () => (await snapshot(second.run_id)).progress.done_tasks, {
        intervals: [50],
        timeout: 180_000,
      })
      .toBeGreaterThan(total - (CANDIDATES + 1));
    await jobs.getByRole("button", { name: "Cancel" }).click({ timeout: 5_000 });
    await expect(jobs.getByText("Cancelled", { exact: true })).toBeVisible({ timeout: 5_000 });
    expect((await snapshot(second.run_id)).status).toBe("cancelled");

    const seen = await window.evaluate(
      () =>
        (globalThis as unknown as { seen: { finishedWhileActive: string[]; pills: string[] } })
          .seen,
    );
    expect(seen.finishedWhileActive).toEqual([]);
    expect(seen.pills.some((p) => p.includes("Running · My search"))).toBe(true);
  } finally {
    await app.close();
  }
});
