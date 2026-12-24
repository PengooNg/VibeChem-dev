// Pass 3: accessibility scan (axe), small window, languages, clipped text. Screenshots in .cache/fable/shots.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APP, check, done, launch, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const mode = process.argv[2] ?? "day";
const s = seed(0, "two");
const a = await launch(undefined, mode === "small" ? [800, 600] : [1400, 900]);
const { page, menu } = a;
page.setDefaultTimeout(6000);
const axePath = createRequire(createRequire(join(APP, "package.json")).resolve("@axe-core/playwright")).resolve("axe-core/axe.min.js");
await openSeed(a, s);
await menu("run.auto_run");
await menu("run.all");
await until(async () => (await state(page, "val")) === "done", 60_000);
if (mode === "night") await menu("view.toggle_theme");
const LANGUAGE = { ja: "日本語", vi: "Tiếng Việt", zh: "简体中文" }[mode];
if (LANGUAGE !== undefined) {
  await menu("edit.settings");
  await page.waitForTimeout(300);
  await page.locator("select").filter({ hasText: "日本語" }).first().selectOption({ label: LANGUAGE });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
}
const drawer = page.locator('[role="complementary"], aside').last();
const views = {
  canvas: async () => undefined,
  validation: async () => { await select(page, "val"); await menu("block.open_settings"); await page.waitForTimeout(1200); },
  docs: async () => { await page.keyboard.press("Escape"); await select(page, "pls"); await menu("block.docs"); await page.waitForTimeout(1200); },
  settings: async () => { await menu("edit.settings"); await page.waitForTimeout(400); await page.getByRole("dialog").or(page.getByRole("group")).last().getByRole("button").last().click().catch(() => undefined); await page.waitForTimeout(500); },
  report: async () => { await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await select(page, "val"); await menu("file.export_report_html"); await page.waitForTimeout(1500); },
  figures: async () => { await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await select(page, "val"); await menu("file.export_figure"); await page.waitForTimeout(1500); },
  import: async () => { await page.keyboard.press("Escape"); await a.set({ open: [s.csv] }); await menu("file.import_data"); await page.waitForTimeout(2500); },
};
const wanted = process.argv[3]?.split(","); // e.g. `ui_a11y.mjs vi figures`
for (const [name, go] of Object.entries(views)) {
  if (wanted !== undefined && !wanted.includes(name)) continue;
  try {
    await go();
  } catch (error) {
    console.log(`(${name}: ${String(error).split("\n")[0].slice(0, 160)})`);
  }
  await page.waitForTimeout(800); // let the Run/Stop swap finish
  await page.evaluate(readFileSync(axePath, "utf8")); // the page's CSP refuses script tags, as it should
  await shot(page, `${mode}_${name}`);
  await check(`Accessibility: ${name}`, `axe, ${mode}`, async () => {
    const r = await page.evaluate(() => (globalThis.axe === undefined ? null : globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })));
    if (r === null) return [false, "axe did not load"];
    const bad = r.violations.filter((v) => ["critical", "serious"].includes(v.impact));
    return [bad.length === 0, bad.map((v) => `${v.id} x${v.nodes.length}: ${v.nodes[0].target.join(" ").slice(0, 90)}`).join(" ; ")];
  });
  await check(`Layout: ${name}`, `no cut text or control outside the window, ${mode}`, async () => {
    const cut = await page.evaluate(() => {
      const out = [];
      /** Not scrolled past the edge of a list or panel around it. */
      const inView = (e, r) => { for (let p = e.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) { const q = p.getBoundingClientRect(); const y = r.y + r.height / 2; if (y < q.y || y > q.bottom) return false; } return true; };
      for (const e of document.querySelectorAll("button, label, h1, h2, h3, a, [role=tab], select, input, th")) {
        const r = e.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(e).visibility === "hidden") continue;
        if (e.closest(".react-flow__viewport, .sr-only")) continue;
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const text = (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 40);
        const scrolls = (() => { for (let p = e.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) return true; return false; })();
        if ((r.right > innerWidth + 2 || r.left < -2) && !scrolls) out.push(`outside: ${text}`);
        else if (/^(INPUT|SELECT)$/.test(e.tagName) && !scrolls && inView(e, r) && (document.querySelector("[role=dialog]") === null || e.closest("[role=dialog]") !== null) && r.y > 0 && r.bottom < innerHeight && (() => { const q = document.elementFromPoint(r.right - 2, r.y + r.height / 2); return q !== null && q !== e && !e.contains(q) && !q.contains(e); })()) out.push(`field partly covered: ${e.id || text}`);
        else if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 3 && text) out.push(`cut: ${text}`);
        else if (e.tagName === "BUTTON" && top !== null && !e.contains(top) && !top.contains(e) && r.y > 0 && r.bottom < innerHeight && !document.querySelector("[role=dialog], [role=group][aria-label], [data-radix-popper-content-wrapper]") && text) out.push(`covered: ${text}`);
      }
      return [...new Set(out)];
    });
    return [cut.length === 0, `${cut.length}: ${cut.slice(0, 7).join(" | ")}`];
  });
}
void drawer;
await a.app.close().catch(() => undefined);
done();
process.exit(0);
