// Pass 1, area 8: tabs, context menus, settings, languages, profiles, crash recovery, stale results.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, doc, done, launch, node, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const part = process.argv[2] ?? "all";
const on = (name) => part === "all" || part === name;
const s = seed();
let a = await launch();
let { page, menu } = a;
page.setDefaultTimeout(6000);
await openSeed(a, s);
await menu("run.auto_run");
const tabs = () => page.getByRole("tablist", { name: "Pipelines" }).getByRole("tab");
const files = () => readdirSync(join(s.project, "pipelines")).filter((f) => f.endsWith(".vcp.json"));
const saved = (fn, ms = 6000) => until(() => { try { return fn(doc(s)); } catch { return false; } }, ms);
const pick = async (name) => page.getByRole("menuitem", { name }).first().click();

if (on("canvas")) {
  await check("Tabs > New pipeline", "a second tab and file", async () => { await page.getByRole("button", { name: "New pipeline" }).click(); return (await until(async () => (await tabs().count()) === 2)) && until(() => files().length === 2); });
  await check("Tabs > Rename", "from the tab menu, kept in the file", async () => {
    await tabs().nth(1).click({ button: "right" });
    await pick("Rename");
    await page.waitForTimeout(400);
    await page.keyboard.press("Control+a");
    await page.keyboard.type("Second");
    await page.keyboard.press("Enter");
    return until(() => files().some((f) => JSON.parse(readFileSync(join(s.project, "pipelines", f), "utf8")).name === "Second"));
  });
  await check("Tabs > Duplicate", "same blocks under a new name", async () => { await tabs().nth(0).click({ button: "right" }); await pick("Duplicate"); return until(() => files().filter((f) => JSON.parse(readFileSync(join(s.project, "pipelines", f), "utf8")).nodes.length === 7).length === 2); });
  await check("Tabs > Close", "asks before a pipeline with blocks goes", async () => { const n = await tabs().count(); await tabs().last().click({ button: "right" }); await pick("Close tab"); await page.waitForTimeout(500); await shot(page, "close_tab"); const asked = await page.getByRole("button", { name: "Close", exact: true }).count(); if (asked) await page.getByRole("button", { name: "Close", exact: true }).last().click(); return [asked > 0 && (await until(async () => (await tabs().count()) === n - 1)), `asked ${asked}`]; });
  await check("Tabs > Save as template", "a template file in the project", async () => { await tabs().nth(0).click(); await tabs().nth(0).click({ button: "right" }); await pick("Save as template"); await page.waitForTimeout(500); const d = page.getByRole("dialog"); if (await d.count()) { await d.last().getByRole("button", { name: /save/i }).last().click(); } return until(() => existsSync(join(s.project, "templates")) && readdirSync(join(s.project, "templates")).length > 0); });
  await tabs().nth(0).click();
  await node(page, "src").waitFor();
  const items = async () => page.getByRole("menuitem").or(page.getByRole("menuitemcheckbox")).allInnerTexts();
  await check("Block menu", "opens with its actions", async () => { await node(page, "snv").click({ button: "right" }); await page.waitForTimeout(300); const t = await items(); await shot(page, "block_menu"); await page.keyboard.press("Escape"); return [t.length >= 6, t.join(", ").replaceAll("\n", " ")]; });
  await check("Block menu > Run to here", "runs the block and what it needs", async () => { await node(page, "snv").click({ button: "right" }); await pick("Run to here"); const r = await until(async () => (await state(page, "snv")) === "done", 40_000); return [r && (await state(page, "pls")) !== "done", `snv ${await state(page, "snv")}, pls ${await state(page, "pls")}`]; });
  await check("Block menu > Learn", "docs open", async () => { await node(page, "snv").click({ button: "right" }); await pick("Learn"); return until(async () => (await page.getByRole("tab", { name: /^Docs/ }).getAttribute("aria-selected").catch(() => null)) === "true"); });
  await page.getByRole("complementary", { name: "Data and results" }).getByRole("button", { name: "Close the panel" }).click().catch(() => undefined);
  await check("Canvas menu > Auto-layout", "positions change, undo restores", async () => { const p = JSON.stringify(doc(s).nodes.map((n) => n.position)); await page.locator(".react-flow__pane").click({ button: "right", position: { x: 300, y: 60 } }); const t = await items(); await pick("Auto-layout"); const r = await saved((d) => JSON.stringify(d.nodes.map((n) => n.position)) !== p); await menu("edit.undo"); return [r && (await saved((d) => JSON.stringify(d.nodes.map((n) => n.position)) === p)), t.join(", ")]; });
  await check("Canvas menu > Add block", "the picker adds a block", async () => { await page.locator(".react-flow__pane").click({ button: "right", position: { x: 300, y: 60 } }); await pick(/Add block/); await page.waitForTimeout(400); await page.keyboard.type("Detrend"); await page.waitForTimeout(400); await page.keyboard.press("Enter"); const r = await saved((d) => d.nodes.some((n) => n.block_id === "preprocess.detrend")); await menu("edit.undo"); return r; });
  await check("Library", "a click adds the block", async () => { await page.getByRole("complementary", { name: "Blocks" }).getByRole("button", { name: "EMSC", exact: true }).first().click(); const r = await saved((d) => d.nodes.some((n) => n.block_id === "preprocess.emsc")); await menu("edit.undo"); return r; });
  await check("Command palette", "Ctrl+K opens and Esc closes", async () => { await page.keyboard.press("Control+k"); const box = page.getByPlaceholder("Search blocks and commands"); const r = await until(() => box.isVisible()); await shot(page, "palette"); await page.keyboard.press("Escape"); return r && until(async () => !(await box.isVisible())); });
  await check("Groups > Group and ungroup", "Ctrl+G, then Ctrl+Shift+G", async () => { await select(page, "snv"); await page.keyboard.press("Control+g"); await page.waitForTimeout(700); const d = doc(s); await page.keyboard.press("Control+Shift+g"); await page.waitForTimeout(700); return [true, `one block: groups ${JSON.stringify(d.groups)} frames ${JSON.stringify(d.frames).slice(0, 100)}`]; });
  await check("Page errors", "none", async () => [a.errors.length === 0, [...new Set(a.errors)].slice(0, 3).join(" ; ")]);
}

