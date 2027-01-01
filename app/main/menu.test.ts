// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/menu.test.ts
// @vitest-environment node
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import {
  ABOUT_CREDITS,
  citeStrings,
  diagnosticsMessage,
  isMenuLanguage,
  type MenuActions,
  type MenuDynamicState,
  menuState,
  menuTemplate,
  pageMenu,
  type PageMenuItem,
  unsavedProjectBox,
} from "./menu";

const noop = () => undefined;
const actions = (extra: Partial<MenuActions> = {}): MenuActions => ({
  command: noop,
  native: noop,
  ...extra,
});

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flat(item.submenu) : [])]);

/** The item of a command in the English menu. */
const itemOf = (
  id: string,
  {
    platform = "win32",
    state,
    ...extra
  }: Partial<MenuActions> & { platform?: NodeJS.Platform; state?: MenuDynamicState } = {},
) => flat(menuTemplate("en", platform, false, actions(extra), state)).find((i) => i.id === id);
type Click = (item: { checked: boolean }, window: undefined, event: object) => void;
const click = (
  item: MenuItemConstructorOptions | undefined,
  event = {},
  menuItem = { checked: false },
) => {
  (item?.click as unknown as Click)(menuItem, undefined, event);
};

describe("unsavedProjectBox", () => {
  it("offers Save, Discard and Cancel in this order, which main/index.ts reads", () => {
    const { buttons, message, detail } = unsavedProjectBox("en");
    expect(buttons).toEqual(["Save project…", "Discard", "Cancel"]);
    expect(message).toBe("Save the untitled project?");
    expect(detail).toContain("lost");
  });
});

