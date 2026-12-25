// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas shortcuts: key map (UI_GUIDE.md §8) and the C12 guard.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { COMMANDS, dispatchCommand } from "@/state/commands";
import { usePipeline } from "@/state/pipeline";

import { type Action, ignoredKey, shortcutFor, useShortcuts } from "./shortcuts";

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

describe("useShortcuts", () => {
  afterEach(() => {
    cleanup();
    usePipeline.setState({ nodes: [], edges: [], next: 1 });
    usePipeline.temporal.getState().clear();
  });
  /** Every action's handler, recording the actions the canvas runs itself. */
  const setup = () => {
    const ran = vi.fn<(action: Action) => void>();
    const handlers = new Proxy({} as Record<Action, () => void>, {
      get: (_target, action) => () => {
        ran(action as Action);
      },
    });
    renderHook(() => {
      useShortcuts(handlers);
    });
    return ran;
  };
  const type = (key: string, init: KeyboardEventInit = {}) => {
    act(() => {
      window.dispatchEvent(press(key, { cancelable: true, ...init }));
    });
  };

  it("runs app commands through the registry, and the canvas's own actions itself", () => {
    const ran = setup();
    act(() => void usePipeline.getState().add("preprocess.snv"));
    type("z", { ctrlKey: true });
    expect(usePipeline.getState().nodes).toHaveLength(0);
    type("y", { ctrlKey: true });
    expect(usePipeline.getState().nodes).toHaveLength(1);
    expect(ran).not.toHaveBeenCalled();
    type("k", { ctrlKey: true });
    expect(ran).toHaveBeenLastCalledWith("palette");
  });

  it("does nothing behind an open modal window, not even Run", () => {
    const ran = setup();
    act(() => void usePipeline.getState().add("preprocess.snv"));
    const all = vi.spyOn(COMMANDS["run.all"], "refuse");
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    const button = modal.appendChild(document.createElement("button"));
    const seen = vi.fn();
    button.addEventListener("keydown", seen);
    document.body.append(modal);
    const send = (key: string, init: KeyboardEventInit = {}) => {
      const event = press(key, { bubbles: true, cancelable: true, ...init });
      act(() => void button.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const keys: [string, KeyboardEventInit?][] = [
      ["Enter", { ctrlKey: true }],
      ["Enter", { metaKey: true, shiftKey: true }],
      ["/"],
      ["f"],
      ["?"],
      ["k", { ctrlKey: true }],
      ["z", { ctrlKey: true }],
    ];
    for (const [key, init] of keys) expect(send(key, init)).toBe(false);
    expect(seen).toHaveBeenCalledTimes(keys.length); // the window itself still gets them
    expect(ran).not.toHaveBeenCalled();
    expect(all).not.toHaveBeenCalled();
    expect(usePipeline.getState().nodes).toHaveLength(1);
    // A sheet that is not modal takes nothing away.
    modal.setAttribute("aria-modal", "false");
    send("f");
    expect(ran).toHaveBeenCalledWith("fit");
    modal.remove();
    all.mockRestore();
  });

  it("gives the menu the canvas's Fit and shortcut sheet", () => {
    const ran = setup();
    act(() => void usePipeline.getState().add("preprocess.snv"));
    dispatchCommand("view.fit");
    dispatchCommand("help.shortcuts");
    type("f");
    expect(ran.mock.calls).toEqual([["fit"], ["sheet"], ["fit"]]);
  });

  it("runs on Ctrl/⌘+(Shift+)Enter before a focused block sees the key (React Flow toggles it)", () => {
    setup();
    const refused = vi.spyOn(COMMANDS["run.selected"], "refuse");
    const block = document.createElement("div");
    const seen = vi.fn();
    block.addEventListener("keydown", seen);
    document.body.append(block);
    const send = (init: KeyboardEventInit) => {
      const event = press("Enter", { bubbles: true, cancelable: true, ...init });
      act(() => void block.dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(send({ ctrlKey: true, shiftKey: true })).toBe(true);
    expect(send({ metaKey: true, shiftKey: true })).toBe(true);
    expect(refused).toHaveBeenCalledTimes(2); // nothing is selected: it says so, once each
    expect(send({ ctrlKey: true, shiftKey: true, repeat: true })).toBe(true); // held: no second run
    expect(refused).toHaveBeenCalledTimes(2);
    expect(send({ ctrlKey: true })).toBe(true);
    expect(seen).not.toHaveBeenCalled();
    expect(send({})).toBe(false); // plain Enter still selects the block
    expect(seen).toHaveBeenCalledTimes(1);
    block.remove();
  });
});
