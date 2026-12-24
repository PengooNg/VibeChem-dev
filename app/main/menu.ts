// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/menu.ts — the native application menu, in the language of the page (TASKS.md T5.01).
// The strings are keys of the renderer's i18n files.
//
// Items with a command id run in the page, through the command registry
// (renderer/src/state/commands.ts), which reports back what is enabled and checked. Roles are used
// only for what the page cannot do itself: page zoom, the window and the app.
import type { MenuItemConstructorOptions } from "electron";

import en from "../renderer/src/i18n/en/common.json";
import ja from "../renderer/src/i18n/ja/common.json";
import vi from "../renderer/src/i18n/vi/common.json";
import zh from "../renderer/src/i18n/zh/common.json";

const STRINGS = { en, ja, vi, zh };
export type MenuLanguage = keyof typeof STRINGS;

export function isMenuLanguage(value: unknown): value is MenuLanguage {
  return typeof value === "string" && Object.hasOwn(STRINGS, value);
}

const DIALOG = { en: en.diagnostics, ja: ja.diagnostics, vi: vi.diagnostics, zh: zh.diagnostics };
const CITE = { en: en.cite, ja: ja.cite, vi: vi.cite, zh: zh.cite };

/** The text of the box that says whether "Copy diagnostics" worked. */
export function diagnosticsMessage(
  language: MenuLanguage,
  copied: boolean,
): { message: string; detail: string } {
  const strings: Record<string, string> = DIALOG[language];
  const t = (key: string): string => strings[key.slice("diagnostics.".length)] ?? key;
  return {
    message: t(copied ? "diagnostics.copied" : "diagnostics.failed"),
    detail: t(copied ? "diagnostics.copied_detail" : "diagnostics.failed_detail"),
  };
}

export interface CiteStrings {
  title: string;
  detail: string;
  copyBibtex: string;
  copyText: string;
  close: string;
}

/** The text of the box behind "Help → Cite VibeChem". */
export function citeStrings(language: MenuLanguage): CiteStrings {
  const strings: Record<string, string> = CITE[language];
  const t = (key: string): string => strings[key.slice("cite.".length)] ?? key;
  return {
    title: t("cite.title"),
    detail: t("cite.detail"),
    copyBibtex: t("cite.copy_bibtex"),
    copyText: t("cite.copy_text"),
    close: t("cite.close"),
  };
}

/** Third-party credit of the About box (`app.setAboutPanelOptions`); names are not translated. */
export const ABOUT_CREDITS = "Canvas: React Flow (MIT) © webkid GmbH, reactflow.dev";

/** EN text of the keys the string files do not have yet. */
const FALLBACK: Readonly<Record<string, string>> = {
  "app_menu.block": "Block",
  "app_menu.run": "Run",
  "app_menu.open_recent": "Open recent (not available yet)",
  "app_menu.save": "Save",
  "app_menu.save_copy": "Save a copy…",
  "app_menu.switch_profile": "Switch profile (not available yet)",
  "app_menu.toggle_library": "Show or hide the block library",
  "app_menu.toggle_drawer": "Show or hide the drawer",
  "app_menu.toggle_minimap": "Show or hide the minimap",
  "app_menu.toggle_theme": "Switch between day and night",
  "app_menu.block_settings": "Block settings",
  "app_menu.change_source": "Change data source…",
  "app_menu.rename_block": "Rename block",
  "app_menu.block_docs": "Block documentation",
  "app_menu.run_all": "Run all",
  "app_menu.auto_run": "Auto-run light blocks",
  "app_menu.docs": "Documentation",
  "app_menu.example_data": "Example data",
  "app_menu.report_problem": "Report a problem…",
  "app_menu.check_updates": "Check for updates",
  "app_menu.popout_panel": "Block panel",
  "app_menu.bring_all_back": "Bring all back",
  "app_menu.export_model": "Model (.vcm)…",
  "app_menu.export_figure": "Figures…",
};

/** The string at a dotted key such as `app_menu.undo`. */
function lookup(language: MenuLanguage, key: string): string {
  let at: unknown = STRINGS[language];
  for (const part of key.split(".")) at = (at as Record<string, unknown> | undefined)?.[part];
  return typeof at === "string" ? at : (FALLBACK[key] ?? key);
}

/** A window that can be open in a window of its own (main/popout.ts). */
export const POPOUT_KINDS = ["data", "results", "panel"] as const;
export type PopoutKind = (typeof POPOUT_KINDS)[number];

