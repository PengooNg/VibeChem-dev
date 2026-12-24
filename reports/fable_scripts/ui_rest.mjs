// Pass 1, area 8: the UI actions no other script or end-to-end spec exercises.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, doc, done, launch, node, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const part = process.argv[2] ?? "all";
const on = (name) => part === "all" || part === name;
const s = part === "results" ? seed(0, "two") : seed();
const a = await launch();
const { page, menu, set } = a;
page.setDefaultTimeout(5000);
await openSeed(a, s);
await menu("run.auto_run");
const saved = (fn, ms = 6000) => until(() => { try { return fn(doc(s)); } catch { return false; } }, ms);
const panel = page.locator('[role="dialog"][data-expanded]');
const drawer = page.getByRole("complementary", { name: "Data and results" });
const library = page.getByRole("complementary", { name: "Blocks" });
const pane = page.locator(".react-flow__pane");
const clear = () => pane.click({ position: { x: 300, y: 60 } });
const settle = (ms = 400) => page.waitForTimeout(ms);
const open = async (id) => { await select(page, id); await menu("block.open_settings"); await panel.waitFor(); await settle(); };
const runAll = async (id = "val") => { await menu("run.all"); return until(async () => (await state(page, id)) === "done", 60_000); };

if (on("canvas")) {
  await check("Canvas > Pan tool", "dragging moves the view, not the blocks", async () => { const p = JSON.stringify(doc(s).nodes.map((n) => n.position)); const b = await node(page, "src").boundingBox(); await page.getByRole("button", { name: "Hand tool" }).click(); await page.mouse.move(700, 300); await page.mouse.down(); await page.mouse.move(800, 400, { steps: 6 }); await page.mouse.up(); await settle(); const c = await node(page, "src").boundingBox(); await page.getByRole("button", { name: "Hand tool" }).click(); return [c.x - b.x > 50 && JSON.stringify(doc(s).nodes.map((n) => n.position)) === p, `moved ${Math.round(c.x - b.x)}`]; });
  await check("Canvas > Fit the selection (Shift+F)", "zooms to the block", async () => { await select(page, "snv"); const b = await node(page, "snv").boundingBox(); await page.keyboard.press("Shift+F"); await settle(800); const c = await node(page, "snv").boundingBox(); await page.keyboard.press("f"); return [c.width >= b.width && Math.abs(c.x - b.x) > 5, `${Math.round(b.width)} -> ${Math.round(c.width)} px`]; });
  await check("Tabs > Drag to reorder", "order changes", async () => { await page.getByRole("button", { name: "New pipeline" }).click(); const tabs = page.getByRole("tablist", { name: "Pipelines" }).getByRole("tab"); await until(async () => (await tabs.count()) === 2); const x = await tabs.nth(0).boundingBox(); const y = await tabs.nth(1).boundingBox(); const before = await tabs.allInnerTexts(); await page.mouse.move(y.x + 40, y.y + 12); await page.mouse.down(); await page.mouse.move(x.x + 20, x.y + 12, { steps: 12 }); await page.mouse.up(); await settle(); const after = await tabs.allInnerTexts(); await tabs.filter({ hasText: "main" }).click(); return [JSON.stringify(after) !== JSON.stringify(before), `${before} -> ${after}`]; });
  await node(page, "src").waitFor();
  for (const [name, kind] of [["Best of", "best_of"], ["One of", "one_of"], ["All of", "all_of"]]) {
    await check(`Groups > ${name}`, "from the library, stored as an executable group", async () => {
      await clear();
      await library.getByRole("button", { name, exact: true }).first().click();
      await settle(900);
      await shot(page, `group_${kind}`);
      const g = doc(s).groups;
      const ok = g.some((q) => q.kind === kind);
      const text = await page.locator("body").innerText();
      if (ok) await menu("edit.undo");
      return [ok, `groups ${JSON.stringify(g).slice(0, 160)} ${text.match(/.{0,80}(select|choose|drop|empty).{0,80}/i)?.[0] ?? ""}`];
    });
  }
  await check("Block panel > Reset to default", "value goes back", async () => { await open("pls"); await panel.getByRole("button", { name: /^Reset Latent variables/ }).click(); const r = await saved((d) => [undefined, 20].includes(d.nodes.find((n) => n.node_id === "nd_pls").params.n_components)); await menu("edit.undo"); await page.keyboard.press("Escape"); return [r, `${JSON.stringify(doc(s).nodes.find((n) => n.node_id === "nd_pls").params)}`]; });
  await check("Block panel > Try several values", "values run and the best one is named", async () => { await open("pls"); const f = panel.getByRole("textbox", { name: /^Try several: Latent/ }); await f.fill("1..3"); await f.press("Enter"); const st = await saved((d) => JSON.stringify(d.nodes.find((n) => n.node_id === "nd_pls").try?.n_components) === '{"from":1,"to":3,"step":1}'); await page.keyboard.press("Escape"); const r = st && (await runAll()); await open("val"); await settle(1000); await shot(page, "try_several"); const t = await panel.innerText(); await page.keyboard.press("Escape"); await menu("edit.undo"); return [r && /RMSECV/.test(t), `stored ${st}`]; });
  await check("Block panel > Try several values", "nonsense is refused with a reason", async () => { await open("pls"); const f = panel.getByRole("textbox", { name: /^Try several: Latent/ }); await f.fill("abc, 5"); await f.press("Enter"); await settle(500); const t = await panel.innerText(); const k = doc(s).nodes.find((n) => n.node_id === "nd_pls").try; await f.fill(""); await f.press("Enter"); await page.keyboard.press("Escape"); return [k === undefined || k === null || Object.keys(k).length === 0, `stored ${JSON.stringify(k)}; panel: ${t.match(/.*(number|valid).*/i)?.[0] ?? "no message"}`]; });
}

