// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/MenuBar.test.tsx — the menu bar of the page: keys, focus and picks.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppMenuItem } from "@/api/client";
import { commandState } from "@/state/commands";

import { MenuBar } from "./MenuBar";
import { mnemonics } from "./mnemonics";

const item = (id: string, label: string, more: Partial<AppMenuItem> = {}): AppMenuItem => ({
  id,
  type: "normal",
  label,
  enabled: true,
  checked: false,
  ...more,
});
const MENUS: AppMenuItem[] = [
  item("file", "File", {
    submenu: [
      item("file.save", "Save", { shortcut: "Ctrl+S" }),
      { type: "separator", label: "", enabled: true, checked: false },
      item("file.export", "Export", { submenu: [item("file.export_python", "Python script")] }),
    ],
  }),
  item("edit", "Edit", {
    submenu: [
      item("edit.cut", "Cut", { enabled: false }),
      item("edit.paste", "Paste", { shortcut: "Ctrl+V" }),
    ],
  }),
  item("run", "Run", {
    submenu: [item("run.auto_run", "Auto-run", { type: "checkbox", checked: true })],
  }),
];

const pickMenuItem = vi.fn();
let field: HTMLInputElement;

function renderBar() {
  let send: (menu: AppMenuItem[]) => void = () => undefined;
  window.vibechem = {
    onAppMenu: (listener: typeof send) => {
      send = listener;
      return () => undefined;
    },
    pickMenuItem,
  } as unknown as NonNullable<Window["vibechem"]>;
  render(
    <>
      <MenuBar />
      <input aria-label="Name" />
    </>,
  );
  act(() => {
    send(MENUS);
  });
  field = screen.getByRole("textbox", { name: "Name" });
  act(() => {
    field.focus();
  });
}
const name = (label: string) => screen.getByRole("menuitem", { name: label, hidden: true });
const press = (key: string, more: object = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more });
const altAlone = () => {
  press("Alt", { altKey: true });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: "Alt" });
};
const openMenu = () => screen.findByRole("menu");

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  pickMenuItem.mockReset();
  delete window.vibechem;
});

describe("mnemonics", () => {
  const of = (...labels: string[]) =>
    mnemonics(labels.map((label, i) => ({ id: ["file", "edit", "view"][i] ?? "", label })));

  it("takes the first free letter of a label, without its accents", () => {
    expect(of("File", "Edit", "View").map((m) => m.letter)).toEqual(["f", "e", "v"]);
    expect(of("Cửa sổ", "Chạy", "Ưu tiên")).toEqual([
      { letter: "c", at: 0 },
      { letter: "h", at: 1 },
      { letter: "u", at: 0 },
    ]);
  });

  it("falls back on the English letter where a label has none", () => {
    expect(of("ファイル", "编辑")).toEqual([
      { letter: "f", at: -1 },
      { letter: "e", at: -1 },
    ]);
  });
});

