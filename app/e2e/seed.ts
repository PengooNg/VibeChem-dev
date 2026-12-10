// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/seed.ts — seed a project through the engine API for the e2e tests: the gasoline NIR CSV
// imported as a dataset and a Dataset → SNV pipeline (nodes `nd_src`, `nd_snv`), then closed so
// the app opens it once. With `longRun`, a repeated cross-validation of a PLS model follows SNV,
// so that a run takes long enough to be interrupted.
import { join, resolve } from "node:path";

import type { Page } from "@playwright/test";

const GASOLINE_CSV = join(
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

interface Roles {
  sample_id: string | null;
  group_id: string | null;
  y: string[];
  class_label: string | null;
  metadata: string[];
  spectral_columns: { from: string; to: string; axis_unit: string | null };
}

/** Create a project in `folder` holding a Dataset → SNV pipeline over gasoline NIR, then close it. */
export async function seedSnvProject(
  window: Page,
  folder: string,
  { longRun = false } = {},
): Promise<void> {
  // Port + token over the preload bridge, as the renderer gets them.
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
  const post = <T>(path: string, body: unknown) =>
    api<T>(path, { method: "POST", body: JSON.stringify(body) });

  const { project_id } = await post<{ project_id: string }>("/projects", {
    path: folder,
    name: "SNV demo",
  });
  const at = `/projects/${project_id}`;
  const imp = await post<{ import_id: string; suggested_roles: Roles }>(`${at}/imports`, {
    paths: [GASOLINE_CSV],
    format_hint: "auto",
  });
  const roles = imp.suggested_roles;
  const ds = await post<{ dataset_id: string }>(`${at}/imports/${imp.import_id}/commit`, {
    name: "Gasoline NIR",
    roles: {
      sample_id: roles.sample_id,
      group_id: roles.group_id,
      y: roles.y,
      class_label: roles.class_label,
      metadata: roles.metadata,
      spectral_columns: { from: roles.spectral_columns.from, to: roles.spectral_columns.to },
      axis_unit: roles.spectral_columns.axis_unit ?? fail("no axis unit detected"),
      signal_unit: "absorbance",
    },
    interpolate_to: null,
  });
  // The project's first pipeline, then Dataset → SNV drawn into it.
  const doc = await post<{ pipeline_id: string; revision: number }>(`${at}/pipelines`, {
    name: "Pipeline 1",
    template_id: null,
  });
  const node = (
    node_id: string,
    block_id: string,
    params: object,
    x: number,
    block_version = "1.0.0",
  ) => ({ node_id, block_id, block_version, params, position: { x, y: 100 }, label: null });
  const edge = (from_node: string, from_port: string, to_node: string, to_port: string) => ({
    edge_id: `eg_${from_node.slice(3)}${to_node.slice(3)}`,
    from_node,
    from_port,
    to_node,
    to_port,
  });
  await api(`${at}/pipelines/${doc.pipeline_id}`, {
    method: "PUT",
    headers: { "If-Match": String(doc.revision) },
    body: JSON.stringify({
      ...doc,
      format_version: 2,
      nodes: [
        node("nd_src", "data.dataset", { dataset_id: ds.dataset_id }, 40),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 320),
        ...(longRun
          ? [
              node("nd_folds", "validate.repeated_kfold", { k: 10, repeats: 50 }, 320),
              node("nd_pls", "model.pls", { n_components: 15 }, 600, "1.1.0"),
              node("nd_cv", "validate.cv", {}, 880, "1.1.0"),
            ]
          : []),
      ],
      edges: [
        edge("nd_src", "spectra", "nd_snv", "spectra"),
        ...(longRun
          ? [
              edge("nd_src", "spectra", "nd_folds", "spectra"),
              edge("nd_snv", "spectra", "nd_pls", "spectra"),
              edge("nd_pls", "model", "nd_cv", "model"),
              edge("nd_folds", "folds", "nd_cv", "folds"),
            ]
          : []),
      ],
    }),
  });
  await api(`${at}/close`, { method: "POST" });
}
