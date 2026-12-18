// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas shortcuts: key map (UI_GUIDE.md §8) and the C12 guard.
import { describe, expect, it } from "vitest";

import { ignoredKey, shortcutFor } from "./shortcuts";

const press = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key, ...init });

describe("shortcutFor", () => {
  it("maps the §8 keys", () => {
    expect(shortcutFor(press("z", { ctrlKey: true }))).toBe("undo");
    expect(shortcutFor(press("z", { metaKey: true }))).toBe("undo");
    expect(shortcutFor(press("Z", { ctrlKey: true, shiftKey: true }))).toBe("redo");
    expect(shortcutFor(press("y", { ctrlKey: true }))).toBe("redo");
    expect(shortcutFor(press("g", { ctrlKey: true }))).toBe("group");
    expect(shortcutFor(press("G", { ctrlKey: true, shiftKey: true }))).toBe("ungroup");
    expect(shortcutFor(press("F", { ctrlKey: true, shiftKey: true }))).toBe("focus-mode");
    expect(shortcutFor(press("f", { metaKey: true, shiftKey: true }))).toBe("focus-mode");
    expect(shortcutFor(press("L", { ctrlKey: true, shiftKey: true }))).toBe("auto-layout");
    expect(shortcutFor(press("l", { metaKey: true, shiftKey: true }))).toBe("auto-layout");
    expect(shortcutFor(press("g"))).toBeNull();
    expect(shortcutFor(press("f"))).toBe("fit");
    expect(shortcutFor(press("F", { shiftKey: true }))).toBe("fit-selection");
    expect(shortcutFor(press("/"))).toBe("search");
    expect(shortcutFor(press("?", { shiftKey: true }))).toBe("sheet");
    expect(shortcutFor(press("k", { ctrlKey: true }))).toBe("palette");
    expect(shortcutFor(press("k", { metaKey: true }))).toBe("palette");
    expect(shortcutFor(press("a", { ctrlKey: true }))).toBe("select-all");
    expect(shortcutFor(press("d", { metaKey: true }))).toBe("duplicate");
    expect(shortcutFor(press("t", { ctrlKey: true }))).toBe("new-tab");
    expect(shortcutFor(press("Tab", { ctrlKey: true }))).toBe("next-tab");
    expect(shortcutFor(press("Tab", { ctrlKey: true, shiftKey: true }))).toBe("prev-tab");
    expect(shortcutFor(press("Enter", { ctrlKey: true }))).toBe("run-all");
    expect(shortcutFor(press("Enter", { metaKey: true }))).toBe("run-all");
    expect(shortcutFor(press("Enter", { ctrlKey: true, shiftKey: true }))).toBe("run-selected");
  });

  it("ignores other keys and modifiers", () => {
    expect(shortcutFor(press("f", { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(press("z", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(shortcutFor(press("y", { metaKey: true }))).toBeNull();
    expect(shortcutFor(press("z"))).toBeNull();
    expect(shortcutFor(press("D", { ctrlKey: true, shiftKey: true }))).toBeNull();
  });
});

describe("ignoredKey (C12)", () => {
  const from = (el: HTMLElement, init: KeyboardEventInit = {}) => {
    document.body.append(el);
    const event = press("f", { bubbles: true, ...init });
    let ignored: boolean | null = null;
    document.addEventListener("keydown", (e) => (ignored = ignoredKey(e)), { once: true });
    el.dispatchEvent(event);
    el.remove();
    return ignored;
  };

  it("ignores keys typed in fields and during IME composition", () => {
    expect(from(document.createElement("input"))).toBe(true);
    expect(from(document.createElement("textarea"))).toBe(true);
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    expect(from(editable)).toBe(true);
    expect(from(document.createElement("div"), { isComposing: true })).toBe(true);
  });

  it("lets keys on the canvas through", () => {
    expect(from(document.createElement("div"))).toBe(false);
    expect(from(document.createElement("button"))).toBe(false);
  });
});
