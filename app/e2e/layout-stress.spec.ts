// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/layout-stress.spec.ts — the layout contract of UI_GUIDE.md §0.1 in the real app: the
// start screen and a canvas with the Block panel and the Right drawer open, at four window sizes,
// by Day and Night, in EN/JA/VI/ZH, with large text and 125 % / 150 % zoom; plus axe (WCAG 2.1 AA).
// Elements are found by role, translated name, id and test id, never by style class.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";

import { inspect } from "./pointer";
import { blockPanel, clickAppMenu, nodeOnCanvas, openDrawerTab, openProject, withApp } from "./qa";
import { seedSnvProject } from "./seed";

type Size = readonly [width: number, height: number];
const SIZES: readonly Size[] = [
  [800, 600],
  [1024, 640],
  [1280, 800],
  [1920, 1080],
];
const THEMES = ["daylight", "moonlight"] as const;
const LANGS = ["en", "ja", "vi", "zh"] as const;
type Lang = (typeof LANGS)[number];
/** Text size and zoom beyond the defaults, each tried at the two smaller common sizes. */
const SCALES = [
  { text: "large", zoom: 1 },
  { text: "medium", zoom: 1.25 },
  { text: "large", zoom: 1.5 },
] as const;
const SCALED_SIZES: readonly Size[] = [
  [800, 600],
  [1280, 800],
];

/** Every check is made and reported; one broken size does not hide the next. */
const soft = expect.configure({ soft: true, timeout: 2000 });

/** Known layout waivers (empty — all T7.12 layout defects fixed). */
const KNOWN: readonly { id: string; where: RegExp; finding: RegExp }[] = [];
const reported = new Set<string>();

/** `findings` at `where` without the known defects, which are written to the report. */
function unknown(where: string, findings: string[]): string[] {
  return findings.filter((finding) => {
    const defect = KNOWN.find((known) => known.where.test(where) && known.finding.test(finding));
    if (defect === undefined) return true;
    const seen = `${defect.id} @ ${where}`;
    if (!reported.has(seen)) {
      reported.add(seen);
      test.info().annotations.push({ type: "known layout defect", description: seen });
      console.warn(`known layout defect: ${seen}`);
    }
    return false;
  });
}

const I18N = resolve(import.meta.dirname, "..", "renderer", "src", "i18n");
const STRINGS = Object.fromEntries(
  LANGS.map((lang) => [
    lang,
    JSON.parse(readFileSync(join(I18N, lang, "common.json"), "utf8")) as object,
  ]),
) as Record<Lang, object>;

/** The string of `key` ("settings.title") in `lang`, as the app shows it. */
function text(lang: Lang, key: string): string {
  const found = key
    .split(".")
    .reduce<unknown>(
      (at, part) => (at as Record<string, unknown> | undefined)?.[part],
      STRINGS[lang],
    );
  if (typeof found !== "string") throw new Error(`${lang} has no string ${key}`);
  return found;
}

// A raw key is a top-level group of the string files, a dot and a name (as in qa-9-language).
const GROUPS = [...Object.keys(STRINGS.en), "learn"].join("|");
const RAW_KEY = new RegExp(`(?<![\\w./])(?:${GROUPS})(?:\\.[a-z0-9_]+)+(?![\\w/])`, "g");

/** Every raw key in the page's text, tooltips and screen-reader names included. */
async function rawKeys(window: Page): Promise<string[]> {
  const all = await window.evaluate(() => {
    const names = ["aria-label", "aria-description", "title", "placeholder", "alt"];
    const attributes = [...document.querySelectorAll("*")].flatMap((el) =>
      names.map((name) => el.getAttribute(name) ?? ""),
    );
    return [document.body.textContent ?? "", ...attributes].join("\n");
  });
  return [...new Set(all.match(RAW_KEY) ?? [])];
}

