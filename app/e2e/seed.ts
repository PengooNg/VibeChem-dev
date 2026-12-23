// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/seed.ts — seed a project through the engine API for the e2e tests: the gasoline NIR CSV
// imported as a dataset and a Dataset → SNV pipeline (nodes `nd_src`, `nd_snv`), then closed so
// the app opens it once. With `longRun`, a repeated cross-validation of a PLS model follows SNV,
// so that a run takes long enough to be interrupted. `engineApi`, `importCsv` and `seedPipeline`
// are the parts, for tests that need another pipeline.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Page } from "@playwright/test";

export const GASOLINE_CSV = join(
  resolve(import.meta.dirname, "..", ".."),
  "testdata",
  "datasets",
  "gasoline_nir.csv",
);

const fail = (why: string): never => {
  throw new Error(why);
};

interface PreloadBridge {
  engine(): Promise<{ port: number; token: string }>;
}

export interface Roles {
  sample_id: string | null;
  group_id: string | null;
  y: string[];
  class_label: string | null;
  metadata: string[];
  spectral_columns: { from: string; to: string; axis_unit: string | null };
}

export type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/** The running app's engine API, with the port and token the renderer gets over the preload bridge. */
export async function engineApi(window: Page): Promise<Api> {
  const conn = await window.evaluate(async () => {
    const bridge = (globalThis as unknown as { vibechem?: PreloadBridge }).vibechem;
    if (bridge === undefined) throw new Error("window.vibechem preload missing");
    return bridge.engine();
  });
  return async <T>(path: string, init: RequestInit = {}): Promise<T> => {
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
}

export const post = <T>(api: Api, path: string, body: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) });

/** The datasets of the project in `folder`, which the app has open (DATA_MODEL.md §2.5). */
export async function projectDatasets(
  window: Page,
  folder: string,
): Promise<Record<string, unknown>[]> {
  const manifest = await readFile(join(folder, "project.json"), "utf8");
  const { project_id } = JSON.parse(manifest) as { project_id: string };
  const api = await engineApi(window);
  const { datasets } = await api<{ datasets: Record<string, unknown>[] }>(
    `/projects/${project_id}/datasets`,
  );
  return datasets;
}

/** Create a project in `folder` and import the gasoline NIR CSV with the suggested roles. */
export async function importCsv(api: Api, folder: string, signalUnit = "absorbance") {
  const { project_id } = await post<{ project_id: string }>(api, "/projects", {
    path: folder,
    name: "SNV demo",
  });
  const at = `/projects/${project_id}`;
  const imp = await post<{ import_id: string; suggested_roles: Roles }>(api, `${at}/imports`, {
    paths: [GASOLINE_CSV],
    format_hint: "auto",
  });
  const roles = imp.suggested_roles;
  const ds = await post<{ dataset_id: string }>(api, `${at}/imports/${imp.import_id}/commit`, {
    name: "Gasoline NIR",
    roles: {
      sample_id: roles.sample_id,
      group_id: roles.group_id,
      y: roles.y,
      class_label: roles.class_label,
      metadata: roles.metadata,
      spectral_columns: { from: roles.spectral_columns.from, to: roles.spectral_columns.to },
      axis_unit: roles.spectral_columns.axis_unit ?? fail("no axis unit detected"),
      signal_unit: signalUnit,
    },
    interpolate_to: null,
  });
  return { at, datasetId: ds.dataset_id, roles };
}

export const node = (
  node_id: string,
  block_id: string,
  params: object,
  x: number,
  y = 100,
  block_version = "1.0.0",
) => ({ node_id, block_id, block_version, params, position: { x, y }, label: null });

export const edge = (from_node: string, from_port: string, to_node: string, to_port: string) => ({
  edge_id: `eg_${from_node.slice(3)}${to_node.slice(3)}`,
  from_node,
  from_port,
  to_node,
  to_port,
});

/** Draw the project's first pipeline, then close the project so the app opens it once. */
export async function seedPipeline(
  api: Api,
  at: string,
  nodes: ReturnType<typeof node>[],
  edges: ReturnType<typeof edge>[],
): Promise<string> {
  const doc = await post<{ pipeline_id: string; revision: number }>(api, `${at}/pipelines`, {
    name: "Pipeline 1",
    template_id: null,
  });
  await api(`${at}/pipelines/${doc.pipeline_id}`, {
    method: "PUT",
    headers: { "If-Match": String(doc.revision) },
    body: JSON.stringify({ ...doc, format_version: 3, nodes, edges }),
  });
  await api(`${at}/close`, { method: "POST" });
  return doc.pipeline_id;
}

/** Create a project in `folder` holding a Dataset → SNV pipeline over gasoline NIR, then close it.
 * With `baseline`, a polynomial baseline node follows SNV (the packaged smoke test runs it). */
export async function seedSnvProject(
  window: Page,
  folder: string,
  { longRun = false, baseline = false } = {},
): Promise<void> {
  const api = await engineApi(window);
  const { at, datasetId } = await importCsv(api, folder);
  await seedPipeline(
    api,
    at,
    [
      node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
      node("nd_snv", "preprocess.snv", { ddof: 1 }, 320),
      ...(baseline
        ? [node("nd_baseline", "preprocess.baseline", { method: "polynomial", poly_order: 2 }, 600)]
        : []),
      ...(longRun
        ? [
            node("nd_folds", "validate.repeated_kfold", { k: 10, repeats: 50 }, 320, 260),
            node("nd_pls", "model.pls", { n_components: 15 }, 600, 100, "1.1.0"),
            node("nd_cv", "validate.cv", {}, 880, 100, "1.1.0"),
          ]
        : []),
    ],
    [
      edge("nd_src", "spectra", "nd_snv", "spectra"),
      ...(baseline ? [edge("nd_snv", "spectra", "nd_baseline", "spectra")] : []),
      ...(longRun
        ? [
            edge("nd_src", "spectra", "nd_folds", "spectra"),
            edge("nd_snv", "spectra", "nd_pls", "spectra"),
            edge("nd_pls", "model", "nd_cv", "model"),
            edge("nd_folds", "folds", "nd_cv", "folds"),
          ]
        : []),
    ],
  );
}
