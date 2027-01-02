// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/diagnostics.spec.ts — the update notice and Help → Copy diagnostics in the real app
// (TASKS.md T5.04). No request leaves the machine: the test build never asks, and the newer version
// comes from a prepared `update-check.json`.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

const APP_DIR = resolve(import.meta.dirname, "..");
const packaged = process.env["VIBECHEM_PACKAGED_APP"];

test("shows a newer version, switches the check off and copies diagnostics", async () => {
  const folder = mkdtempSync(join(tmpdir(), "vibechem-diagnostics-"));
  const settings = join(folder, "update-check.json");
  writeFileSync(
    settings,
    JSON.stringify({
      enabled: true,
      last_check: new Date().toISOString(),
      latest_version: "99.0.0",
    }),
  );
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    VIBECHEM_E2E: "1",
    VIBECHEM_LOG_DIR: join(folder, "logs"),
  };
  delete env["ELECTRON_RENDERER_URL"];
  const profile = `--user-data-dir=${folder}`;
  const app = await electron.launch(
    packaged === undefined
      ? { args: [".", profile], cwd: APP_DIR, env }
      : { executablePath: packaged, args: [profile], env },
  );
  try {
    const page = await app.firstWindow();
    await expect(page.getByText("VibeChem 99.0.0 is available.")).toBeVisible();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "All settings…" }).click();
    await page.getByRole("button", { name: "Updates", exact: true }).click();
    const check = page.getByRole("switch", { name: "Check for updates daily" });
    await expect(check).toHaveAttribute("aria-checked", "true");
    await check.click();
    await expect(check).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(page.getByText("VibeChem 99.0.0 is available.")).toBeHidden();
    expect(JSON.parse(readFileSync(settings, "utf8"))).toMatchObject({ enabled: false });

    // Wait until the engine serves, so its version is in the text (it announces its port first).
    const health = () =>
      page.evaluate(async () => {
        const bridge = globalThis as unknown as {
          vibechem: { engine(): Promise<{ port: number; token: string }> };
        };
        const { port, token } = await bridge.vibechem.engine();
        const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/health`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        return response.status;
      });
    await expect.poll(health, { timeout: 90_000 }).toBe(200);
    await app.evaluate(({ dialog, Menu }) => {
      // The box that confirms the copy would wait for a click.
      dialog.showMessageBox = () => Promise.resolve({ response: 0, checkboxChecked: false });
      const help = Menu.getApplicationMenu()?.items.find((item) => item.role === "help");
      help?.submenu?.items[0]?.click();
    });
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 30_000 })
      .toContain('"diagnostics_version": 1');
    const text = await app.evaluate(({ clipboard }) => clipboard.readText());
    const copied = JSON.parse(text) as Record<string, unknown>;
    expect(copied["engine_version"]).toEqual(expect.any(String));
    expect(copied["cpu_count"]).toEqual(expect.any(Number));
    expect(text).not.toContain(homedir());
    expect(text).not.toContain(JSON.stringify(homedir()).slice(1, -1));

    // Help → Report a problem: the report dialog names the copied report and its diagnostics.
    await app.evaluate(({ Menu }) => {
      const help = Menu.getApplicationMenu()?.items.find((item) => item.role === "help");
      help?.submenu?.items.find((item) => item.id === "help.report_problem")?.click();
    });
    const report = page.getByRole("dialog", { name: "Report a problem" });
    await expect(report).toBeVisible();
    await expect(report.getByRole("button", { name: "Copy report" })).toBeVisible();
    await report.getByText("Technical diagnostics (preview)").click();
    await expect(report.getByTestId("report-preview")).toContainText("## Diagnostics");
  } finally {
    await app.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