/** Runs in the page: everything that is off screen, cut off or lies on something else. */
function scanLayout(): string[] {
  const out: string[] = [];
  const page = document.documentElement;
  const width = page.clientWidth;
  const height = page.clientHeight;
  if (page.scrollWidth > width + 2)
    out.push(`the page scrolls sideways: ${String(page.scrollWidth)} > ${String(width)}`);

  const name = (el: Element) => {
    const said =
      el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent ?? "";
    return `${el.tagName.toLowerCase()} "${said.trim().slice(0, 30)}"`;
  };
  const rect = (el: Element) => el.getBoundingClientRect();
  const shown = (el: Element) =>
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    rect(el).width > 1 &&
    rect(el).height > 1;
  const overlap = (a: DOMRect, b: DOMRect) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const offScreen = (r: DOMRect) =>
    r.left < -0.5 || r.top < -0.5 || r.right > width + 0.5 || r.bottom > height + 0.5;
  const at = (r: DOMRect) =>
    `[${[r.left, r.top, r.right, r.bottom].map((v) => String(Math.round(v))).join(",")}] in ${String(width)}×${String(height)}`;
  const CONTROL =
    'button, a[href], input, select, textarea, [role="menuitem"], [role="switch"], [role="tab"]';

  // The title bar and the top bar.
  const banner = document.querySelector("#root header");
  if (banner === null) return ["no banner"];
  const controls = [...banner.querySelectorAll(CONTROL)].filter(
    (el) => shown(el) && el.parentElement?.closest(CONTROL) === null,
  );
  // The system draws its window buttons over the right end of the title bar.
  const overlay = (
    navigator as unknown as {
      windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect };
    }
  ).windowControlsOverlay;
  const title = overlay?.visible === true ? overlay.getTitlebarAreaRect() : null;
  controls.forEach((el, i) => {
    const r = rect(el);
    if (offScreen(r)) out.push(`top bar: ${name(el)} is off screen ${at(r)}`);
    if (title !== null && r.top < title.bottom - 1 && r.right > title.right + 0.5)
      out.push(`title bar: ${name(el)} is under the window buttons`);
    for (let up = el.parentElement; up !== null && up !== banner; up = up.parentElement) {
      if (getComputedStyle(up).overflowX === "visible") continue;
      if (r.left < rect(up).left - 1 || r.right > rect(up).right + 1) {
        out.push(`top bar: ${name(el)} is cut off by its row`);
        break;
      }
    }
    if (el.tagName === "BUTTON" && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)
      out.push(`top bar: ${name(el)} does not hold its content`);
    for (const other of controls.slice(i + 1))
      if (overlap(r, rect(other))) out.push(`top bar: ${name(el)} overlaps ${name(other)}`);
  });

  // The light beside the menus: what shows of it stays clear of every menu name.
  const prism = banner.querySelector('[data-testid="prism-art"]');
  if (prism !== null) {
    const clip = rect(prism);
    const menus = [...banner.querySelectorAll('[role="menubar"] [role="menuitem"]')].filter(shown);
    for (const part of [...prism.children].filter(shown)) {
      const r = rect(part);
      const left = Math.max(r.left, clip.left);
      const top = Math.max(r.top, clip.top);
      const visible = new DOMRect(
        left,
        top,
        Math.max(0, Math.min(r.right, clip.right) - left),
        Math.max(0, Math.min(r.bottom, clip.bottom) - top),
      );
      for (const menu of menus)
        if (overlap(visible, rect(menu))) out.push(`the prism art lies on ${name(menu)}`);
    }
  }

  // Cards and dialogs: on screen, nothing in them hangs out or needs a sideways scroll.
  const surfaces = [
    ...document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], aside, [data-testid="start-card"]',
    ),
  ].filter(shown);
  for (const surface of surfaces) {
    const box = rect(surface);
    const label = name(surface);
    if (offScreen(box)) out.push(`${label} is off screen ${at(box)}`);
    for (const el of [surface, ...surface.querySelectorAll("*")]) {
      // A table scrolls sideways by design.
      if (el.closest("table") !== null || el.querySelector("table") !== null) continue;
      if (!["auto", "scroll"].includes(getComputedStyle(el).overflowX)) continue;
      if (shown(el) && el.scrollWidth > el.clientWidth + 2)
        out.push(`${label}: ${name(el)} scrolls sideways`);
    }
    for (const el of surface.querySelectorAll(CONTROL)) {
      if (!shown(el) || el.closest("table") !== null) continue;
      const r = rect(el);
      if (r.left < box.left - 1 || r.right > box.right + 1)
        out.push(`${label}: ${name(el)} hangs out sideways`);
    }
  }

  // The Block panel and the open Right drawer lie beside each other.
  const panel = document.querySelector('[role="dialog"][data-expanded]');
  const drawer = document.querySelector('aside:has([role="tablist"])');
  if (panel !== null && drawer !== null && overlap(rect(panel), rect(drawer)))
    out.push(`the Block panel ${at(rect(panel))} lies under the drawer ${at(rect(drawer))}`);
  return [...new Set(out)];
}