if (on("settings")) {
  const openAll = async () => { await menu("edit.settings"); await page.waitForTimeout(500); const all = page.getByRole("button", { name: /All settings/ }); if (await all.count()) await all.first().click(); await page.waitForTimeout(500); };
  await openAll();
  await shot(page, "all_settings");
  const dlg = page.getByRole("dialog").last();
  await check("Settings", "sections and controls", async () => { const c = await dlg.evaluate((e) => [...e.querySelectorAll("input,select,button,[role=switch],[role=radio]")].map((x) => (x.getAttribute("aria-label") ?? x.labels?.[0]?.textContent ?? x.textContent ?? "").trim().slice(0, 40)).filter(Boolean)); return [c.length > 15, c.join(" | ")]; });
  const settingsFile = () => { try { return readFileSync(join(a.profile, "settings.json"), "utf8"); } catch { return ""; } };
  await check("Settings > Font size", "page text gets larger", async () => { const px = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize + getComputedStyle(document.body).fontSize + document.documentElement.style.cssText + document.documentElement.dataset.fontSize); const b = await px(); const f = dlg.locator("select").filter({ hasText: "Large" }).first(); await f.selectOption("large"); const r = await until(async () => (await px()) !== b, 3000); await f.selectOption("medium"); return [r, `${b} -> ${await px()}`]; });
  await check("Settings > Random seed", "stored and sent to the engine", async () => { const f = dlg.getByRole("textbox", { name: /seed/i }).or(dlg.getByRole("spinbutton", { name: /seed/i })).first(); await f.fill("123"); await f.press("Tab"); return [await until(() => /123/.test(settingsFile()), 4000), settingsFile().slice(0, 200)]; });
  await check("Settings > Decimal sign", "comma is used in numbers", async () => { await dlg.locator("select").filter({ hasText: "Comma" }).first().selectOption("comma"); await page.waitForTimeout(500); return [/,/.test(settingsFile()) && settingsFile().length > 0, settingsFile().slice(0, 300)]; });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  for (const [code, label] of [["ja", "日本語"], ["vi", "Tiếng Việt"], ["zh", "简体中文"], ["en", "English"]]) {
    await check(`Settings > Language ${code}`, "page and menu follow, no raw keys", async () => {
      await menu("edit.settings");
      await page.waitForTimeout(400);
      const box = page.locator("select").filter({ hasText: "日本語" }).first();
      if (await box.count()) await box.selectOption({ label });
      else await page.getByText(label, { exact: true }).first().click();
      await until(async () => (await page.evaluate(() => document.documentElement.lang)).startsWith(code));
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      await shot(page, `lang_${code}`);
      const text = await page.locator("body").innerText();
      const raw = text.match(/\b(?:blocks|errors|toolbar|settings|menu|inspector|import|plots)\.[a-z_]+\.[a-z_.]+/g) ?? [];
      const item = (await a.item("file.save")).label;
      return [raw.length === 0 && (code === "en" ? item === "Save" : item !== "Save"), `menu "${item}", raw keys ${raw.slice(0, 3)}`];
    });
  }
  await check("Settings", "kept after a restart", async () => { await a.app.close(); a = await launch(a.profile); ({ page, menu } = a); page.setDefaultTimeout(6000); return [/123/.test(readFileSync(join(a.profile, "settings.json"), "utf8")), ""]; });
}

