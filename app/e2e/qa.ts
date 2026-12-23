// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/qa.ts — fixtures of the `qa-*.spec.ts` tests (QA.md §9.1 items 5–9): start the app from
// source, or the packaged one when VIBECHEM_PACKAGED_APP is set (installers.yml), with its own
// profile folder, and collect the engine's events.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  _electron as electron,
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";

const APP_DIR = resolve(import.meta.dirname, "..");

export interface App {
  app: ElectronApplication;
  window: Page;
}

/**
 * Run `body` with an empty project folder and a launcher whose "New / Open project" dialog answers
 * that folder. Every app it starts shares one fresh profile and is closed afterwards.
 */
export async function withApp(
  body: (folder: string, launch: () => Promise<App>) => Promise<void>,
): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-qa-"));
  const profile = await mkdtemp(join(tmpdir(), "vibechem-qa-profile-"));
  const started: ElectronApplication[] = [];
  const launch = async (): Promise<App> => {
    const packaged = process.env["VIBECHEM_PACKAGED_APP"];
    const userData = `--user-data-dir=${profile}`;
    // The flag also keeps a packaged app from asking for updates over the network.
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      VIBECHEM_E2E: "1",
    };
    delete env["ELECTRON_RENDERER_URL"];
    const renderer = `http://localhost:${String(RENDERER_PORT)}`;
    const app = await electron.launch(
      packaged === undefined
        ? { args: [".", userData], cwd: APP_DIR, env: { ...env, ELECTRON_RENDERER_URL: renderer } }
        : { executablePath: packaged, args: [userData], env },
    );
    started.push(app);
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, folder);
    const window = await roomy(app);
    // The first engine start imports numpy, pyarrow and FastAPI.
    await expect(openProjectButton(window)).toBeVisible({ timeout: 90_000 });
    return { app, window };
  };
  try {
    await body(folder, launch);
  } finally {
    // Closing an app that a test already closed is a no-op.
    for (const app of started) await app.close().catch(() => undefined);
    for (const dir of [folder, profile]) {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
        (error: unknown) => {
          console.warn(`temporary folder not removed: ${dir}`, error);
        },
      );
    }
  }
}

interface ClickOptions {
  timeout?: number;
}

/** Pick `item` in the menu of the top-bar split button whose chevron is named `menu`. */
export async function pickInMenu(
  window: Page,
  menu: string,
  item: string,
  options: ClickOptions = {},
): Promise<void> {
  await window.getByRole("button", { name: menu, exact: true }).click(options);
  await window.getByRole("menu", { name: menu }).getByRole("menuitem", { name: item }).click();
}

/** Open in the top bar (accessible name "Open project"); the start screen has a button of that name too. */
export const openProjectButton = (window: Page) =>
  window.getByRole("banner").getByRole("button", { name: "Open project" });

/** Press Open in the top bar. */
export async function clickOpenProject(window: Page, options: ClickOptions = {}): Promise<void> {
  await openProjectButton(window).click(options);
}

/** Pick "New project" in the menu beside Open. */
export async function clickNewProject(window: Page, options: ClickOptions = {}): Promise<void> {
  await pickInMenu(window, "More project options", "New project", options);
}

/** The Auto-run switch of the top bar (Settings has another one). */
export const autoRunSwitch = (window: Page) =>
  window
    .getByRole("toolbar", { name: "Execution controls" })
    .getByRole("switch", { name: "Auto-run" });

/** Switch Auto-run, which is on at every start, off. */
export async function autoRunOff(window: Page): Promise<void> {
  await autoRunSwitch(window).click();
  await expect(autoRunSwitch(window)).not.toBeChecked();
}

/** Click item `id` (a command id) of the native menu; it must be enabled. */
export async function clickAppMenu(app: ElectronApplication, id: string): Promise<void> {
  const enabled = () =>
    app.evaluate(({ Menu }, item) => Menu.getApplicationMenu()?.getMenuItemById(item)?.enabled, id);
  await expect.poll(enabled, { message: `menu item ${id} is enabled` }).toBe(true);
  await app.evaluate(({ Menu }, item) => {
    Menu.getApplicationMenu()?.getMenuItemById(item)?.click({});
  }, id);
}

/** Open the seeded project as a user does and wait until it is on the canvas. */
export async function openProject(window: Page): Promise<void> {
  await clickOpenProject(window);
  // The start screen can hold a status of its own (damaged templates).
  await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
    timeout: 30_000,
  });
}

export const nodeOnCanvas = (window: Page, id: string) =>
  window.locator(`.react-flow__node[data-id="${id}"]`);

/**
 * Select a finished block by its title (its glyph is the Run button) and check the size of its
 * output, "samples × variables", in the Inspector.
 */
export async function expectOutputShape(window: Page, title: Locator, shape: string) {
  await title.click();
  await expect(
    window
      .getByRole("complementary", { name: "Inspector" })
      .getByRole("region", { name: "Output preview" })
      .getByText(shape, { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
}

export interface EngineEvent {
  type: string;
  data: Record<string, unknown>;
}

/** Listen on the engine's event socket (DATA_MODEL.md §3); returns what has arrived so far. */
export async function engineEvents(window: Page): Promise<() => Promise<EngineEvent[]>> {
  await window.evaluate(async () => {
    const page = globalThis as unknown as {
      vibechem: { engine(): Promise<{ port: number; token: string }> };
      qaEvents: unknown[];
    };
    const { port, token } = await page.vibechem.engine();
    page.qaEvents = [];
    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/api/v1/events`);
    await new Promise<void>((ready, refused) => {
      socket.onerror = () => {
        refused(new Error("event socket refused"));
      };
      socket.onopen = () => {
        socket.send(JSON.stringify({ type: "auth", token }));
        socket.send(JSON.stringify({ type: "ping" }));
      };
      socket.onmessage = (message) => {
        const event = JSON.parse(String(message.data)) as { type: string };
        if (event.type === "pong") ready();
        else page.qaEvents.push(event);
      };
    });
  });
  return () =>
    window.evaluate(() => (globalThis as unknown as { qaEvents: EngineEvent[] }).qaEvents);
}

/** Press Run and wait for the run to succeed; returns that run's events. */
export async function runAll(
  window: Page,
  events: () => Promise<EngineEvent[]>,
): Promise<EngineEvent[]> {
  const before = (await events()).length;
  await window.getByRole("button", { name: "Run", exact: true }).click();
  const mine = async () => (await events()).slice(before);
  await expect
    .poll(async () => (await mine()).find((e) => e.type === "run.finished")?.data["status"], {
      timeout: 90_000,
    })
    .toBe("succeeded");
  return mine();
}
