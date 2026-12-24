// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/supervision.spec.ts — the shell looks after its engine and itself (TASKS.md T5.01; F-84):
// a hung engine is restarted, a crash during a run recovers quickly, a second launch only shows the
// window that is already open. engine-restart.spec.ts covers the plain crash.
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, type ElectronApplication, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { clickNewProject, clickOpenProject } from "./qa";
import { seedSnvProject } from "./seed";

const APP_DIR = resolve(import.meta.dirname, "..");
const PYTHON = resolve(
  APP_DIR,
  "..",
  ".venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const RESTARTING = "The engine stopped. Restarting it…";
const RESTARTED = /The engine was restarted and your project is open again/;

const env = (extra: Record<string, string>) => ({
  ...(process.env as Record<string, string>),
  ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}`,
  ...extra,
});

async function launch(folder: string, extra: Record<string, string>): Promise<ElectronApplication> {
  const app = await electron.launch({ args: ["."], cwd: APP_DIR, env: env(extra) });
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (() =>
      Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, folder);
  return app;
}

const enginePid = (app: ElectronApplication): Promise<number> =>
  app.evaluate(() =>
    (globalThis as unknown as { vibechemEnginePid: () => number }).vibechemEnginePid(),
  );

/** The engine and its child processes (psutil: the same on all three systems). */
function engineProcesses(pid: number, action: "list" | "suspend"): number[] {
  const script = [
    "import json, psutil, sys",
    "engine = psutil.Process(int(sys.argv[1]))",
    "family = [engine, *engine.children(recursive=True)]",
    "[p.suspend() for p in family] if sys.argv[2] == 'suspend' else None",
    "print(json.dumps([p.pid for p in family]))",
  ].join("\n");
  return JSON.parse(
    execFileSync(PYTHON, ["-c", script, String(pid), action]).toString(),
  ) as number[];
}

function killLeftovers(pids: number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone, which is what we want
    }
  }
}

test("a suspended engine is noticed, restarted and the project reopened", async () => {
  test.setTimeout(240_000);
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-hung-"));
  const logs = await mkdtemp(join(tmpdir(), "vibechem-e2e-logs-"));
  const app = await launch(folder, { VIBECHEM_E2E: "1", VIBECHEM_LOG_DIR: logs });
  let family: number[] = [];
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Blocks" });
    await library
      .getByRole("button", { name: "Savitzky–Golay", exact: true })
      .first()
      .press("Enter", { timeout: 90_000 });
    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved");

    const hung = await enginePid(app);
    family = engineProcesses(hung, "suspend");

    await expect(window.getByText(RESTARTING)).toBeVisible({ timeout: 60_000 });
    await expect(window.getByText(RESTARTED)).toBeVisible({ timeout: 120_000 });
    expect(await enginePid(app)).not.toBe(hung);
    await expect(
      window.locator(".react-flow").getByRole("group", { name: "Savitzky–Golay", exact: true }),
    ).toBeVisible();

    // The engine wrote its log as JSON lines into the folder the app named.
    const lines = (await readFile(join(logs, "engine.log"), "utf8")).trim().split("\n");
    expect(lines.map((line) => Object.keys(JSON.parse(line) as object))[0]).toEqual(
      expect.arrayContaining(["time", "level", "logger", "message"]),
    );
  } finally {
    killLeftovers(family);
    await app.close();
  }
});

test("an engine that crashes during a run is back within 10 s", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-crashrun-"));
  const app = await launch(folder, { VIBECHEM_E2E: "1" });
  let family: number[] = [];
  try {
    const window = await roomy(app);
    await seedSnvProject(window, folder, { longRun: true });
    await clickOpenProject(window, { timeout: 90_000 });
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 15_000,
    });
    const pid = await enginePid(app);
    const idle = engineProcesses(pid, "list").length;
    await window.getByRole("button", { name: "Run", exact: true }).click();
    // The run has started its worker processes.
    await expect
      .poll(() => (family = engineProcesses(pid, "list")).length, { timeout: 60_000 })
      .toBeGreaterThan(idle);

    await app.evaluate(() => {
      (globalThis as unknown as { vibechemCrashEngine: () => void }).vibechemCrashEngine();
    });

    await expect(window.getByText(RESTARTED)).toBeVisible({ timeout: 10_000 });
  } finally {
    killLeftovers(family);
    await app.close();
  }
});

test("a second launch focuses the first window and exits", async () => {
  const profile = `--user-data-dir=${await mkdtemp(join(tmpdir(), "vibechem-e2e-profile-"))}`;
  const only = env({ VIBECHEM_SINGLE_INSTANCE: "1" });
  const app = await electron.launch({ args: [".", profile], cwd: APP_DIR, env: only });
  try {
    await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      if (window === undefined) throw new Error("no window");
      const focus = window.focus.bind(window);
      window.focus = () => {
        (globalThis as Record<string, unknown>)["focused"] = true;
        focus();
      };
      window.minimize();
    });

    const binary = createRequire(import.meta.url)("electron") as string;
    const sandbox = process.platform === "linux" ? ["--no-sandbox"] : []; // as Playwright does
    const second = spawn(binary, [".", profile, ...sandbox], {
      cwd: APP_DIR,
      env: only,
      stdio: "ignore",
    });
    const code = await new Promise((done) => second.once("exit", done));

    expect(code).toBe(0);
    await expect
      .poll(() => app.evaluate(() => (globalThis as Record<string, unknown>)["focused"]))
      .toBe(true);
    const windows = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.isMinimized()),
    );
    expect(windows).toEqual([false]);
  } finally {
    await app.close();
  }
});
