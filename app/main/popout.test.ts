// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/popout.test.ts — pop-out windows: allowed kinds and ids, one window per kind, closing.
// @vitest-environment node
import type { BrowserWindow, WebPreferences } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPopoutManager, type PopoutKind, type PopoutWindow } from "./popout";

/** Compile-time check: Electron's own window fits the interface. */
export const fitsElectron = (window: BrowserWindow): PopoutWindow => window;

class FakeWindow implements PopoutWindow {
  destroyed = false;
  minimized = false;
  private closed: (() => void)[] = [];
  loadURL = vi.fn((url: string) => (url === "" ? Promise.reject(new Error()) : Promise.resolve()));
  restore = vi.fn(() => {
    this.minimized = false;
  });
  show = vi.fn();
  focus = vi.fn();
  menuBar = true;
  removeMenu = vi.fn(() => {
    this.menuBar = false;
  });
  setMenuBarVisibility = vi.fn();
  isDestroyed = () => this.destroyed;
  isMinimized = () => this.minimized;
  on = (_event: "closed", listener: () => void) => this.closed.push(listener);
  close = () => {
    this.destroyed = true;
    for (const listener of this.closed) listener();
  };
}

function setup(pageUrl = "app://vibechem/index.html") {
  const made: { kind: PopoutKind; window: FakeWindow; webPreferences: WebPreferences }[] = [];
  const onClosed = vi.fn();
  const manager = createPopoutManager({
    pageUrl,
    preload: "/out/preload/index.cjs",
    onClosed,
    createWindow: (kind, { webPreferences }) => {
      const window = new FakeWindow();
      made.push({ kind, window, webPreferences });
      return window;
    },
  });
  return { made, onClosed, manager };
}
const target = { projectId: "prj_01JD8P", nodeId: "nd_1" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createPopoutManager", () => {
  it("opens the app's own page behind the same security boundary as the main window", () => {
    const { made, manager } = setup();
    manager.open("panel", target);
    expect(made[0]?.window.loadURL).toHaveBeenCalledWith(
      "app://vibechem/index.html?popout=panel&projectId=prj_01JD8P&nodeId=nd_1",
    );
    expect(made[0]?.webPreferences).toEqual({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      preload: "/out/preload/index.cjs",
    });
  });

  it("works on the dev server's address, without a block", () => {
    const { made, manager } = setup("http://localhost:5173");
    manager.open("data", { projectId: "prj_1" });
    expect(made[0]?.window.loadURL).toHaveBeenCalledWith(
      "http://localhost:5173/?popout=data&projectId=prj_1",
    );
  });

  it.each([["settings"], ["__proto__"], [""], [undefined], [["data"]]])(
    "refuses the kind %j",
    (kind) => {
      const { made, manager } = setup();
      expect(() => {
        manager.open(kind, target);
      }).toThrow("popout: bad kind");
      expect(made).toHaveLength(0);
    },
  );

  it.each([
    ["a&popout=data"],
    ["../x"],
    ["https://example.com"],
    ["a b"],
    ["prj_1\n"],
    [""],
    ["x".repeat(129)],
    [7],
    [undefined],
  ])("refuses the project id %j", (projectId) => {
    const { made, manager } = setup();
    expect(() => {
      manager.open("data", { projectId });
    }).toThrow("popout: bad projectId");
    expect(made).toHaveLength(0);
  });

  it("refuses an unsafe block id, and a panel or a preview without a block", () => {
    const { made, manager } = setup();
    expect(() => {
      manager.open("results", { projectId: "prj_1", nodeId: "nd_1#x" });
    }).toThrow("popout: bad nodeId");
    for (const kind of ["panel", "preview"]) {
      expect(() => {
        manager.open(kind, { projectId: "prj_1" });
      }).toThrow("popout: bad nodeId");
    }
    expect(made).toHaveLength(0);
  });

  it("shows the window already open instead of a second one", () => {
    const { made, manager } = setup();
    manager.open("data", target);
    const window = made[0]?.window as FakeWindow;
    window.minimized = true;
    manager.open("data", target);
    expect(made).toHaveLength(1);
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    expect(window.loadURL).toHaveBeenCalledOnce();
    manager.open("results", target);
    expect(made.map((m) => m.kind)).toEqual(["data", "results"]);
  });

  it("points the open window at another block", () => {
    const { made, manager } = setup();
    manager.open("panel", target);
    manager.open("panel", { ...target, nodeId: "nd_2" });
    expect(made).toHaveLength(1);
    expect(made[0]?.window.loadURL).toHaveBeenLastCalledWith(
      "app://vibechem/index.html?popout=panel&projectId=prj_01JD8P&nodeId=nd_2",
    );
  });

  it("keeps the live preview beside the panel of the same block", () => {
    const { made, manager } = setup();
    manager.open("panel", target);
    manager.open("preview", target);
    expect(made.map((m) => m.kind)).toEqual(["panel", "preview"]);
    expect(made[1]?.window.loadURL).toHaveBeenCalledWith(
      "app://vibechem/index.html?popout=preview&projectId=prj_01JD8P&nodeId=nd_1",
    );
  });

  it("reports a window the user closes once, and can open it again", () => {
    const { made, onClosed, manager } = setup();
    manager.open("results", target);
    expect(manager.isOpen("results")).toBe(true);
    made[0]?.window.close();
    expect(onClosed.mock.calls).toEqual([["results"]]);
    expect(manager.isOpen("results")).toBe(false);
    manager.open("results", target);
    expect(made).toHaveLength(2);
  });

  it("closes every window and gives each tab back", () => {
    const { made, onClosed, manager } = setup();
    manager.open("data", target);
    manager.open("panel", target);
    manager.closeAll();
    expect(made.every((m) => m.window.destroyed)).toBe(true);
    expect(onClosed.mock.calls).toEqual([["data"], ["panel"]]);
    manager.closeAll();
    expect(onClosed).toHaveBeenCalledTimes(2);
  });

  it("never keeps a menu bar, also when the application menu is set again", () => {
    const { made, manager } = setup();
    manager.open("data", target);
    manager.open("panel", target);
    manager.open("results", target);
    const windows = made.map((m) => m.window);
    expect(windows.map((w) => w.menuBar)).toEqual([false, false, false]);
    windows[2]?.close();
    // What `Menu.setApplicationMenu` does on Windows and Linux.
    for (const window of windows) window.menuBar = true;
    manager.hideMenuBars();
    expect(windows.map((w) => w.menuBar)).toEqual([false, false, true]); // the closed one is left alone
    expect(windows[0]?.setMenuBarVisibility.mock.calls).toEqual([[false], [false]]);
  });

  it("logs a page that does not load", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const window = new FakeWindow();
    window.loadURL.mockRejectedValue(new Error("ERR_FAILED"));
    createPopoutManager({
      pageUrl: "app://vibechem/index.html",
      preload: "p",
      onClosed: vi.fn(),
      createWindow: () => window,
    }).open("data", target);
    await vi.waitFor(() => {
      expect(log).toHaveBeenCalledOnce();
    });
  });
});
