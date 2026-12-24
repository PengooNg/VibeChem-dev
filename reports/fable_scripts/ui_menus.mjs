// Pass 1, area 8: every menu command in the real app, checked on screen and in the saved file.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { check, doc, done, launch, node, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const s = seed();
const a = await launch();
const { page, menu, item, set, got } = a;
page.setDefaultTimeout(6000);
const count = () => page.locator(".react-flow__node[data-id^='nd_']").count();
const saved = (fn, ms = 6000) => until(() => { try { return fn(doc(s)); } catch { return false; } }, ms);
const fileOk = (path, ms = 60_000) => until(() => existsSync(path) && statSync(path).size > 100, ms);
const ids = () => page.locator(".react-flow__node.selected").evaluateAll((els) => els.map((e) => e.dataset.id));

await check("File > Open recent", "works or is not shown", async () => {
  const m = await item("file.open_recent");
  return [!m || m.enabled, JSON.stringify(m)];
});
await check("File > Open project", "blocks and wires appear", async () => {
  await openSeed(a, s);
  return [(await count()) === 7 && (await page.locator(".react-flow__edge").count()) === 6, `${await count()} blocks`];
});
await menu("run.auto_run"); // off: the checks start their own runs
await check("Run > Auto-run light blocks", "the switch follows", async () => until(async () => (await item("run.auto_run")).checked === false));
await check("Run > Run all", "every block ends done", async () => {
  await menu("run.all");
  return until(async () => (await page.locator('.react-flow__node [data-state="done"]').count()) >= 7, 90_000);
});
await shot(page, "after_run");

// --- Edit
await check("Edit > Select all", "all blocks", async () => { await menu("edit.select_all"); return until(async () => (await ids()).length === 7); });
await page.locator(".react-flow__pane").click({ position: { x: 300, y: 60 } }); // clears the selection
await check("Edit > Duplicate", "one more block, saved", async () => { await select(page, "snv"); await menu("edit.duplicate"); return (await until(async () => (await count()) === 8)) && saved((d) => d.nodes.length === 8); });
await check("Edit > Undo", "the copy goes, on screen and in the file", async () => { await menu("edit.undo"); return (await until(async () => (await count()) === 7)) && saved((d) => d.nodes.length === 7); });
await check("Edit > Redo", "the copy is back", async () => { await menu("edit.redo"); const r = await until(async () => (await count()) === 8); await menu("edit.undo"); return r && until(async () => (await count()) === 7); });
await check("Edit > Copy", "then paste adds a block with the same settings", async () => {
  await select(page, "pls");
  await menu("edit.copy");
  await menu("edit.paste");
  return saved((d) => d.nodes.length === 8 && d.nodes.filter((n) => n.block_id === "model.pls" && n.params.n_components === 4).length === 2);
});
await check("Edit > Paste", "adds a block", async () => (await count()) === 8);
await check("Edit > Delete", "removes the selection", async () => { await menu("edit.undo"); await until(async () => (await count()) === 7); await select(page, "scat"); await menu("edit.delete"); return saved((d) => d.nodes.length === 6 && d.edges.length === 5); });
await check("Edit > Undo", "a deleted block comes back with its wire", async () => { await menu("edit.undo"); return saved((d) => d.nodes.length === 7 && d.edges.length === 6); });
await check("Edit > Cut", "removed, paste brings it back", async () => {
  await select(page, "scat");
  await menu("edit.cut");
  const gone = await until(async () => (await count()) === 6);
  await menu("edit.undo");
  return gone && until(async () => (await count()) === 7);
});
await check("Edit > Search blocks", "focus is in the search box", async () => { await menu("edit.find_block"); return until(() => page.evaluate(() => document.activeElement?.getAttribute("type") === "search" || document.activeElement?.getAttribute("role") === "searchbox")); });
await check("Edit > Settings", "the dialog opens", async () => { await menu("edit.settings"); const r = await until(async () => (await page.getByRole("dialog").count()) > 0 || (await page.getByRole("group", { name: "Settings" }).count()) > 0); await shot(page, "settings"); await page.keyboard.press("Escape"); return r; });

await check("Edit > Select all", "Esc clears the selection, as the shortcut sheet says", async () => {
  await menu("edit.select_all");
  await until(async () => (await ids()).length === 7);
  await page.keyboard.press("Escape");
  const r = await until(async () => (await ids()).length === 0, 1500);
  const left = (await ids()).length;
  await page.locator(".react-flow__pane").click({ position: { x: 300, y: 60 } });
  return [r, `${left} blocks still selected`];
});