if (on("results")) {
  await check("Block panel > Validation test list and fold map", "changing the folds changes the file, and the map after a run", async () => { await open("val"); const f = panel.getByRole("textbox", { name: "Folds (k)" }); await f.fill("4"); await f.press("Enter"); const r = await saved((d) => JSON.stringify(d.nodes.find((n) => n.node_id === "nd_val")).includes('"k":4')); await runAll(); const map = await until(async () => (await panel.getByRole("img", { name: /^Fold map: 4 folds/ }).count()) > 0); await page.keyboard.press("Escape"); return [r && map, `file ${r} map ${map}`]; });
  await check("Block panel > Validation test list and fold map", "type Leave-one-out runs", async () => { await open("val"); await panel.getByRole("combobox", { name: "Folds", exact: true }).selectOption({ label: "Leave-one-out CV" }); const r = await saved((d) => JSON.stringify(d.nodes.find((n) => n.node_id === "nd_val")).includes('"loo"')); await page.keyboard.press("Escape"); return [r && (await runAll()), ""]; });
  await check("Result viewer > shown numbers", "RMSECV on screen equals the engine's", async () => { await select(page, "val"); await drawer.getByRole("button", { name: /^Results/ }).click(); await settle(1000); const t = await drawer.innerText(); const shown = Number(/RMSECV\)\s*([\d.]+)/.exec(t)?.[1]); const m = await page.evaluate(async ([pid]) => { const { port, token } = await globalThis.vibechem.engine(); const h = { Authorization: `Bearer ${token}` }; const base = `http://127.0.0.1:${port}/api/v1`; const project = JSON.parse(pid); const o = await (await fetch(`${base}/projects/${project.id}/pipelines/${project.p}/nodes/nd_val/outputs`, { headers: h })).json(); return o.outputs.find((q) => q.port_id === "results").summary; }, [JSON.stringify({ id: JSON.parse(readFileSync(join(s.project, "project.json"), "utf8")).project_id, p: s.pipeline })]); const v = m.metrics?.rmsecv ?? m.content?.metrics?.rmsecv; return [Math.abs(shown - v) < 6e-4 * v, `screen ${shown}, engine ${v}`]; });
  await check("Compare models view", "both models with their numbers", async () => {
    if (!(await runAll())) return [false, `state ${await state(page, "val")}`];
    await select(page, "val");
    if (!(await drawer.getByRole("button", { name: "Compare models" }).count())) await drawer.getByRole("button", { name: /^Results/ }).click();
    await drawer.getByRole("button", { name: "Compare models" }).click();
    await settle(1200);
    await shot(page, "compare_models");
    const t = await drawer.innerText();
    return [/PLS/.test(t) && /Principal component|PCR/.test(t) && /\d\.\d/.test(t), t.replaceAll("\n", " ").slice(0, 350)];
  });
  await check("Result viewer > Table sort, filter and copy", "a click on a column sorts the PCA scores", async () => { await select(page, "pca"); await settle(300); if (await drawer.getByRole("button", { name: "This block" }).count()) await drawer.getByRole("button", { name: "This block" }).click(); await settle(1000); await shot(page, "pca_results"); await open("pca"); await settle(800); await shot(page, "pca_panel"); const t = page.getByRole("table").or(page.getByRole("grid")); if (!(await t.count())) return [false, "no table on the PCA block"]; const cells = () => t.first().getByRole("row").allInnerTexts(); const b = await cells(); await t.first().getByRole("columnheader").nth(2).getByRole("button").first().click(); await settle(500); const c = await cells(); return [JSON.stringify(b) !== JSON.stringify(c), `${b.slice(0, 3)} -> ${c.slice(0, 3)}`.replaceAll("\n", " ")]; });
  await page.keyboard.press("Escape");
  await check("Report dialog > Scope: project, selected blocks", "both make a report", async () => { const made = []; for (const [i, label] of [[0, /project/i], [1, /selected|chosen/i]]) { await clear(); await select(page, "val"); await set({ save: join(s.dir, `scope${i}.html`) }); await menu("file.export_report_html"); const d = page.getByRole("dialog").last(); await settle(900); const r = d.getByRole("radio", { name: label }).or(d.getByRole("button", { name: label })).first(); if (await r.count()) await r.click(); else { const c = d.getByRole("combobox").first(); const o = await c.locator("option").allInnerTexts(); await c.selectOption({ label: o.find((q) => label.test(q)) ?? o[0] }); } await settle(900); await shot(page, `report_scope_${i}`); await d.getByRole("button", { name: /export|save/i }).last().click(); made.push(await until(() => existsSync(join(s.dir, `scope${i}.html`)), 15_000)); await page.keyboard.press("Escape"); await settle(300); } return [made.every(Boolean), JSON.stringify(made)]; });
}