const checkLayout = (window: Page, where: string) =>
  soft
    .poll(async () => unknown(where, await window.evaluate(scanLayout)), { message: where })
    .toEqual([]);

/** Set the window's content size and the zoom, and wait until the page has laid itself out. */
async function setWindow(app: ElectronApplication, window: Page, [w, h]: Size, zoom = 1) {
  const got = await app.evaluate(
    ({ BrowserWindow }, [width, height, factor]) => {
      const main = BrowserWindow.getAllWindows()[0];
      main?.webContents.setZoomFactor(factor ?? 1);
      main?.setContentSize(width ?? 0, height ?? 0);
      return main?.getContentSize();
    },
    [w, h, zoom],
  );
  // A smaller screen caps the window (macOS runners): the check then runs at what it gave.
  const [width = w] = got ?? [];
  if (width !== w) {
    test.info().annotations.push({
      type: "screen",
      description: `${String(w)}×${String(h)} capped to width ${String(width)}`,
    });
  }
  await window.waitForFunction((css) => Math.abs(globalThis.innerWidth - css) <= 2, width / zoom);
  // Resize observers, then React, then the next paint.
  await window.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
      }),
  );
}

/** The app's preferences, as All settings writes them; the page follows its storage event. */
async function setPrefs(window: Page, prefs: { font_size?: string; motion?: string }) {
  await window.evaluate((next) => {
    const key = "vibechem.prefs";
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as object;
    localStorage.setItem(key, JSON.stringify({ ...saved, ...next }));
    dispatchEvent(new StorageEvent("storage", { key }));
  }, prefs);
}

async function setTextSize(window: Page, size: "medium" | "large") {
  await setPrefs(window, { font_size: size });
  const px = size === "large" ? "18px" : "16px";
  await expect(window.locator("html")).toHaveCSS("font-size", px);
}

async function setTheme(app: ElectronApplication, window: Page, theme: (typeof THEMES)[number]) {
  const html = window.locator("html");
  if ((await html.getAttribute("data-theme")) !== theme) {
    await clickAppMenu(app, "view.toggle_theme");
  }
  await expect(html).toHaveAttribute("data-theme", theme);
  // Colours are only right once the Day/Night reveal is over.
  await expect(html).not.toHaveAttribute("data-theme-transition", /./);
}

const settingsButton = (window: Page, lang: Lang) =>
  window
    .getByRole("banner")
    .getByRole("button", { name: text(lang, "settings.title"), exact: true });

/** Pick `next` in the Settings popover of a page that shows `current`. */
async function setLanguage(window: Page, current: Lang, next: Lang) {
  await settingsButton(window, current).click();
  await window.locator('select:has(option[value="ja"])').selectOption(next);
  await expect(window.locator("html")).toHaveAttribute("lang", next);
  await window.keyboard.press("Escape");
  await expect(window.locator('select:has(option[value="ja"])')).toHaveCount(0);
}

