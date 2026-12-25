// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/qa-7-cancel.spec.ts — QA.md §9.1 item 7: a long run is cancelled with Stop and the app
// answers within 1 s.
import { expect, test } from "@playwright/test";

import { engineEvents, openProject, withApp } from "./qa";
import { seedSnvProject } from "./seed";

test("cancelling a long run: the app answers within 1 s and the run ends cancelled", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await seedSnvProject(window, folder, { longRun: true });
    await openProject(window);
    const events = await engineEvents(window);
    await window.getByRole("button", { name: "Run", exact: true }).click();
    await expect(window.getByTestId("progress-pill")).toContainText("Running", { timeout: 30_000 });

    await window.getByRole("button", { name: "Stop", exact: true }).click();
    // While the engine winds the run down, a click is answered at once.
    await window.getByRole("button", { name: "Settings" }).click({ timeout: 1000 });
    await expect(window.getByRole("dialog", { name: "Settings" })).toBeVisible({ timeout: 1000 });

    await expect
      .poll(async () => (await events()).find((e) => e.type === "run.finished")?.data["status"], {
        timeout: 30_000,
      })
      .toBe("cancelled");
    // The one button is Run again.
    await expect(window.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
    await expect(window.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  });
});
