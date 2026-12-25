// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/qa-9-language.spec.ts — QA.md §9.1 item 9: the language is switched EN → JA → VI → 简体中文
// → EN; each time the screens show that language's strings and no raw i18n key. (That every key exists
// in all four languages is `pnpm check:i18n`.)
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { inspect } from "./pointer";
import { blockPanel, clickAppMenu, nodeOnCanvas, openProject, withApp } from "./qa";
import { seedSnvProject } from "./seed";

const I18N = resolve(import.meta.dirname, "..", "renderer", "src", "i18n");
const strings = (lang: string) =>
  JSON.parse(readFileSync(join(I18N, lang, "common.json"), "utf8")) as Record<
    string,
    Record<string, unknown>
  >;

// A raw key is a top-level group of the string files, a dot and a name: `project.open`.
const GROUPS = [...Object.keys(strings("en")), "learn"].join("|");
const RAW_KEY = new RegExp(`(?<![\\w./])(?:${GROUPS})(?:\\.[a-z0-9_]+)+(?![\\w/])`, "g");

/** Every raw key in the page's text, including what only a tooltip or a screen reader shows. */
async function rawKeys(window: Page): Promise<string[]> {
  const text = await window.evaluate(() => {
    const names = ["aria-label", "aria-description", "title", "placeholder", "alt"];
    const attributes = [...document.querySelectorAll("*")].flatMap((el) =>
      names.map((name) => el.getAttribute(name) ?? ""),
    );
    return [document.body.textContent ?? "", ...attributes].join("\n");
  });
  return [...new Set(text.match(RAW_KEY) ?? [])];
}

test("EN, JA, VI and ZH show translated strings and no raw keys", async () => {
  // The check itself finds a key and leaves file names and sentences alone.
  expect("Open project.open now".match(RAW_KEY)).toEqual(["project.open"]);
  expect("my.project.json of this project. Done".match(RAW_KEY)).toBeNull();

  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await seedSnvProject(window, folder);
    await openProject(window);
    await window.getByRole("button", { name: "Run", exact: true }).click();
    const snv = nodeOnCanvas(window, "nd_snv");
    await expect(snv.locator('[data-state="done"]')).toBeVisible({ timeout: 90_000 });
    const language = window.locator('select:has(option[value="ja"])');
    let current = "en";
    for (const lang of ["ja", "vi", "zh", "en"]) {
      // The Block panel, all of its settings shown ("SNV" is the block's name in every language).
      const panel = blockPanel(window);
      await inspect(window, snv.getByText("SNV", { exact: true }), panel);
      // "More settings"; the ? buttons beside the settings fold too, but are named by a label.
      await panel.locator("button[aria-expanded]:not([aria-label])").click();
      const text = strings(lang);
      const label = (group: string, key: string) => String(text[group]?.[key]);
      const settings = String(strings(current)["settings"]?.["title"]);
      await window.getByRole("button", { name: settings, exact: true }).click();
      current = lang;
      await language.selectOption(lang);
      await expect(window.locator("html")).toHaveAttribute("lang", lang);
      await expect(
        window.getByRole("button", { name: label("project", "open"), exact: true }),
      ).toBeVisible();
      expect(await rawKeys(window), `${lang}: canvas, Block panel, settings`).toEqual([]);
      await window.keyboard.press("Escape"); // the settings lie over the Right drawer

      // The Right drawer: its icons while closed, then each tab with the SNV block selected.
      for (const tab of ["data", "results", "docs", "problems"]) {
        await window.locator(`#right-drawer-tab-${tab}`).click();
        await expect(window.locator(`#right-drawer-tab-${tab}`)).toHaveAttribute(
          "aria-selected",
          "true",
        );
        // The Docs text is loaded on demand.
        if (tab === "docs") await expect(window.locator("[data-learn-panel]")).toBeVisible();
        expect(await rawKeys(window), `${lang}: Right drawer, ${tab}`).toEqual([]);
      }
      await window
        .getByRole("button", {
          name: String((text["right_drawer"] as Record<string, unknown>)["close"]),
          exact: true,
        })
        .last()
        .click();
      // The Jobs panel, under the CPU · RAM button of the top bar.
      const meter = window.getByTestId("resource-meter").locator('button[aria-haspopup="dialog"]');
      await meter.click();
      await expect(meter).toHaveAttribute("aria-expanded", "true");
      expect(await rawKeys(window), `${lang}: Jobs panel`).toEqual([]);
      await meter.click();
      await expect(meter).toHaveAttribute("aria-expanded", "false");
      // The Figure composer, from the native menu.
      await clickAppMenu(app, "file.export_figure");
      const composer = window.getByRole("dialog", {
        name: String((text["plots"]?.["figure"] as Record<string, unknown>)["modal_title"]),
      });
      await expect(composer).toBeVisible();
      expect(await rawKeys(window), `${lang}: Figure composer`).toEqual([]);
      await window.keyboard.press("Escape");
      await expect(composer).toHaveCount(0);
    }
  });
});