/** The Settings popover and the All settings dialog fit, with the way out on screen. */
async function checkSettings(window: Page, lang: Lang, where: string) {
  await settingsButton(window, lang).click();
  const popover = window.getByRole("dialog", { name: text(lang, "settings.title"), exact: true });
  await expect(popover).toBeVisible();
  await checkLayout(window, `${where}: Settings popover`);
  // By keyboard: a popover that runs off the window is reported above, and the run goes on.
  await popover.getByRole("button", { name: text(lang, "settings.all.open") }).press("Enter");
  const dialog = window.getByRole("dialog", { name: text(lang, "settings.all.title") });
  await expect(dialog).toBeVisible();
  await soft(
    dialog.getByRole("button", { name: text(lang, "settings.all.close"), exact: true }),
    `${where}: Close of All settings`,
  ).toBeInViewport({ ratio: 1 });
  await checkLayout(window, `${where}: All settings`);
  soft(await rawKeys(window), `${where}: All settings`).toEqual([]);
  await window.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

/** Every axe violation of WCAG 2.0 and 2.1, levels A and AA, on the whole page. */
async function checkAxe(window: Page, where: string) {
  // Legacy mode: Electron cannot open the blank page axe otherwise collects its results in.
  const { violations, passes } = await new AxeBuilder({ page: window })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(passes.map((p) => p.id)).toContain("button-name"); // the scan saw the page
  const found = violations.map(
    (v) => `${v.id} (${String(v.impact)}): ${v.nodes.map((n) => n.html).join(" | ")}`,
  );
  soft(found, where).toEqual([]);
}

/** No heading of the Block library is cut short or wider than the library. */
async function checkLibraryHeadings(window: Page, lang: Lang, where: string) {
  const library = window.getByRole("complementary", {
    name: text(lang, "library.title"),
    exact: true,
  });
  const headings = library.getByRole("heading");
  expect(await headings.count()).toBeGreaterThan(0);
  const cut = await headings.evaluateAll((elements) =>
    elements
      .flatMap((heading) => [heading, ...heading.querySelectorAll("*")])
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent),
  );
  soft(cut, `${where}: library headings`).toEqual([]);
}

// Each test is one app walked through many states; a slow runner needs more than the usual 2 min.
test.describe.configure({ timeout: 300_000 });

test("start screen: sizes, Day and Night, four languages, large text and zoom, axe", async () => {
  await withApp(async (_folder, launch) => {
    const { app, window } = await launch();
    await setPrefs(window, { motion: "reduced" });
    // The resource chip has its first reading (before it, its name and text differ).
    await expect(window.getByTestId("meter-cpu")).toContainText(/\d+%/, { timeout: 30_000 });
    await expect(window.getByTestId("start-card")).toBeVisible();

    await test.step("four window sizes by Day and by Night, and axe", async () => {
      for (const theme of THEMES) {
        await setTheme(app, window, theme);
        for (const size of SIZES) {
          await setWindow(app, window, size);
          await checkLayout(window, `${theme}, ${size.join("×")}`);
        }
        await checkAxe(window, `axe, start screen, ${theme}`);
      }
      // The widest window has room for the light, so its check above looked at something.
      // macOS has its menu at the top of the screen, so no menu row and no light there.
      if (process.platform !== "darwin") {
        await expect(window.getByTestId("prism-art").locator("svg")).toBeVisible();
      }
      await setTheme(app, window, "daylight");
    });

    let current: Lang = "en";
    await test.step("four languages", async () => {
      for (const lang of LANGS) {
        await setLanguage(window, current, lang);
        current = lang;
        for (const size of SIZES) {
          await setWindow(app, window, size);
          const where = `${lang}, ${size.join("×")}`;
          await checkLayout(window, where);
          await checkLibraryHeadings(window, lang, where);
        }
        await setWindow(app, window, SIZES[0] as Size);
        soft(await rawKeys(window), `${lang}: start screen`).toEqual([]);
        await checkSettings(window, lang, `${lang}, 800×600`);
      }
    });

    await test.step("large text and zoom", async () => {
      for (const lang of LANGS) {
        await setLanguage(window, current, lang);
        current = lang;
        for (const { text: size, zoom } of SCALES) {
          await setTextSize(window, size);
          for (const scaled of SCALED_SIZES) {
            await setWindow(app, window, scaled, zoom);
            const where = `${lang}, ${scaled.join("×")}, ${size} text, zoom ${String(zoom)}`;
            await checkLayout(window, where);
            await checkSettings(window, lang, where);
          }
          await setWindow(app, window, SIZES[2] as Size);
        }
        await setTextSize(window, "medium");
      }
    });
  });
});