describe("menuTemplate", () => {
  it.each(["en", "ja", "vi", "zh"] as const)(
    "labels every %s entry from the i18n files",
    (language) => {
      for (const platform of ["win32", "darwin"] as const) {
        for (const item of flat(menuTemplate(language, platform, true, actions()))) {
          if (item.type === "separator") continue;
          expect(item.label, item.role).toBeTruthy();
          expect(item.label).not.toContain("app_menu.");
        }
      }
    },
  );

  it("credits React Flow for the About box, whose canvas watermark is hidden", () => {
    expect(ABOUT_CREDITS).toContain("React Flow");
    expect(ABOUT_CREDITS).toContain("webkid");
  });

  it("translates the labels", () => {
    expect(menuTemplate("en", "linux", false, actions())[0]?.label).toBe("File");
    expect(menuTemplate("ja", "linux", false, actions())[0]?.label).toBe("ファイル");
  });

  it("shows the seven menus on every platform, after the app menu on macOS", () => {
    const seven = ["File", "Edit", "View", "Node", "Run", "Window", "Help"];
    const labels = (platform: NodeJS.Platform) =>
      menuTemplate("en", platform, false, actions()).map((item) => item.label);
    expect(labels("win32")).toEqual(seven);
    expect(labels("linux")).toEqual(seven);
    expect(labels("darwin")).toEqual(["VibeChem", ...seven]);
  });

  it("keeps reload and developer tools out of the packaged app", () => {
    const roles = (development: boolean) =>
      flat(menuTemplate("en", "win32", development, actions())).map((item) => item.role);
    expect(roles(false)).toContain("quit");
    expect(roles(false)).not.toContain("reload");
    expect(roles(false)).not.toContain("toggleDevTools");
    expect(roles(true)).toEqual(expect.arrayContaining(["reload", "toggleDevTools"]));
  });

  it("U02: Undo and Redo are commands for the page, not Chromium's text-only roles", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const command = vi.fn();
      const undo = itemOf("edit.undo", { platform, command });
      const redo = itemOf("edit.redo", { platform, command });
      expect([undo?.role, redo?.role]).toEqual([undefined, undefined]);
      expect(undo?.accelerator).toBe("CmdOrCtrl+Z");
      expect(redo?.accelerator).toBe(platform === "darwin" ? "CmdOrCtrl+Shift+Z" : "Ctrl+Y");
      click(undo);
      click(redo);
      expect(command.mock.calls).toEqual([[{ id: "edit.undo" }], [{ id: "edit.redo" }]]);
    }
  });

  it("routes the clipboard through the page and keeps its shortcuts", () => {
    const keys = { cut: "X", copy: "C", paste: "V", select_all: "A" };
    for (const [name, key] of Object.entries(keys)) {
      const item = itemOf(`edit.${name}`);
      expect(item?.role).toBeUndefined();
      expect(item?.accelerator).toBe(`CmdOrCtrl+${key}`);
    }
  });

  it("offers to open a project copy (audit F11)", () => {
    const command = vi.fn();
    const item = itemOf("file.open_archive", { command });
    expect(item?.label).toBe("Open project copy (.vcz)…");
    click(item);
    expect(command).toHaveBeenCalledWith({ id: "file.open_archive" });
  });

  it("before the page reports its state, only text editing is enabled", () => {
    expect(itemOf("edit.undo")?.enabled).toBe(true);
    expect(itemOf("edit.paste")?.enabled).toBe(true);
    expect(itemOf("run.all")?.enabled).toBe(false);
    expect(itemOf("file.save")?.enabled).toBe(false);
  });

  it("follows the state of the page: enabled, checked, undo and redo labels", () => {
    const state: MenuDynamicState = {
      enabled: { "run.all": true, "edit.undo": false },
      checked: { "run.auto_run": true },
      undoLabel: "Undo delete R&D",
      redoLabel: "Redo add SNV",
    };
    expect(itemOf("run.all", { state })?.enabled).toBe(true);
    expect(itemOf("edit.undo", { state })?.enabled).toBe(false);
    expect(itemOf("run.auto_run", { state })).toMatchObject({ type: "checkbox", checked: true });
    expect(itemOf("view.focus_mode", { state })?.checked).toBe(false);
    expect(itemOf("edit.undo", { state })?.label).toBe("Undo delete R&&D"); // no mnemonic
    expect(itemOf("edit.redo", { state })?.label).toBe("Redo add SNV");
  });

  it("a click on a checkbox leaves its mark to the page", () => {
    const command = vi.fn();
    const menuItem = { checked: false }; // Electron flips the mark before it calls `click`
    const state = { checked: { "run.auto_run": true } };
    click(itemOf("run.auto_run", { command, state }), {}, menuItem);
    expect(menuItem.checked).toBe(true);
    expect(command).toHaveBeenCalledWith({ id: "run.auto_run" });
  });

  it("offers the core counts and the ways to align", () => {
    const command = vi.fn();
    const cores = (max: number, current: number) =>
      itemOf("run.cores", { command, state: { cores: { current, max } } })
        ?.submenu as MenuItemConstructorOptions[];
    expect(cores(4, 2).map((i) => [i.label, i.checked])).toEqual([
      ["1", false],
      ["2", true],
      ["3", false],
      ["4", false],
    ]);
    // A large machine does not get a line per core.
    const labels = cores(96, 6).map((i) => i.label);
    expect(labels).toEqual(["1", "2", "4", "6", "8", "16", "32", "64", "96"]);
    click(cores(4, 2)[2]);
    expect(command).toHaveBeenCalledWith({ id: "run.cores", cores: 3 });
    expect(itemOf("run.cores")?.enabled).toBe(false);
    const align = itemOf("block.align", { command })?.submenu as MenuItemConstructorOptions[];
    click(align[1]);
    expect(command).toHaveBeenLastCalledWith({ id: "block.align", how: "align-top" });
  });

  it("C12: keys the page handles itself are only shown, and never taken from typing", () => {
    for (const id of ["edit.duplicate", "edit.delete", "edit.find_block", "view.fit", "run.all"]) {
      expect(itemOf(id), id).toMatchObject({ registerAccelerator: false });
    }
    expect(itemOf("edit.undo")?.registerAccelerator).toBeUndefined();
    // macOS always registers: no bare keys there, and the page hears that a key was used.
    expect(itemOf("view.fit", { platform: "darwin" })?.accelerator).toBeUndefined();
    const command = vi.fn();
    click(itemOf("edit.duplicate", { platform: "darwin", command }), {
      triggeredByAccelerator: true,
    });
    expect(command).toHaveBeenCalledWith({ id: "edit.duplicate", keys: true });
  });

  it("has Copy diagnostics, Cite and Report a problem, run by the main process itself", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const native = vi.fn();
      const help = menuTemplate("en", platform, false, actions({ native })).find(
        (item) => item.role === "help",
      );
      const items = help?.submenu as MenuItemConstructorOptions[];
      expect(items[0]?.label).toBe("Copy diagnostics"); // e2e/diagnostics.spec.ts clicks the first
      for (const id of ["help.copy_diagnostics", "help.cite", "help.report_problem"] as const) {
        const item = items.find((i) => i.id === id);
        expect(item?.enabled).toBeUndefined();
        click(item);
        expect(native).toHaveBeenLastCalledWith(id);
      }
    }
  });

  it("translates the Cite VibeChem menu entry", () => {
    const citeLabel = (language: "en" | "ja" | "vi") =>
      flat(menuTemplate(language, "linux", false, actions())).find((i) => i.id === "help.cite")
        ?.label;
    expect(citeLabel("en")).toBe("Cite VibeChem");
    expect(citeLabel("ja")).toBe("VibeChem を引用");
    expect(citeLabel("vi")).toBe("Trích dẫn VibeChem");
  });

  it("gives the Cite VibeChem dialog texts in the app language", () => {
    expect(citeStrings("en")).toEqual({
      title: "Cite VibeChem",
      detail: expect.any(String),
      copyBibtex: "Copy BibTeX",
      copyText: "Copy citation",
      close: "Close",
    });
    expect(citeStrings("ja").title).toBe("VibeChem を引用");
    expect(citeStrings("vi").title).toBe("Trích dẫn VibeChem");
    expect(citeStrings("ja").close).not.toBe(citeStrings("en").close);
  });

  it("says whether the diagnostics were copied, in the app language", () => {
    expect(diagnosticsMessage("en", true).message).toBe("Diagnostics copied");
    expect(diagnosticsMessage("en", false).message).toBe("Diagnostics were not copied");
    expect(diagnosticsMessage("ja", true).message).toBe("診断情報をコピーしました");
  });

  it("shows no Open recent while there is nothing behind it (audit F17)", () => {
    for (const platform of ["win32", "darwin"] as const) {
      const items = flat(menuTemplate("en", platform, false, actions()));
      expect(
        items.map((item) => item.label ?? "").filter((l) => /recent|not avail/i.test(l)),
      ).toEqual([]);
    }
  });

  it("File → Export lists the model and figure exports", () => {
    const command = vi.fn();
    const file = menuTemplate("en", "win32", false, actions({ command }))[0];
    const items = file?.submenu as MenuItemConstructorOptions[];
    const exportItem = items.find((item) => item.label === "Export");
    const exportItems = (exportItem?.submenu ?? []) as MenuItemConstructorOptions[];
    expect(exportItems.map((item) => [item.id, item.label])).toEqual(
      expect.arrayContaining([
        ["file.export_model", "Export model (.vcm)…"],
        ["file.export_figure", "Export figures…"],
      ]),
    );
    click(itemOf("file.export_model", { command }));
    expect(command).toHaveBeenLastCalledWith({ id: "file.export_model" });
    click(itemOf("file.export_figure", { command }));
    expect(command).toHaveBeenLastCalledWith({ id: "file.export_figure" });
  });

  it("File → Export has one report entry", () => {
    const command = vi.fn();
    const reports = flat(menuTemplate("en", "win32", false, actions({ command }))).filter((item) =>
      item.id?.startsWith("file.export_report"),
    );
    expect(reports.map((item) => item.label)).toEqual(["Export report…"]);
    click(reports[0]);
    expect(command).toHaveBeenCalledWith({ id: "file.export_report_html" });
  });

  it("Distribute needs three selected blocks; a page that sends no count keeps it", () => {
    const usable = (selectedCount?: number) =>
      (["align-left", "align-top", "distribute-h", "distribute-v"] as const).map(
        (how) =>
          itemOf(`block.align:${how}`, {
            state: {
              enabled: { "block.align": true },
              ...(selectedCount === undefined ? {} : { selectedCount }),
            },
          })?.enabled,
      );
    expect(usable(2)).toEqual([true, true, false, false]);
    expect(usable(3)).toEqual([true, true, true, true]);
    expect(usable()).toEqual([true, true, true, true]);
  });

  it("Help → Example datasets lists the five, and still answers to help.example_data", () => {
    const command = vi.fn();
    const state = { enabled: { "help.example_data": true } };
    const parent = itemOf("help.example_data", { command, state });
    expect(parent).toMatchObject({ label: "Example datasets", enabled: true });
    click(parent);
    expect(command).toHaveBeenLastCalledWith({ id: "help.example_data" });
    const items = parent?.submenu as MenuItemConstructorOptions[];
    expect(items.map((item) => [item.id, item.label, item.enabled])).toEqual([
      ["help.example_data:general_table", "General table", true],
      ["help.example_data:olive_oil_ftir", "Olive oil FTIR", true],
      ["help.example_data:wheat_nir", "Wheat flour NIR", true],
      ["help.example_data:polymer_raman", "Polymer Raman", true],
      ["help.example_data:nir_transfer", "Two-instrument NIR", true],
    ]);
    click(items[3]);
    expect(command).toHaveBeenLastCalledWith({ id: "help.example_data", example: "polymer_raman" });
    expect(itemOf("help.example_data:wheat_nir")?.enabled).toBe(false); // no page yet
  });

  it("Window lists the open pop-outs and Bring all back only while one is open", () => {
    const command = vi.fn();
    const windowItems = (openPopouts: readonly ("data" | "results" | "panel")[]) => {
      const windowMenu = menuTemplate(
        "en",
        "win32",
        false,
        actions({ command }),
        openPopouts.length === 0 ? {} : { openPopouts },
      ).find((item) => item.label === "Window");
      return (windowMenu?.submenu ?? []) as MenuItemConstructorOptions[];
    };
    const closed = windowItems([]);
    expect(closed.map((item) => item.id)).toEqual([
      "window.minimize",
      "window.bring_all_back",
      "window.close",
    ]);
    expect(closed.find((item) => item.id === "window.bring_all_back")?.enabled).toBe(false);

    const open = windowItems(["data", "results", "panel"]);
    expect(open.map((item) => [item.id, item.label])).toEqual([
      ["window.minimize", "Minimize"],
      ["window.focus_popout:data", "Data"],
      ["window.focus_popout:results", "Results"],
      ["window.focus_popout:panel", "Node panel"],
      ["window.bring_all_back", "Bring all windows back"],
      ["window.close", "Close window"],
    ]);
    expect(
      open.filter((item) => item.id?.startsWith("window.focus_popout")).every((i) => i.enabled),
    ).toBe(true);
    expect(open.find((item) => item.id === "window.bring_all_back")?.enabled).toBe(true);
    click(open.find((item) => item.id === "window.focus_popout:data"));
    expect(command).toHaveBeenLastCalledWith({ id: "window.focus_popout:data" });
    click(open.find((item) => item.id === "window.focus_popout:panel"));
    expect(command).toHaveBeenLastCalledWith({ id: "window.focus_popout:panel" });
    click(open.find((item) => item.id === "window.bring_all_back"));
    expect(command).toHaveBeenLastCalledWith({ id: "window.bring_all_back" });
  });

  it("accepts only the app languages", () => {
    expect(isMenuLanguage("vi")).toBe(true);
    expect(isMenuLanguage("fr")).toBe(false);
    expect(isMenuLanguage("toString")).toBe(false);
    expect(isMenuLanguage(undefined)).toBe(false);
  });
});