const isPopoutKind = (value: unknown): value is PopoutKind =>
  (POPOUT_KINDS as readonly unknown[]).includes(value);

/** What the page last said about its commands; ids are those of the command registry. */
export interface MenuDynamicState {
  enabled?: Record<string, boolean>;
  checked?: Record<string, boolean>;
  /** e.g. "Undo delete SNV" */
  undoLabel?: string;
  redoLabel?: string;
  cores?: { current: number; max: number };
  /** The Data, Results and Block panel windows that are open. */
  openPopouts?: readonly PopoutKind[];
}

/** The `menu:command` message to the page. */
export interface MenuCommand {
  id: string;
  /** `block.align` */
  how?: string;
  /** `run.cores` */
  cores?: number;
  /** A shortcut ran it, not a pick in the menu: the page ignores most while the user types. */
  keys?: true;
}

/** What the main process does itself, so it works when the page does not. */
export type NativeCommand = "help.copy_diagnostics" | "help.cite" | "help.report_problem";

export interface MenuActions {
  command: (command: MenuCommand) => void;
  native: (id: NativeCommand) => void;
}

/** Edit commands as the `webContents` methods that act on a text field. */
export const NATIVE_EDITS = {
  "edit.undo": "undo",
  "edit.redo": "redo",
  "edit.cut": "cut",
  "edit.copy": "copy",
  "edit.paste": "paste",
  "edit.select_all": "selectAll",
} as const;
export type NativeEdit = (typeof NATIVE_EDITS)[keyof typeof NATIVE_EDITS];

export function isNativeEdit(value: unknown): value is NativeEdit {
  return (Object.values(NATIVE_EDITS) as unknown[]).includes(value);
}

const MAX_LABEL = 120;
const MAX_CORES = 1024;

/** The known fields of a `menu:sync-state` message; anything else in it is dropped. */
export function menuState(value: unknown): MenuDynamicState {
  const from = (typeof value === "object" && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const flags = (field: unknown): Record<string, boolean> =>
    Object.fromEntries(
      Object.entries(typeof field === "object" && field !== null ? field : {}).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
      ),
    );
  const label = (field: unknown): string | undefined =>
    typeof field === "string" ? field.replace(/\p{Cc}/gu, "").slice(0, MAX_LABEL) : undefined;
  const undoLabel = label(from["undoLabel"]);
  const redoLabel = label(from["redoLabel"]);
  const { current, max } = (from["cores"] ?? {}) as Record<string, unknown>;
  const count = (n: unknown): n is number =>
    typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_CORES;
  const rawPopouts = from["openPopouts"];
  const openPopouts = Array.isArray(rawPopouts)
    ? [...new Set(rawPopouts.filter(isPopoutKind))]
    : [];
  return {
    enabled: flags(from["enabled"]),
    checked: flags(from["checked"]),
    ...(undoLabel === undefined ? {} : { undoLabel }),
    ...(redoLabel === undefined ? {} : { redoLabel }),
    ...(count(current) && count(max) ? { cores: { current, max } } : {}),
    ...(openPopouts.length === 0 ? {} : { openPopouts }),
  };
}

/** Every count up to 16 cores; above that powers of two, the largest and the current count. */
function coreChoices({ current, max }: { current: number; max: number }): number[] {
  const all = Array.from({ length: max }, (_, i) => i + 1);
  return max <= 16
    ? all
    : all.filter((n) => Number.isInteger(Math.log2(n)) || n === current || n === max);
}

interface ItemOptions {
  accelerator?: string;
  /** The page handles these keys itself (canvas/shortcuts.ts): the menu only shows them (C12). */
  shown?: boolean;
  checkbox?: boolean;
  label?: string | undefined;
  /** Overrides the page's command state, e.g. a window the main process knows is open. */
  enabled?: boolean;
}

/**
 * The menu bar in `language`. Without `state` (no page has reported yet) only text editing is
 * enabled; `development` adds reload and dev tools.
 */