test("canvas with the Block panel and the drawer open: sizes, themes, languages, zoom, axe", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await setPrefs(window, { motion: "reduced" });
    await seedSnvProject(window, folder);
    await openProject(window);
    await window.getByRole("button", { name: "Run", exact: true }).click();
    const snv = nodeOnCanvas(window, "nd_snv");
    await expect(snv.locator('[data-state="done"]')).toBeVisible({ timeout: 90_000 });
    await expect(window.getByTestId("meter-cpu")).toContainText(/\d+%/, { timeout: 30_000 });
    // "SNV" is the block's name in every language.
    const panel = blockPanel(window);
    await inspect(window, snv.getByText("SNV", { exact: true }), panel);
    const results = await openDrawerTab(window, "Results");
    await expect(results.getByRole("img")).toBeVisible({ timeout: 30_000 });

    // On a narrow canvas the card opened last takes the other's place (App.tsx), so each is checked
    // as the one in front; it is opened on a wide window, where both fit.
    const CARDS = ["panel", "drawer"] as const;
    const drawerOf = (lang: Lang) =>
      window.getByRole("complementary", { name: text(lang, "right_drawer.title") });
    const closeOf = (card: (typeof CARDS)[number], lang: Lang) =>
      (card === "panel" ? panel : drawerOf(lang)).getByRole("button", {
        name: text(lang, `${card === "panel" ? "panel" : "right_drawer"}.close`),
        exact: true,
      });
    const show = async (card: (typeof CARDS)[number], lang: Lang) => {
      await setWindow(app, window, SIZES[3] as Size);
      if (card === "drawer") {
        await window.locator("#right-drawer-tab-results").click();
      } else {
        if ((await drawerOf(lang).getByRole("tablist").count()) > 0) {
          await closeOf("drawer", lang).click();
          await expect(drawerOf(lang).getByRole("tablist")).toHaveCount(0);
        }
        if (!(await panel.isVisible())) {
          await inspect(window, snv.getByText("SNV", { exact: true }), panel);
        }
      }
      await expect(closeOf(card, lang)).toBeVisible();
    };
    /** The card in front stays whole, with its close button on screen. */
    const checkCard = async (card: (typeof CARDS)[number], lang: Lang, where: string) => {
      const place = `${card}, ${where}`;
      await checkLayout(window, place);
      // Where the header is known to cut it off, the scan above has reported it.
      const cutOff = KNOWN.some(
        (known) => known.id === "block-panel-header-buttons-cut-off" && known.where.test(place),
      );
      if (cutOff) return;
      await soft(closeOf(card, lang), `${place}: close button`).toBeInViewport({ ratio: 1 });
    };

    await test.step("four window sizes by Day and by Night, and axe", async () => {
      for (const theme of THEMES) {
        await setTheme(app, window, theme);
        for (const card of CARDS) {
          await show(card, "en");
          for (const size of SIZES) {
            await setWindow(app, window, size);
            await checkCard(card, "en", `${theme}, ${size.join("×")}`);
          }
        }
        // Both cards, side by side.
        await setWindow(app, window, SIZES[2] as Size);
        await expect(panel).toBeVisible();
        await expect(drawerOf("en").getByRole("img")).toBeVisible();
        await checkAxe(window, `axe, canvas, ${theme}`);
      }
      await setTheme(app, window, "daylight");
    });

    await test.step("large text and zoom", async () => {
      for (const card of CARDS) {
        await show(card, "en");
        for (const { text: size, zoom } of SCALES) {
          await setTextSize(window, size);
          for (const scaled of SCALED_SIZES) {
            await setWindow(app, window, scaled, zoom);
            const where = `${scaled.join("×")}, ${size} text, zoom ${String(zoom)}`;
            await checkCard(card, "en", where);
          }
        }
        await setTextSize(window, "medium");
      }
    });

    await test.step("four languages", async () => {
      let current: Lang = "en";
      for (const lang of LANGS) {
        await setWindow(app, window, SIZES[2] as Size);
        await setLanguage(window, current, lang);
        current = lang;
        for (const card of CARDS) {
          await show(card, lang);
          for (const size of SCALED_SIZES) {
            await setWindow(app, window, size);
            const where = `${lang}, ${size.join("×")}`;
            await checkCard(card, lang, where);
            await checkLibraryHeadings(window, lang, where);
          }
        }
        soft(await rawKeys(window), `${lang}: canvas, panel, drawer`).toEqual([]);
      }
    });
  });
});