// --- a run after undo keeps the results
await check("Undo and results", "undoing back to the run state shows results as done", async () => [await until(async () => (await page.locator('.react-flow__node [data-state="done"]').count()) >= 7, 5000), `${await page.locator('.react-flow__node [data-state="done"]').count()} done, states ${await page.locator(".react-flow__node [data-state]").evaluateAll((e) => e.map((x) => x.dataset.state).join(","))}`]);

// --- View
for (const [id, name, sel] of [["view.toggle_library", "Show or hide the block library", () => page.getByRole("searchbox", { name: "Search blocks" })], ["view.toggle_drawer", "Show or hide the drawer", null], ["view.toggle_minimap", "Show or hide the minimap", () => page.locator(".react-flow__minimap")]]) {
  await check(`View > ${name}`, "toggles and toggles back", async () => {
    const see = async () => (sel ? (await sel().isVisible().catch(() => false)) : JSON.stringify(await page.getByRole("complementary", { name: "Data and results" }).boundingBox().catch(() => null)) + (await page.getByRole("tablist").count()));
    const before = await see();
    await menu(id);
    const changed = await until(async () => (await see()) !== before, 3000);
    await menu(id);
    return [changed && (await until(async () => (await see()) === before, 3000)), `${before} -> ${await see()}`];
  });
}
await check("View > Focus mode", "checked, and back", async () => { await menu("view.focus_mode"); const on = await until(async () => (await item("view.focus_mode")).checked); await menu("view.focus_mode"); return on && until(async () => !(await item("view.focus_mode")).checked); });
await check("View > Switch between day and night", "background changes", async () => {
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const b = await bg();
  await menu("view.toggle_theme");
  const c = await until(async () => (await bg()) !== b);
  await shot(page, "night");
  await menu("view.toggle_theme");
  return c && until(async () => (await bg()) === b);
});
await check("View > Fit all blocks in view", "all blocks inside the canvas", async () => {
  await menu("view.fit");
  await page.waitForTimeout(500);
  const c = await page.locator(".react-flow").boundingBox();
  const boxes = await page.locator(".react-flow__node[data-id^='nd_']").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  return boxes.every(([l, t, r, b]) => l >= c.x - 1 && t >= c.y - 1 && r <= c.x + c.width + 1 && b <= c.y + c.height + 1);
});

// --- Block
await check("Block > Block settings", "the panel opens on the block", async () => { await select(page, "pls"); await menu("block.open_settings"); const r = await until(() => page.locator('[role="dialog"][data-expanded]').isVisible()); await shot(page, "panel_pls"); return r; });
await check("Block panel", "changing a value is saved, and later results go stale", async () => {
  const field = page.locator('[role="dialog"][data-expanded]').getByRole("textbox").first();
  await field.fill("3");
  await field.press("Enter");
  const file = await saved((d) => d.nodes.find((n) => n.node_id === "nd_pls").params.n_components === 3);
  const stale = await until(async () => (await state(page, "val")) !== "done", 5000);
  return [file && stale, `file ${file}, validation state ${await state(page, "val")}`];
});
await page.keyboard.press("Escape");
await check("Undo of a parameter", "value and done state come back", async () => { await menu("edit.undo"); const f = await saved((d) => d.nodes.find((n) => n.node_id === "nd_pls").params.n_components === 4); const st = await until(async () => (await state(page, "val")) === "done", 8000); return [f && st, `file ${f} state ${await state(page, "val")}`]; });
await check("Block > Rename block", "new name on the block and in the file", async () => {
  await select(page, "snv");
  await menu("block.rename");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Scatter fix");
  await page.keyboard.press("Enter");
  return saved((d) => d.nodes.find((n) => n.node_id === "nd_snv").label === "Scatter fix");
});
await check("Block > Wait for Run", "stored in the file", async () => { await select(page, "snv"); await menu("block.wait_for_run"); const r = await saved((d) => d.nodes.find((n) => n.node_id === "nd_snv").auto_run === false); await menu("block.wait_for_run"); return r; });
await check("Block > Arrange selected blocks", "align left gives equal x", async () => {
  await menu("edit.select_all");
  await a.app.evaluate(({ Menu }) => { Menu.getApplicationMenu().getMenuItemById("block.align").submenu.items[0].click({}); });
  const r = await saved((d) => new Set(d.nodes.map((n) => Math.round(n.position.x))).size === 1);
  await menu("edit.undo");
  return r;
});
await page.keyboard.press("Escape");
await check("Block > Block documentation", "the Learn page of the block", async () => { await select(page, "pls"); await menu("block.docs"); const r = await until(async () => (await page.getByRole("tab", { name: /^Docs/ }).getAttribute("aria-selected").catch(() => null)) === "true"); await page.waitForTimeout(600); await shot(page, "docs_pls"); return r; });
await check("Block > Change data source", "a dialog with the dataset", async () => { await select(page, "src"); await menu("block.change_source"); const r = await until(async () => (await page.getByRole("dialog").count()) > 0); await shot(page, "change_source"); await page.keyboard.press("Escape"); await page.waitForTimeout(300); return r; });