describe("MenuBar", () => {
  it("draws nothing where the main process sends no menu", () => {
    render(<MenuBar />);
    expect(screen.queryByRole("menubar")).toBeNull();
  });

  it("uses translucent hover and open backgrounds on its triggers", () => {
    renderBar();
    const trigger = name("File");
    expect(trigger.classList).toContain("hover:bg-foreground/[0.08]");
    expect(trigger.classList).toContain("data-[state=open]:bg-foreground/[0.08]");
    expect(trigger.classList).not.toContain("hover:bg-surface-2");
    expect(trigger.classList).not.toContain("data-[state=open]:bg-surface-2");
  });

  it("opens a menu by mouse and shows its entries, shortcuts and states", async () => {
    renderBar();
    fireEvent.pointerDown(name("Edit"), { button: 0, ctrlKey: false });
    const menu = await openMenu();
    expect(menu.textContent).toContain("Ctrl+V");
    expect(name("Cut").getAttribute("aria-disabled")).toBe("true");
    // The mouse on the next name opens that menu instead.
    fireEvent.pointerEnter(name("Run"));
    await waitFor(() => {
      expect(
        screen.getByRole("menuitemcheckbox", { name: "Auto-run" }).getAttribute("aria-checked"),
      ).toBe("true");
    });
    expect(screen.queryByText("Paste")).toBeNull();
  });

  it("gives the focus back before it sends the pick, so Paste acts on the field", async () => {
    renderBar();
    fireEvent.pointerDown(name("Edit"), { button: 0, ctrlKey: false });
    const menu = await openMenu();
    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });
    expect(commandState().editing).toBe(true); // Edit commands still mean the field
    let focused: Element | null = null;
    pickMenuItem.mockImplementation(() => {
      focused = document.activeElement;
    });
    fireEvent.click(name("Paste"));
    expect(pickMenuItem.mock.calls).toEqual([["edit.paste"]]);
    expect(focused).toBe(field);
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    expect(document.activeElement).toBe(field);
  });

  it("Alt and F10 go to the bar and back; arrows move along it", () => {
    renderBar();
    altAlone();
    expect(document.activeElement).toBe(name("File"));
    press("ArrowLeft");
    expect(document.activeElement).toBe(name("Run"));
    press("ArrowRight");
    press("ArrowRight");
    expect(document.activeElement).toBe(name("Edit"));
    altAlone();
    expect(document.activeElement).toBe(field);
    press("F10");
    expect(document.activeElement).toBe(name("File"));
    press("Escape");
    expect(document.activeElement).toBe(field);
  });

  it("leaves Alt with another key, Shift+F10 and an IME alone", () => {
    renderBar();
    press("Alt", { altKey: true });
    press("x", { altKey: true });
    fireEvent.keyUp(field, { key: "Alt" });
    press("F10", { shiftKey: true });
    press("e", { altKey: true, isComposing: true });
    expect(document.activeElement).toBe(field);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does nothing for Alt+arrow, which moves a tab or a page of the documentation", () => {
    renderBar();
    press("Alt", { altKey: true });
    expect(document.querySelector("[data-menu-bar] .underline")).not.toBeNull();
    press("ArrowLeft", { altKey: true });
    expect(document.querySelector("[data-menu-bar] .underline")).toBeNull();
    expect(fireEvent.keyUp(field, { key: "Alt" })).toBe(false); // used up
    expect(document.activeElement).toBe(field);
    altAlone();
    expect(document.activeElement).toBe(name("File")); // Alt alone still works
  });

  it("Alt+letter opens a menu, arrows go to the next one, Escape returns to the field", async () => {
    renderBar();
    press("e", { altKey: true });
    let menu = await openMenu();
    await waitFor(() => {
      expect(document.activeElement).toBe(name("Paste")); // Cut is disabled
    });
    press("ArrowRight");
    await screen.findByRole("menuitemcheckbox", { name: "Auto-run" });
    press("ArrowRight"); // round to File
    await screen.findByText("Save");
    menu = await openMenu();
    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });
    press("Escape");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    expect(document.activeElement).toBe(field);
    expect(pickMenuItem).not.toHaveBeenCalled();
  });

  it("opens a submenu with → and picks in it", async () => {
    renderBar();
    press("f", { altKey: true });
    await waitFor(() => {
      expect(document.activeElement).toBe(name("Save"));
    });
    press("ArrowDown");
    await waitFor(() => {
      expect(document.activeElement).toBe(name("Export"));
    });
    press("ArrowRight");
    const python = await screen.findByRole("menuitem", { name: "Python script" });
    fireEvent.click(python);
    expect(pickMenuItem.mock.calls).toEqual([["file.export_python"]]);
    expect(document.activeElement).toBe(field);
  });

  it("forgets an old field when the bar takes focus from nowhere or from the canvas", async () => {
    renderBar();
    expect(commandState().editing).toBe(true);
    altAlone();
    expect(document.activeElement).toBe(name("File"));
    press("Escape");
    expect(document.activeElement).toBe(field);
    field.blur();
    expect(document.activeElement).toBe(document.body);
    // A click may report no relatedTarget at all: the old field is not behind the bar any more.
    fireEvent.focus(name("File"));
    expect(commandState().editing).toBe(false);
    // Nor is it behind the bar when the canvas had the focus before the click.
    fireEvent.focus(name("Edit"), { relatedTarget: document.body });
    expect(commandState().editing).toBe(false);
  });

  it("leaves Option and F10 alone on macOS", () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    );
    renderBar();
    expect(screen.queryByRole("menubar")).toBeNull();
    const f10 = new KeyboardEvent("keydown", { key: "F10", bubbles: true, cancelable: true });
    window.dispatchEvent(f10);
    expect(f10.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
    const down = new KeyboardEvent("keydown", { key: "Alt", bubbles: true, cancelable: true });
    window.dispatchEvent(down);
    const up = new KeyboardEvent("keyup", { key: "Alt", bubbles: true, cancelable: true });
    window.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it("keeps its keys from the canvas shortcuts", async () => {
    renderBar();
    const onKey = vi.fn();
    press("e", { altKey: true });
    await openMenu();
    window.addEventListener("keydown", onKey);
    press("p");
    window.removeEventListener("keydown", onKey);
    expect(onKey).not.toHaveBeenCalled();
  });
});