describe("pageMenu", () => {
  const entries = (items: PageMenuItem[]): PageMenuItem[] =>
    items.flatMap((item) => [item, ...entries(item.submenu ?? [])]);
  const state: MenuDynamicState = {
    enabled: { "run.auto_run": true, "edit.undo": true },
    checked: { "run.auto_run": true },
    undoLabel: "Undo delete R&D",
    cores: { current: 2, max: 4 },
  };

  it("is plain data with a different id for every item that can be picked", () => {
    const menu = pageMenu(menuTemplate("en", "win32", true, actions(), state));
    expect(structuredClone(menu)).toEqual(menu);
    const ids = entries(menu)
      .filter((item) => item.type !== "separator")
      .map((item) => item.id);
    expect(ids).not.toContain(undefined);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("carries the label, shortcut, state and submenu the native menu shows", () => {
    const all = entries(pageMenu(menuTemplate("en", "win32", true, actions(), state)));
    const item = (id: string) => all.find((entry) => entry.id === id);
    expect(item("edit.undo")).toMatchObject({ label: "Undo delete R&D", shortcut: "Ctrl+Z" });
    expect(item("run.auto_run")).toMatchObject({ type: "checkbox", checked: true, enabled: true });
    expect(item("run.all")?.enabled).toBe(false);
    expect(item("run.cores")?.submenu?.map((n) => n.checked)).toEqual([false, true, false, false]);
    // Electron gives its own items their shortcut; the page has to be told.
    expect(item("view.zoom_in")?.shortcut).toBe("Ctrl++");
    expect(item("view.full_screen")?.shortcut).toBe("F11");
    expect(item("edit.delete")?.shortcut).toBe("Del");
  });
});

describe("menuState", () => {
  it("keeps only the fields of the menu, with their types", () => {
    expect(
      menuState({
        enabled: { "run.all": true, "run.stop": "yes" },
        checked: { "run.auto_run": false },
        undoLabel: `Undo\u0000\n${"x".repeat(500)}`,
        redoLabel: 3,
        cores: { current: 2, max: 8 },
        role: "quit",
      }),
    ).toEqual({
      enabled: { "run.all": true },
      checked: { "run.auto_run": false },
      undoLabel: `Undo${"x".repeat(116)}`,
      cores: { current: 2, max: 8 },
    });
  });

  it("turns anything else into an empty state", () => {
    for (const value of [null, undefined, "x", 3, [], { cores: { current: 0, max: 1e9 } }]) {
      expect(menuState(value)).toEqual({ enabled: {}, checked: {} });
    }
  });

  it("keeps a whole number of selected blocks", () => {
    expect(menuState({ selectedCount: 0 }).selectedCount).toBe(0);
    expect(menuState({ selectedCount: 3 }).selectedCount).toBe(3);
    for (const selectedCount of [-1, 2.5, Number.NaN, "3", null]) {
      expect(menuState({ selectedCount })).toEqual({ enabled: {}, checked: {} });
    }
  });

  it("keeps the known open pop-outs, once each", () => {
    expect(
      menuState({ openPopouts: ["data", "bad", "panel", "data", 3, "results"] }).openPopouts,
    ).toEqual(["data", "panel", "results"]);
    for (const openPopouts of [[], "data", null, { data: true }]) {
      expect(menuState({ openPopouts })).toEqual({ enabled: {}, checked: {} });
    }
  });
});