// --- File exports
const out = (n) => join(s.dir, n);
await check("File > Export > Export project (.vcz)", "a zip file", async () => { await set({ save: out("x.vcz") }); await menu("file.export_project"); return (await fileOk(out("x.vcz"))) && readFileSync(out("x.vcz")).subarray(0, 2).toString() === "PK"; });
await check("File > Save a copy", "a second archive", async () => { await set({ save: out("copy.vcz") }); await menu("file.save_as"); return fileOk(out("copy.vcz")); });
await check("File > Export > Python script", "written", async () => { await set({ save: out("x.py") }); await menu("file.export_python"); return (await fileOk(out("x.py"))) && readFileSync(out("x.py"), "utf8").includes("Pipeline"); });
await check("File > Save", "status says Saved", async () => { await menu("file.save"); return until(async () => /Saved/.test(await page.getByRole("banner").getByRole("status").innerText())); });
await check("File > Export > Export pipeline (.vcp.json)", "a download", async () => {
  await a.app.evaluate(({ session }, path) => { session.defaultSession.once("will-download", (_e, i) => i.setSavePath(path)); }, out("x.vcp.json"));
  await menu("file.export_pipeline");
  return (await fileOk(out("x.vcp.json"), 6000)) && JSON.parse(readFileSync(out("x.vcp.json"), "utf8")).nodes.length === 7;
});
for (const [id, ext, magic] of [["file.export_report_html", "html", "<!"], ["file.export_report_pdf", "pdf", "%PDF"]]) {
  await check(`File > Export > Report (${ext.toUpperCase()})`, "report file", async () => {
    await menu("run.all").catch(() => undefined);
    await until(async () => (await page.locator('.react-flow__node [data-state="done"]').count()) >= 7, 60_000);
    await select(page, "val");
    await set({ save: out(`r.${ext}`) });
    await menu(id);
    const dialog = page.getByRole("dialog").last();
    await dialog.waitFor({ timeout: 8000 });
    await page.waitForTimeout(1200);
    await shot(page, `report_dialog_${ext}`);
    const go = dialog.getByRole("button", { name: /export|save/i }).last();
    await go.click();
    const r = await fileOk(out(`r.${ext}`));
    const head = r ? readFileSync(out(`r.${ext}`)).subarray(0, 60).toString() : "";
    await page.keyboard.press("Escape");
    return [r && head.toLowerCase().includes(magic.toLowerCase()), head.slice(0, 40)];
  });
}
await check("File > Export > Model (.vcm)", "enabled on a model block and written", async () => { await select(page, "pls"); await set({ save: out("m.vcm") }); await menu("file.export_model"); await page.waitForTimeout(500); const d = page.getByRole("dialog"); if (await d.count()) await d.last().getByRole("button", { name: /export|save/i }).last().click().catch(() => undefined); return fileOk(out("m.vcm"), 30_000); });
await check("File > Export > Figures", "opens the figure composer", async () => { await select(page, "spec"); await menu("file.export_figure"); await page.waitForTimeout(800); await shot(page, "figures"); return until(async () => (await page.getByText(/figure/i).count()) > 0); });
await page.keyboard.press("Escape");
await check("File > Switch profile", "settings open", async () => { await menu("file.switch_profile"); const r = await until(async () => (await page.getByRole("dialog").count()) > 0); await shot(page, "profile"); await page.keyboard.press("Escape"); return r; });