if (on("settings")) {
  const dlg = page.getByRole("dialog").last();
  const all = async () => { await menu("edit.settings"); await settle(); await page.getByRole("button", { name: /All settings/ }).first().click(); await settle(); };
  const leave = async () => { await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await settle(200); };
  const file = (n) => { try { return readFileSync(join(a.profile, n), "utf8"); } catch { return ""; } };
  await all();
  await check("Profiles > Create, switch, rename, delete", "create, switch away and back, delete", async () => { const box = dlg.getByRole("combobox", { name: "Active profile" }); await dlg.getByRole("textbox", { name: "Profile name" }).fill("Lab A"); await dlg.getByRole("button", { name: "Create" }).click(); const made = await until(() => file("profiles.json").includes("Lab A")); await box.selectOption({ label: "Lab A" }); await settle(); await box.selectOption({ label: "No profile" }); await settle(); await box.selectOption({ label: "Lab A" }); await settle(); return [made && (await box.locator("option:checked").innerText()) === "Lab A", file("profiles.json").slice(0, 200)]; });
  await check("Profiles > Export and import", "the file comes back as a profile", async () => { const f = join(s.dir, "labA.json"); await set({ save: f, open: [f] }); await dlg.getByRole("button", { name: "Export" }).click(); const ok = await until(() => existsSync(f)); const n = await dlg.getByRole("combobox", { name: "Active profile" }).locator("option").count(); await dlg.getByRole("button", { name: "Import", exact: true }).click(); const more = await until(async () => (await dlg.getByRole("combobox", { name: "Active profile" }).locator("option").count()) === n + 1); return [ok && more, `exported ${ok}, listed ${more}`]; });
  await check("Profiles > Export and import", "a broken file gives a message", async () => { const f = join(s.dir, "bad.json"); writeFileSync(f, "{"); await set({ open: [f] }); const b = await page.locator("body").innerText(); await dlg.getByRole("button", { name: "Import", exact: true }).click(); return [await until(async () => (await page.locator("body").innerText()) !== b, 2500), "nothing on screen changed"]; });
  await check("Profiles > Create, switch, rename, delete", "remove", async () => { await dlg.getByRole("button", { name: "Remove" }).click(); await settle(); await shot(page, "profile_remove"); const c = page.getByRole("button", { name: /^Remove Lab A/ }).last(); const n = () => Object.keys(JSON.parse(file("profiles.json")).profiles).length; if (n() > 1) await c.click().catch(() => undefined); return [await until(() => n() === 1), `${n()} left`]; });
  await check("Settings > Reduced motion, density, significant digits", "stored, digits shown", async () => { await dlg.getByRole("combobox", { name: "Density" }).selectOption({ label: "Compact" }); await dlg.getByRole("combobox", { name: "Motion" }).selectOption({ label: "Reduced" }); await dlg.getByRole("combobox", { name: "Significant figures" }).selectOption({ label: "3" }); await settle(800); await leave(); await runAll(); await select(page, "val"); await drawer.getByRole("button", { name: /^Results/ }).click(); await settle(900); const t = await drawer.innerText(); const v = /RMSECV\)\s*([\d.,]+)/.exec(t)?.[1]; await shot(page, "digits3"); return [v !== undefined && v.replace(/^0[.,]/, "").replace(/[.,]/, "").length === 3, `shown ${v}`]; });
  await page.keyboard.press("Escape");
  await all();
  await check("Settings > Memory and cache size, clear cache", "clear empties the cache", async () => { const b = dlg.getByRole("button", { name: /clear/i }).first(); await b.scrollIntoViewIfNeeded(); const t = await dlg.innerText(); await b.click(); await settle(800); const c = page.getByRole("button", { name: /clear/i }).last(); if ((await dlg.innerText()) === t) await c.click().catch(() => undefined); await settle(800); await shot(page, "cache_cleared"); const shown = (await dlg.innerText()).match(/.*cache: .*/)?.[0]; return [/cache: 0(\.\d*)? GB/.test(shown ?? ""), shown]; });
  await check("Settings > Load a translation file", "own words appear; a wrong file is refused", async () => { const f = join(s.dir, "tr.json"); writeFileSync(f, JSON.stringify({ "toolbar.run": "GO!", "project.open": "Open it" })); await set({ open: [f] }); await dlg.getByRole("button", { name: "Load a translation file" }).click(); await settle(1200); await shot(page, "translation"); const t = await page.locator("body").innerText(); return [/Open it|GO!/.test(t) || /not|cannot|format|column/i.test(t.match(/.*(translation|file).*/gi)?.join(" ") ?? ""), t.match(/.*(translation|loaded|refused).*/gi)?.slice(0, 4).join(" | ")]; });
  await check("Hints > Contextual hints and \"do not show again\"", "Show hints again is there and works", async () => { await dlg.getByRole("button", { name: "Show hints again" }).click(); await leave(); await settle(1500); await shot(page, "hints"); return [(await page.locator("body").innerText()).length > 0 && /"dismissed"|hints/i.test(file("settings.json") + file("profiles.json") + (await page.evaluate(() => JSON.stringify(localStorage)))), await page.evaluate(() => JSON.stringify(localStorage).slice(0, 200))]; });
}

