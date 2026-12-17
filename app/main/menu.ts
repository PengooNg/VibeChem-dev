// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/menu.ts — the native application menu, in the language of the page (TASKS.md T5.01).
// The strings are the `app_menu.*` and `diagnostics.*` keys of the renderer's i18n files.
import type { MenuItemConstructorOptions } from "electron";

import en from "../renderer/src/i18n/en/common.json";
import ja from "../renderer/src/i18n/ja/common.json";
import vi from "../renderer/src/i18n/vi/common.json";

const STRINGS = { en: en.app_menu, ja: ja.app_menu, vi: vi.app_menu };
export type MenuLanguage = keyof typeof STRINGS;

export function isMenuLanguage(value: unknown): value is MenuLanguage {
  return typeof value === "string" && Object.hasOwn(STRINGS, value);
}

const DIALOG = { en: en.diagnostics, ja: ja.diagnostics, vi: vi.diagnostics };
const CITE = { en: en.cite, ja: ja.cite, vi: vi.cite };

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

/** Roles give each entry its platform behaviour and shortcut; `development` adds reload and dev tools. */
export function menuTemplate(
  language: MenuLanguage,
  platform: NodeJS.Platform,
  development: boolean,
  copyDiagnostics: () => void,
  citeVibeChem: () => void,
): MenuItemConstructorOptions[] {
  const strings: Record<string, string> = STRINGS[language];
  const t = (key: string): string => strings[key.slice("app_menu.".length)] ?? key;
  const separator: MenuItemConstructorOptions = { type: "separator" };
  const mac = platform === "darwin";
  const appMenu: MenuItemConstructorOptions = {
    label: "VibeChem",
    submenu: [
      { role: "about", label: t("app_menu.about") },
      separator,
      { role: "hide", label: t("app_menu.hide") },
      { role: "hideOthers", label: t("app_menu.hide_others") },
      { role: "unhide", label: t("app_menu.show_all") },
      separator,
      { role: "quit", label: t("app_menu.quit") },
    ],
  };
  return [
    ...(mac ? [appMenu] : []),
    {
      label: t("app_menu.file"),
      submenu: [
        mac
          ? { role: "close", label: t("app_menu.close_window") }
          : { role: "quit", label: t("app_menu.quit") },
      ],
    },
    {
      label: t("app_menu.edit"),
      submenu: [
        { role: "undo", label: t("app_menu.undo") },
        { role: "redo", label: t("app_menu.redo") },
        separator,
        { role: "cut", label: t("app_menu.cut") },
        { role: "copy", label: t("app_menu.copy") },
        { role: "paste", label: t("app_menu.paste") },
        { role: "selectAll", label: t("app_menu.select_all") },
      ],
    },
    {
      label: t("app_menu.view"),
      submenu: [
        { role: "resetZoom", label: t("app_menu.actual_size") },
        { role: "zoomIn", label: t("app_menu.zoom_in") },
        { role: "zoomOut", label: t("app_menu.zoom_out") },
        separator,
        { role: "togglefullscreen", label: t("app_menu.full_screen") },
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
      label: t("app_menu.window"),
      submenu: [
        { role: "minimize", label: t("app_menu.minimize") },
        { role: "close", label: t("app_menu.close_window") },
      ],
    },
    {
      role: "help",
      label: t("app_menu.help"),
      submenu: [
        { label: t("app_menu.copy_diagnostics"), click: copyDiagnostics },
        { label: t("app_menu.cite_vibechem"), click: citeVibeChem },
      ],
    },
  ];
}
