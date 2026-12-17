// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/menu.test.ts
// @vitest-environment node
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { citeStrings, diagnosticsMessage, isMenuLanguage, menuTemplate } from "./menu";

const noop = () => undefined;

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flat(item.submenu) : [])]);

describe("menuTemplate", () => {
  it.each(["en", "ja", "vi"] as const)("labels every %s entry from the i18n files", (language) => {
    for (const platform of ["win32", "darwin"] as const) {
      for (const item of flat(menuTemplate(language, platform, true, noop, noop))) {
        if (item.type === "separator") continue;
        expect(item.label, item.role).toBeTruthy();
        expect(item.label).not.toContain("app_menu.");
      }
    }
  });

  it("translates the labels", () => {
    expect(menuTemplate("en", "linux", false, noop, noop)[0]?.label).toBe("File");
    expect(menuTemplate("ja", "linux", false, noop, noop)[0]?.label).toBe("ファイル");
  });

  it("keeps the clipboard shortcuts, and reload and developer tools out of the packaged app", () => {
    const roles = (development: boolean) =>
      flat(menuTemplate("en", "win32", development, noop, noop)).map((item) => item.role);
    expect(roles(false)).toEqual(expect.arrayContaining(["undo", "cut", "copy", "paste", "quit"]));
    expect(roles(false)).not.toContain("reload");
    expect(roles(false)).not.toContain("toggleDevTools");
    expect(roles(true)).toEqual(expect.arrayContaining(["reload", "toggleDevTools"]));
  });

  it("has Help → Copy diagnostics on every platform", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const copy = vi.fn();
      const help = menuTemplate("en", platform, false, copy, noop).find(
        (item) => item.role === "help",
      );
      const [item] = help?.submenu as MenuItemConstructorOptions[];
      expect(item?.label).toBe("Copy diagnostics");
      (item?.click as () => void)();
      expect(copy).toHaveBeenCalled();
    }
  });

  it("has Help → Cite VibeChem on every platform and calls its callback", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const cite = vi.fn();
      const help = menuTemplate("en", platform, false, noop, cite).find(
        (item) => item.role === "help",
      );
      const items = help?.submenu as MenuItemConstructorOptions[];
      expect(items[1]?.label).toBe("Cite VibeChem");
      (items[1]?.click as () => void)();
      expect(cite).toHaveBeenCalledTimes(1);
    }
  });

  it("translates the Cite VibeChem menu entry", () => {
    const citeLabel = (language: "en" | "ja" | "vi", platform: NodeJS.Platform) => {
      const help = menuTemplate(language, platform, false, noop, noop).find(
        (item) => item.role === "help",
      );
      return (help?.submenu as MenuItemConstructorOptions[])[1]?.label;
    };
    expect(citeLabel("en", "linux")).toBe("Cite VibeChem");
    expect(citeLabel("ja", "linux")).toBe("VibeChem を引用");
    expect(citeLabel("vi", "linux")).toBe("Trích dẫn VibeChem");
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

  it("accepts only the app languages", () => {
    expect(isMenuLanguage("vi")).toBe(true);
    expect(isMenuLanguage("fr")).toBe(false);
    expect(isMenuLanguage("toString")).toBe(false);
    expect(isMenuLanguage(undefined)).toBe(false);
  });
});