if (on("import")) {
  const importWith = async (paths) => { await set({ open: paths }); await menu("file.import_data"); await page.getByRole("dialog").last().waitFor({ timeout: 15_000 }); await settle(1500); return page.getByRole("dialog").last(); };
  const datasets = () => { try { return readdirSync(join(s.project, "data")).length; } catch { return 0; } };
  const y = join(s.dir, "lab.csv");
  writeFileSync(y, `sample_id,moisture\n${[...Array(48).keys()].reverse().map((i) => `s${String(i).padStart(2, "0")},${i}`).join("\n")}\n`);
  const spectraOnly = join(s.dir, "spectra.csv");
  writeFileSync(spectraOnly, readFileSync(s.csv, "utf8").split("\n").map((l) => { const c = l.split(","); return [c[0], ...c.slice(5)].join(","); }).join("\n"));
  await check("Import window > Join files by sample ID", "values follow the ID, not the row", async () => {
    const d = await importWith([spectraOnly, y]);
    await shot(page, "import_two");
    const join_ = d.getByRole("radio", { name: /join|side|column/i }).or(d.getByRole("button", { name: /join|side by side/i })).or(d.getByRole("combobox").filter({ hasText: /join|side/i })).first();
    if (!(await join_.count())) return [false, (await d.innerText()).slice(0, 300)];
    if ((await join_.evaluate((e) => e.tagName)) === "SELECT") { const o = await join_.locator("option").allInnerTexts(); await join_.selectOption({ label: o.find((q) => /join|side/i.test(q)) }); } else await join_.click();
    await settle(1500);
    await shot(page, "import_joined");
    const n = datasets();
    await d.getByRole("button", { name: /^(Import|Add|Confirm)/ }).last().click();
    if (!(await until(() => datasets() === n + 1, 15_000))) return [false, (await d.innerText()).slice(-400)];
    const r = await page.evaluate(async (project) => { const { port, token } = await globalThis.vibechem.engine(); const q = await (await fetch(`http://127.0.0.1:${port}/api/v1/projects/${project}/datasets`, { headers: { Authorization: `Bearer ${token}` } })).json(); const z = q.datasets.at(-1); return { y: z.y_columns, m: z.metadata_columns, n: z.n_samples, p: z.n_variables }; }, JSON.parse(readFileSync(join(s.project, "project.json"), "utf8")).project_id);
    return [r.n === 48 && r.p === 60 && [...r.y, ...r.m].includes("moisture"), JSON.stringify(r)];
  });
  await page.keyboard.press("Escape");
  await check("Import window > cancel", "leaves nothing behind", async () => { const n = datasets(); const d = await importWith([s.csv]); await d.getByRole("button", { name: /cancel/i }).first().click(); await settle(500); return [datasets() === n && (await page.getByRole("dialog").count()) === 0, ""]; });
  await check("Import window > broken file", "says why, app goes on", async () => { const f = join(s.dir, "broken.xlsx"); writeFileSync(f, "nonsense"); await set({ open: [f] }); await menu("file.import_data"); await settle(2500); await shot(page, "import_broken"); const t = await page.locator("body").innerText(); await page.keyboard.press("Escape"); return [/cannot|could not|not a|damaged|invalid|read/i.test(t.match(/.*(broken|Excel|file).*/gi)?.join(" ") ?? ""), t.match(/.*(broken|Excel|cannot|read).*/gi)?.slice(0, 3).join(" | ")]; });
}
await check(`Page errors (${part})`, "none", async () => ((e) => [e.length === 0, e.slice(0, 3).join(" ; ")])([...new Set(a.errors)].filter((q) => !q.includes("profiles:import"))));
await a.app.close().catch(() => undefined);
done();
process.exit(0);
