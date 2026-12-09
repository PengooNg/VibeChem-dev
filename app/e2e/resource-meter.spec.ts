// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/resource-meter.spec.ts — T4.09c e2e: top-bar CPU / RAM (/ GPU) resource meter
// becomes visible and receives live `system.usage` WebSocket updates with hover tooltip.
import { resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";

const APP_DIR = resolve(import.meta.dirname, "..");

test("resource meter is visible in the top bar and updates from live system.usage events", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await roomy(app);
    const meter = window.getByTestId("resource-meter");
    await expect(meter).toBeVisible({ timeout: 90_000 });

    const cpu = window.getByTestId("meter-cpu");
    const ram = window.getByTestId("meter-ram");
    await expect(cpu).toBeVisible();
    await expect(ram).toBeVisible();

    // Live `system.usage` events arrive ~1 s after WebSocket auth; wait until numeric % appears.
    await expect(cpu).toContainText(/\d+%/, { timeout: 15_000 });
    await expect(ram).toContainText(/\d+%/, { timeout: 15_000 });

    // Hovering CPU opens the Radix tooltip (C8 400 ms delay) showing CPU, cores and RAM GB.
    await cpu.hover();
    const tip = window.getByRole("tooltip");
    await expect(tip).toBeVisible({ timeout: 5_000 });
    await expect(tip).toContainText(/CPU \d+ % · \d+ \/ \d+ cores · RAM [\d.]+ \/ [\d.]+ GB/);

    // Verify no horizontal layout shift on the meter container across updates (C16).
    const boxBefore = await meter.boundingBox();
    expect(boxBefore).not.toBeNull();
    await window.waitForTimeout(1200);
    const boxAfter = await meter.boundingBox();
    expect(boxAfter).not.toBeNull();
    if (boxBefore !== null && boxAfter !== null) {
      expect(Math.abs(boxAfter.width - boxBefore.width)).toBeLessThanOrEqual(1);
    }
  } finally {
    await app.close();
  }
});
