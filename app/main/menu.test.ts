// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/menu.test.ts
// @vitest-environment node
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { diagnosticsMessage, isMenuLanguage, menuTemplate } from "./menu";

const noop = () => undefined;

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flat(item.submenu) : [])]);

describe("menuTemplate", () => {
  it.each(["en", "ja", "vi"] as const)("labels every %s entry from the i18n files", (language) => {
    for (const platform of ["win32", "darwin"] as const) {
      for (const item of flat(menuTemplate(language, platform, true, noop))) {
        if (item.type === "separator") continue;
        expect(item.label, item.role).toBeTruthy();
        expect(item.label).not.toContain("app_menu.");
      }
    }
  });

  it("translates the labels", () => {
    expect(menuTemplate("en", "linux", false, noop)[0]?.label).toBe("File");
    expect(menuTemplate("ja", "linux", false, noop)[0]?.label).toBe("ファイル");
  });

  it("keeps the clipboard shortcuts, and reload and developer tools out of the packaged app", () => {
    const roles = (development: boolean) =>
      flat(menuTemplate("en", "win32", development, noop)).map((item) => item.role);
    expect(roles(false)).toEqual(expect.arrayContaining(["undo", "cut", "copy", "paste", "quit"]));
    expect(roles(false)).not.toContain("reload");
    expect(roles(false)).not.toContain("toggleDevTools");
    expect(roles(true)).toEqual(expect.arrayContaining(["reload", "toggleDevTools"]));
  });

  it("has Help → Copy diagnostics on every platform", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const copy = vi.fn();
      const help = menuTemplate("en", platform, false, copy).find((item) => item.role === "help");
      const [item] = help?.submenu as MenuItemConstructorOptions[];
      expect(item?.label).toBe("Copy diagnostics");
      (item?.click as () => void)();
      expect(copy).toHaveBeenCalled();
    }
  });

  it("says whether the diagnostics were copied, in the app language", () => {
    expect(diagnosticsMessage("en", true).message).toBe("Diagnostics copied");
    expect(diagnosticsMessage("en", false).message).toBe("Diagnostics were not copied");
    expect(diagnosticsMessage("ja", true).message).toBe("診断情報をコピーしました");
  });

  it("accepts only the app languages", () => {
    expect(isMenuLanguage("vi")).toBe(true);
    expect(isMenuLanguage("fr")).toBe(false);
    expect(isMenuLanguage("toString")).toBe(false);
    expect(isMenuLanguage(undefined)).toBe(false);
  });
});
