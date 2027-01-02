// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/engine-restart.spec.ts — the engine process is killed while a project is open: the app
// says so, starts the engine again and reopens the project with the pipeline intact
// (TASKS.md T4.11; F-84; QA.md §9.1 item 8).
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { clickNewProject } from "./qa";

const APP_DIR = resolve(import.meta.dirname, "..");

test("killing the engine shows a notice, restarts it and reopens the project", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-"));
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: {
      ...process.env,
      ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}`,
      VIBECHEM_E2E: "1", // exposes the hook that kills the engine
    },
  });
  try {
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({
          canceled: false,
          filePaths: [chosen],
        })) as typeof dialog.showOpenDialog;
    }, folder);
    const window = await roomy(app);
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
    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved");
    const pipelines = join(folder, "pipelines");
    const file = async () => {
      const name = (await readdir(pipelines)).find((n) => n.endsWith(".vcp.json")) ?? "";
      return readFile(join(pipelines, name), "utf8");
    };
    await expect.poll(async () => file().catch(() => "")).toContain("model.pls");
    const saved = await file();

    await app.evaluate(() => {
      (globalThis as unknown as { vibechemCrashEngine: () => void }).vibechemCrashEngine();
    });

    await expect(
      window.getByText("Calculations stopped unexpectedly. Starting them again…"),
    ).toBeVisible();
    await expect(window.getByText(/Calculations work again/)).toBeVisible({
      timeout: 120_000,
    });
    const canvas = window.locator(".react-flow");
    await expect(canvas.getByRole("group", { name: "Savitzky–Golay", exact: true })).toBeVisible();
    await expect(
      canvas.getByRole("group", { name: "Partial least squares (PLS)", exact: true }),
    ).toBeVisible();
    // The new engine holds the project: a change is saved into the same folder.
    await window.getByRole("button", { name: "Dismiss", exact: true }).click();
    await library
      .getByRole("button", { name: "Savitzky–Golay", exact: true })
      .first()
      .press("Enter");
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved");
    await expect.poll(async () => (await file()) !== saved).toBe(true);
  } finally {
    await app.close();
  }
});