// --- Run
await check("Run > Run to selected", "runs only what the block needs", async () => {
  await select(page, "pls");
  await menu("block.open_settings");
  const f = page.locator('[role="dialog"][data-expanded]').getByRole("textbox").first();
  await f.fill("2");
  await f.press("Enter");
  await saved((d) => d.nodes.find((n) => n.node_id === "nd_pls").params.n_components === 2);
  await page.keyboard.press("Escape");
  await select(page, "pls");
  await menu("run.selected");
  const pls = await until(async () => (await state(page, "pls")) === "done", 30_000);
  const val = await state(page, "val");
  return [pls && val !== "done", `pls done ${pls}, validation ${val}`];
});

// --- Help, Window
await check("Help > Keyboard shortcuts", "the sheet", async () => { await menu("help.shortcuts"); const r = await until(async () => (await page.getByText("Keyboard shortcuts").count()) > 0); await shot(page, "shortcuts"); await page.keyboard.press("Escape"); return r; });
await check("Help > Documentation", "the index", async () => { await menu("help.docs"); return until(async () => (await page.getByRole("tab", { name: /^Docs/ }).getAttribute("aria-selected").catch(() => null)) === "true"); });
await check("Help > Copy diagnostics", "text in the clipboard without names or paths", async () => {
  await a.app.evaluate(({ clipboard }) => clipboard.writeText(""));
  await menu("help.copy_diagnostics");
  const t = await until(() => a.app.evaluate(({ clipboard }) => clipboard.readText()), 15_000);
  const user = process.env.USERNAME ?? "?";
  return [Boolean(t) && !t.includes(user) && !t.includes("s00") && !t.includes("data.csv"), String(t).slice(0, 200)];
});
await check("Help > Cite VibeChem", "shows a citation", async () => { const b = (await got()).boxes.length; await menu("help.cite"); return until(async () => (await got()).boxes.length > b || (await page.getByText(/cite/i).count()) > 0 || (await a.app.evaluate(({ clipboard }) => clipboard.readText())).includes("VibeChem")); });
await check("Help > Report a problem", "dialog, nothing is sent by itself", async () => { const u = (await got()).urls.length; await menu("help.report_problem"); const r = await until(async () => (await page.getByRole("dialog").count()) > 0); await page.waitForTimeout(500); await shot(page, "report_problem"); const text = await page.getByRole("dialog").last().innerText(); await page.keyboard.press("Escape"); return [r && (await got()).urls.length === u && !text.includes("data.csv"), text.slice(0, 200)]; });
await check("Help > Check for updates", "some answer to the user", async () => { const before = await page.locator("body").innerText(); await menu("help.check_updates"); await page.waitForTimeout(1500); const after = await page.locator("body").innerText(); await shot(page, "updates"); await page.keyboard.press("Escape"); return [after !== before || (await got()).boxes.length > 0 || (await page.getByRole("dialog").count()) > 0, "text on the page did not change"]; });
await check("Help > Example data", "runs without an error", async () => { const n = a.errors.length; await menu("help.example_data"); await page.waitForTimeout(3000); await shot(page, "example"); await page.keyboard.press("Escape"); return [a.errors.length === n, a.errors.slice(n).join(" ; ")]; });
await check("File > New project", "an empty project in the chosen folder", async () => { await set({ open: [join(s.dir, "new1")] }); await menu("file.new_project"); await page.waitForTimeout(1500); const d = page.getByRole("dialog"); if (await d.count()) { await shot(page, "new_project"); await d.last().getByRole("button").last().click().catch(() => undefined); } const r = await until(() => existsSync(join(s.dir, "new1", "project.json")) || (existsSync(join(s.dir, "new1")) && readdirSync(join(s.dir, "new1")).length > 0), 15_000); return [r, `files ${existsSync(join(s.dir, "new1")) ? readdirSync(join(s.dir, "new1")) : "none"}`]; });
await check("File > Import data", "enabled in the new project, window opens", async () => { await set({ open: [s.csv] }); await menu("file.import_data"); const r = await until(async () => (await page.getByRole("dialog").count()) > 0, 15_000); await page.waitForTimeout(1500); await shot(page, "import"); return r; });
await check("Window and page", "no page or console error during all of this", async () => [a.errors.length === 0, `${a.errors.length}: ${[...new Set(a.errors)].slice(0, 4).join(" ; ")}`]);
await a.app.close().catch(() => undefined);
done();