export function menuTemplate(
  language: MenuLanguage,
  platform: NodeJS.Platform,
  development: boolean,
  actions: MenuActions,
  state: MenuDynamicState = {},
): MenuItemConstructorOptions[] {
  const t = (key: string): string => lookup(language, key);
  const separator: MenuItemConstructorOptions = { type: "separator" };
  const mac = platform === "darwin";
  const enabled = (id: string): boolean =>
    state.enabled === undefined
      ? Object.hasOwn(NATIVE_EDITS, id)
      : Object.hasOwn(state.enabled, id) && state.enabled[id] === true;

  /** An item that runs a command of the page. */
  const page = (
    id: string,
    labelKey: string,
    { accelerator, shown = false, checkbox = false, label, enabled: override }: ItemOptions = {},
  ): MenuItemConstructorOptions => {
    const checked = state.checked?.[id] === true;
    // macOS registers every shortcut, so a bare key (F, /) would be taken from typing there.
    const usable = accelerator !== undefined && !(mac && shown && !accelerator.includes("+"));
    return {
      id,
      label: label?.replaceAll("&", "&&") ?? t(labelKey), // a single & marks a mnemonic
      enabled: override ?? enabled(id),
      ...(checkbox ? { type: "checkbox", checked } : {}),
      ...(usable ? { accelerator } : {}),
      ...(usable && shown && !mac ? { registerAccelerator: false } : {}),
      click: (item, _window, event) => {
        // Electron has flipped the mark already; the page says when it really changes.
        if (checkbox) item.checked = checked;
        const keys = mac && event.triggeredByAccelerator === true;
        actions.command({ id, ...(keys ? { keys } : {}) });
      },
    };
  };
  /** An item the main process runs itself. */
  const native = (id: NativeCommand, labelKey: string): MenuItemConstructorOptions => ({
    id,
    label: t(labelKey),
    click: () => {
      actions.native(id);
    },
  });

  const { cores } = state;
  const openPopouts = state.openPopouts ?? [];
  const about: MenuItemConstructorOptions = {
    id: "help.about",
    role: "about",
    label: t("app_menu.about"),
  };
  const quit: MenuItemConstructorOptions = {
    id: "file.quit",
    role: "quit",
    label: t("app_menu.quit"),
  };
  const close: MenuItemConstructorOptions = { role: "close", label: t("app_menu.close_window") };
  const appMenu: MenuItemConstructorOptions = {
    label: "VibeChem",
    submenu: [
      about,
      separator,
      { role: "hide", label: t("app_menu.hide") },
      { role: "hideOthers", label: t("app_menu.hide_others") },
      { role: "unhide", label: t("app_menu.show_all") },
      separator,
      quit,
    ],
  };
  return [
    ...(mac ? [appMenu] : []),
    {
      label: t("app_menu.file"),
      submenu: [
        page("file.new_project", "project.new", { accelerator: "CmdOrCtrl+N" }),
        page("file.open_project", "project.open", { accelerator: "CmdOrCtrl+O" }),
        page("file.open_recent", "app_menu.open_recent"),
        separator,
        page("file.import_data", "import.button", { accelerator: "CmdOrCtrl+I" }),
        separator,
        page("file.save", "app_menu.save", { accelerator: "CmdOrCtrl+S" }),
        page("file.save_as", "app_menu.save_copy", { accelerator: "CmdOrCtrl+Shift+S" }),
        {
          label: t("toolbar.export"),
          submenu: [
            page("file.export_pipeline", "toolbar.export_pipeline"),
            page("file.export_project", "toolbar.export_project"),
            page("file.export_python", "toolbar.export_python"),
            page("file.export_report_html", "toolbar.export_report_html"),
            page("file.export_report_pdf", "toolbar.export_report_pdf"),
            page("file.export_model", "app_menu.export_model"),
            page("file.export_figure", "app_menu.export_figure"),
          ],
        },
        separator,
        page("file.switch_profile", "app_menu.switch_profile"),
        separator,
        mac ? close : quit,
      ],
    },
    {
      label: t("app_menu.edit"),
      submenu: [
        // Not the `undo` role: it only undoes text and did nothing on the canvas (U02).
        page("edit.undo", "app_menu.undo", { accelerator: "CmdOrCtrl+Z", label: state.undoLabel }),
        page("edit.redo", "app_menu.redo", {
          accelerator: mac ? "CmdOrCtrl+Shift+Z" : "Ctrl+Y",
          label: state.redoLabel,
        }),
        separator,
        page("edit.cut", "app_menu.cut", { accelerator: "CmdOrCtrl+X" }),
        page("edit.copy", "app_menu.copy", { accelerator: "CmdOrCtrl+C" }),
        page("edit.paste", "app_menu.paste", { accelerator: "CmdOrCtrl+V" }),
        page("edit.duplicate", "menu.duplicate", { accelerator: "CmdOrCtrl+D", shown: true }),
        page("edit.delete", "menu.delete", { accelerator: "Delete", shown: true }),
        separator,
        page("edit.select_all", "app_menu.select_all", { accelerator: "CmdOrCtrl+A" }),
        page("edit.find_block", "library.search", { accelerator: "/", shown: true }),
        separator,
        page("edit.settings", "settings.title", { accelerator: "CmdOrCtrl+," }),
      ],
    },
    {
      label: t("app_menu.view"),
      submenu: [
        page("view.toggle_library", "app_menu.toggle_library"),
        page("view.toggle_drawer", "app_menu.toggle_drawer"),
        page("view.toggle_minimap", "app_menu.toggle_minimap"),
        separator,
        { id: "view.zoom_reset", role: "resetZoom", label: t("app_menu.actual_size") },
        { id: "view.zoom_in", role: "zoomIn", label: t("app_menu.zoom_in") },
        { id: "view.zoom_out", role: "zoomOut", label: t("app_menu.zoom_out") },
        page("view.fit", "menu.fit", { accelerator: "F", shown: true }),
        separator,
        page("view.focus_mode", "toolbar.focus_mode", {
          accelerator: "CmdOrCtrl+Shift+F",
          shown: true,
          checkbox: true,
        }),
        { id: "view.full_screen", role: "togglefullscreen", label: t("app_menu.full_screen") },
        page("view.toggle_theme", "app_menu.toggle_theme"),
        ...(development
          ? [
              separator,
              { role: "reload" as const, label: t("app_menu.reload") },
              { role: "toggleDevTools" as const, label: t("app_menu.dev_tools") },
            ]
          : []),
      ],
    },
    {
      label: t("app_menu.block"),
      submenu: [
        page("block.open_settings", "app_menu.block_settings"),
        page("block.change_source", "app_menu.change_source"),
        page("block.rename", "app_menu.rename_block"),
        {
          id: "block.align",
          label: t("selection.label"),
          enabled: enabled("block.align"),
          submenu: (["align-left", "align-top", "distribute-h", "distribute-v"] as const).map(
            (how) => ({
              label: t(`selection.${how.replace("-", "_")}`),
              click: () => {
                actions.command({ id: "block.align", how });
              },
            }),
          ),
        },
        page("block.wait_for_run", "menu.auto_run_wait", { checkbox: true }),
        separator,
        page("block.docs", "app_menu.block_docs"),
      ],
    },
    {
      label: t("app_menu.run"),
      submenu: [
        page("run.all", "app_menu.run_all", { accelerator: "CmdOrCtrl+Enter", shown: true }),
        page("run.selected", "toolbar.run_selected", {
          accelerator: "CmdOrCtrl+Shift+Enter",
          shown: true,
        }),
        page("run.stop", "toolbar.stop"),
        separator,
        page("run.auto_run", "app_menu.auto_run", { checkbox: true }),
        {
          id: "run.cores",
          label: t("jobs.cores_label"),
          enabled: cores !== undefined,
          submenu: (cores === undefined ? [] : coreChoices(cores)).map((n) => ({
            label: String(n),
            type: "radio" as const,
            checked: n === cores?.current,
            click: () => {
              actions.command({ id: "run.cores", cores: n });
            },
          })),
        },
      ],
    },
    {
      label: t("app_menu.window"),
      submenu: [
        { id: "window.minimize", role: "minimize", label: t("app_menu.minimize") },
        ...openPopouts.map((kind) =>
          page(
            `window.focus_popout:${kind}`,
            kind === "panel" ? "app_menu.popout_panel" : `right_drawer.tab.${kind}`,
            { enabled: true },
          ),
        ),
        page("window.bring_all_back", "app_menu.bring_all_back", {
          enabled: openPopouts.length > 0,
        }),
        { ...close, id: "window.close" },
      ],
    },
    {
      role: "help",
      label: t("app_menu.help"),
      submenu: [
        native("help.copy_diagnostics", "app_menu.copy_diagnostics"),
        native("help.cite", "app_menu.cite_vibechem"),
        native("help.report_problem", "app_menu.report_problem"),
        separator,
        page("help.docs", "app_menu.docs"),
        page("help.shortcuts", "shortcuts.title", { accelerator: "?", shown: true }),
        page("help.example_data", "app_menu.example_data"),
        separator,
        page("help.check_updates", "app_menu.check_updates"),
        ...(mac ? [] : [about]),
      ],
    },
  ];
}
