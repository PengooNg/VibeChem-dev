// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/groups.spec.ts — T4.13b e2e: group three blocks, run the collapsed group, ungroup with
// the results kept; a frame and a block note survive save and reload.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, type Page, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";

const APP_DIR = resolve(import.meta.dirname, "..");
const GASOLINE_CSV = join(resolve(APP_DIR, ".."), "testdata", "datasets", "gasoline_nir.csv");

interface SavedPipeline {
  frames: { label: string; node_ids: string[] }[];
  nodes: { node_id: string; notes?: string | null }[];
}

interface PreloadBridge {
  engine(): Promise<{ port: number; token: string }>;
}

// Below the fixed walking-skeleton blocks (y 0), whose boxes would cover a region label.
const node = (id: string, block: string, params: object, x: number, y: number) => ({
  node_id: id,
  block_id: block,
  block_version: "1.0.0",
  params,
  position: { x, y },
  label: null,
});
const edge = (id: string, from: string, to: string) => ({
  edge_id: id,
  from_node: from,
  from_port: "spectra",
  to_node: to,
  to_port: "spectra",
});

/** Seed a project; returns a reader of the saved pipeline file as the engine holds it. */
async function seed(window: Page, folder: string): Promise<() => Promise<SavedPipeline>> {
  const conn = await window.evaluate(async () => {
    const bridge = (globalThis as unknown as { vibechem?: PreloadBridge }).vibechem;
    if (bridge === undefined) throw new Error("window.vibechem preload missing");
    return bridge.engine();
  });
  const base = `http://127.0.0.1:${String(conn.port)}/api/v1`;
  const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${conn.token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) throw new Error(`${path} -> HTTP ${String(res.status)}: ${await res.text()}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
  const { project_id } = await api<{ project_id: string }>("/projects", {
    method: "POST",
    body: JSON.stringify({ path: folder, name: "Groups Demo" }),
  });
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
  }>(`/projects/${project_id}/imports`, {
    method: "POST",
    body: JSON.stringify({ paths: [GASOLINE_CSV], format_hint: "auto" }),
  });
  const roles = imp.suggested_roles;
  const ds = await api<{ dataset_id: string }>(
    `/projects/${project_id}/imports/${imp.import_id}/commit`,
    {
      method: "POST",
      body: JSON.stringify({
        name: "Gasoline NIR",
        roles: {
          sample_id: roles.sample_id,
          group_id: roles.group_id,
          y: roles.y,
          class_label: roles.class_label,
          metadata: roles.metadata,
          spectral_columns: { from: roles.spectral_columns.from, to: roles.spectral_columns.to },
          axis_unit: roles.spectral_columns.axis_unit ?? "nm",
          signal_unit: "absorbance",
        },
        interpolate_to: null,
      }),
    },
  );
  const made = await api<{ pipeline_id: string; revision: number }>(
    `/projects/${project_id}/pipelines`,
    { method: "POST", body: JSON.stringify({ name: "Groups Pipeline", template_id: null }) },
  );
  await api(`/projects/${project_id}/pipelines/${made.pipeline_id}`, {
    method: "PUT",
    headers: { "If-Match": String(made.revision) },
    body: JSON.stringify({
      ...made,
      format_version: 2,
      nodes: [
        node("nd_src", "data.dataset", { dataset_id: ds.dataset_id }, 40, 380),
        node("nd_sg", "preprocess.savgol", { window: 11 }, 300, 260),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 560, 260),
        node("nd_detrend", "preprocess.detrend", {}, 300, 480),
      ],
      edges: [
        edge("eg_1", "nd_src", "nd_sg"),
        edge("eg_2", "nd_sg", "nd_snv"),
        edge("eg_3", "nd_src", "nd_detrend"),
      ],
    }),
  });
  await api(`/projects/${project_id}/close`, { method: "POST" });
  return () => api<SavedPipeline>(`/projects/${project_id}/pipelines/${made.pipeline_id}`);
}

test("group three blocks, run the group, ungroup; frame and note survive a reload", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-groups-"));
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
    await expect(window.getByRole("button", { name: "Open project" })).toBeVisible({
      timeout: 90_000,
    });
    const savedPipeline = await seed(window, folder);
    await window.getByRole("button", { name: "Collapse drawer" }).click();
    await window.getByRole("button", { name: "Open project" }).click();
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 15_000 });

    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    const canvas = window.locator(".react-flow");
    // Opening the Inspector (one block or a region selected) covers blocks on a small screen.
    const fold = async () => {
      const button = window.getByRole("button", { name: "Collapse inspector" });
      if (await button.isVisible()) await button.click();
    };
    const block = (id: string) => canvas.locator(`.react-flow__node[data-id="${id}"]`);
    await expect(block("nd_sg")).toBeVisible({ timeout: 15_000 });

    // Group the three preprocessing blocks with Ctrl+G; the region carries the group's name.
    await block("nd_sg").getByText("Savitzky–Golay").click();
    await fold(); // selecting one block opens the Inspector, which covers blocks on a small screen
    await block("nd_snv")
      .getByText("SNV")
      .click({ modifiers: [modifier] });
    await block("nd_detrend")
      .getByText("Detrend")
      .click({ modifiers: [modifier] });
    await window.keyboard.press(`${modifier}+g`);
    await expect(canvas.getByRole("button", { name: "Group 1", exact: true })).toBeVisible();

    // Collapsed, it is one block; its Run runs the three blocks and the group reaches Done.
    await canvas.getByRole("button", { name: "Collapse group Group 1" }).click();
    await expect(block("nd_sg")).toHaveCount(0);
    const group = canvas.getByRole("group", { name: "Group 1" });
    await expect(group).toBeVisible();
    await group.getByRole("button", { name: "Run group Group 1" }).click();
    await expect(group.getByRole("img", { name: "Done" })).toBeVisible({ timeout: 60_000 });

    // Ungroup: the blocks are back and still hold their results (same pipeline, same cache keys).
    await group.getByRole("button", { name: "Expand group Group 1" }).click();
    await canvas.getByRole("button", { name: "Group 1", exact: true }).click();
    await window.keyboard.press(`${modifier}+Shift+g`);
    await expect(canvas.getByRole("button", { name: "Group 1", exact: true })).toHaveCount(0);
    await expect(block("nd_snv").locator('[data-state="done"]')).toBeVisible();
    await expect(block("nd_detrend").locator('[data-state="done"]')).toBeVisible();

    // A frame around two blocks and a note on a block, saved and loaded again.
    await fold();
    await block("nd_snv").getByText("SNV").click();
    await block("nd_detrend")
      .getByText("Detrend")
      .click({ modifiers: [modifier] });
    await window.getByRole("button", { name: "Frame the selected blocks" }).click();
    await expect(canvas.getByRole("button", { name: "Frame 1", exact: true })).toBeVisible();
    await fold();
    await block("nd_snv").getByText("SNV").dblclick();
    const inspector = window.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("textbox", { name: "Note" }).fill("check the ddof");
    // The status still says "Saved" for the last save: give the autosave time to take this edit.
    await window.waitForTimeout(2000);
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 15_000 });

    await window.reload();
    await window.getByRole("button", { name: "Open project" }).click();
    await expect(canvas.getByRole("button", { name: "Frame 1", exact: true })).toBeVisible({
      timeout: 30_000,
    });
    // The engine holds the frame and the note (the canvas showed the frame again above).
    const saved = await savedPipeline();
    expect(saved.frames).toMatchObject([{ label: "Frame 1", node_ids: ["nd_snv", "nd_detrend"] }]);
    expect(saved.nodes.find((n) => n.node_id === "nd_snv")?.notes).toBe("check the ddof");
  } finally {
    await app.close();
  }
});