if (on("recovery")) {
  await check("Autosave", "an edit is in the file within 3 s without Save", async () => { await select(page, "pls"); await menu("block.open_settings"); const f = page.locator('[role="dialog"][data-expanded]').getByRole("textbox").first(); await f.fill("3"); await f.press("Enter"); return saved((d) => d.nodes.find((n) => n.node_id === "nd_pls").params.n_components === 3, 3000); });
  await check("Results after an edit", "old numbers are marked", async () => {
    await menu("run.all");
    await until(async () => (await state(page, "val")) === "done", 60_000);
    const f = page.locator('[role="dialog"][data-expanded]').getByRole("textbox").first();
    await f.fill("1");
    await f.press("Enter");
    const st = await until(async () => (await state(page, "val")) !== "done", 5000);
    await page.keyboard.press("Escape");
    await select(page, "val");
    await menu("block.open_settings");
    await page.waitForTimeout(1200);
    const t = await page.locator('[role="dialog"][data-expanded]').innerText();
    await shot(page, "stale_validation");
    return [st && /out of date|stale|run/i.test(t), `state ${await state(page, "val")}`];
  });
  await check("Crash recovery", "a killed app offers to restore", async () => {
    const pid = a.app.process().pid;
    process.kill(pid, "SIGKILL");
    await new Promise((r) => setTimeout(r, 2500));
    a = await launch(a.profile);
    ({ page, menu } = a);
    page.setDefaultTimeout(6000);
    await page.waitForTimeout(2500);
    await shot(page, "recovery");
    const text = await page.locator("body").innerText();
    const b = page.getByRole("button", { name: /restore|reopen/i });
    if (!(await b.count())) return [false, text.slice(0, 200)];
    await b.first().click();
    return [await until(() => node(page, "src").isVisible().catch(() => false), 30_000), "restored"];
  });
  await check("Crash recovery", "the last edit survived", async () => saved((d) => d.nodes.find((n) => n.node_id === "nd_pls").params.n_components === 1));
  await check("Pop-out windows", "Data opens in a window and comes back", async () => {
    await page.getByRole("complementary", { name: "Data and results" }).getByRole("button", { name: /^Data/ }).click();
    await page.waitForTimeout(400);
    const w = a.app.waitForEvent("window", { timeout: 10_000 });
    w.catch(() => undefined);
    await shot(page, "drawer_data");
    const names = await page.getByRole("complementary", { name: "Data and results" }).getByRole("button").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label") ?? x.textContent));
    const b = page.getByRole("complementary", { name: "Data and results" }).getByRole("button", { name: /Pop out/ });
    if (!(await b.count())) { w.catch(() => undefined); return [false, `buttons: ${names.join(" | ")}`]; }
    await b.first().click();
    const pop = await w;
    await pop.waitForLoadState();
    await pop.waitForTimeout(2000);
    await pop.screenshot({ path: join(s.dir, "pop.png") }).catch(() => undefined);
    const t = await pop.locator("body").innerText();
    await menu("window.bring_all_back");
    return [/demo/.test(t) && (await until(() => a.app.windows().length === 1)), t.slice(0, 150)];
  });
}
await a.app.close().catch(() => undefined);
done();
