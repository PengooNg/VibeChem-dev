// SPDX-License-Identifier: GPL-3.0-or-later
// The command registry: U02 (undo from the menu), text-or-canvas routing, enabled states, bridge.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDrawer } from "@/drawer/drawerState";
import i18n from "@/i18n";
import { usePanel } from "@/panel/panelState";
import { setTheme, useTheme } from "@/settings/theme";

import { ungroupSelection, useCanvasView } from "./canvasView";
import {
  type CommandId,
  commandLabel,
  commandState,
  COMMANDS,
  dispatchCommand,
  isEditableElement,
  registerCommandHandler,
  runMenuCommand,
  useMenuCommandBridge,
} from "./commands";
import { useExecution } from "./execution";
import { usePipeline } from "./pipeline";
import { useProject } from "./project";
import { useRecents } from "./recents";

const requestMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
}));

const pipeline = () => usePipeline.getState();
const ids = () => pipeline().nodes.map((n) => n.id);
const select = (...chosen: string[]) => {
  pipeline().onNodesChange(
    pipeline().nodes.map((n) => ({ type: "select", id: n.id, selected: chosen.includes(n.id) })),
  );
};
/** Put a focused element into the page. */
const focusOn = (html: string): void => {
  document.body.innerHTML = html;
  const el = document.body.firstElementChild as HTMLElement;
  el.focus();
  expect(document.activeElement).toBe(el);
};
/** SNV → PLS on the canvas, with a clean history. */
const draw = () => {
  pipeline().add("preprocess.snv", { x: 0, y: 0 });
  pipeline().add("model.pls", { x: 300, y: 50 });
  pipeline().connect({ source: "nd_1", sourceHandle: "a", target: "nd_2", targetHandle: "b" });
  usePipeline.temporal.getState().clear();
};
const openProject = () => {
  useProject.setState({ project: { project_id: "prj_1", name: "NIR", path: "p" } as never });
};
const bridge = (methods: object) => {
  window.vibechem = methods as unknown as typeof window.vibechem;
};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  usePipeline.setState({
    meta: null,
    nodes: [],
    edges: [],
    groups: [],
    execGroups: [],
    frames: [],
    annotations: [],
    next: 1,
  });
  usePipeline.temporal.getState().clear();
  useProject.setState({ project: null, save: null, error: null, checked: null });
  useExecution.setState({
    manualRunId: null,
    autoRunId: null,
    autoRun: true,
    error: null,
    refusalKey: null,
  });
  useCanvasView.setState({
    focusMode: false,
    region: null,
    pickedGroup: null,
    notes: [],
    noteClipboard: [],
  });
  useDrawer.setState({ poppedOut: [] });
  usePanel.setState({ poppedOut: false, nodeId: null, open: false });
  useRecents.setState({ projects: [], files: [] });
});

afterEach(() => {
  cleanup();
  delete window.vibechem;
});

describe("isEditableElement", () => {
  it.each([
    ["<input>", true],
    ['<input type="number">', true],
    ["<textarea></textarea>", true],
    ["<select></select>", false],
    ['<div contenteditable="true"></div>', true],
    ['<div role="textbox"></div>', true],
    ['<input type="checkbox">', false],
    ['<input type="radio">', false],
    ['<input type="range">', false],
    ['<input type="button">', false],
    ['<div contenteditable="false"></div>', false],
    ["<button></button>", false],
    ["<div></div>", false],
  ])("%s → %s", (html, editable) => {
    document.body.innerHTML = html;
    expect(isEditableElement(document.body.firstElementChild)).toBe(editable);
  });

  it("takes no element as not editable", () => {
    expect(isEditableElement(null)).toBe(false);
  });
});

describe("block settings", () => {
  it("open in the Block panel while no canvas is there to do it", () => {
    usePipeline.getState().add("preprocess.snv");
    const id = usePipeline.getState().nodes[0]?.id;
    usePipeline.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: true })) }));
    expect(dispatchCommand("block.open_settings")).toBe(true);
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: id });
  });
});

describe("undo and redo (U02)", () => {
  it("the menu command undoes and redoes the canvas when no text field has the focus", () => {
    const nativeEdit = vi.fn(() => Promise.resolve());
    bridge({ nativeEdit });
    pipeline().add("preprocess.snv");
    runMenuCommand({ id: "edit.undo" });
    expect(ids()).toEqual([]);
    runMenuCommand({ id: "edit.redo" });
    expect(ids()).toEqual(["nd_1"]);
    expect(nativeEdit).not.toHaveBeenCalled();
  });

  it("the menu command undoes the text, not the canvas, while a text field has the focus", () => {
    const nativeEdit = vi.fn(() => Promise.resolve());
    bridge({ nativeEdit });
    pipeline().add("preprocess.snv");
    focusOn("<input>");
    runMenuCommand({ id: "edit.undo" });
    runMenuCommand({ id: "edit.redo" });
    expect(nativeEdit.mock.calls).toEqual([["undo"], ["redo"]]);
    expect(ids()).toEqual(["nd_1"]);
  });

  it("falls back to execCommand without the desktop bridge", () => {
    const exec = vi.fn(() => true);
    document.execCommand = exec;
    pipeline().add("preprocess.snv");
    focusOn("<textarea></textarea>");
    dispatchCommand("edit.undo");
    expect(exec).toHaveBeenCalledWith("undo");
    expect(ids()).toEqual(["nd_1"]);
  });

  it("names the step it undoes and redoes, else says just Undo", () => {
    expect(commandLabel("edit.undo")).toBe("Undo");
    pipeline().add("preprocess.snv");
    expect(commandLabel("edit.undo")).toBe("Undo add Standard normal variate (SNV)");
    select("nd_1");
    dispatchCommand("edit.delete");
    expect(commandLabel("edit.undo")).toBe("Undo delete Standard normal variate (SNV)");
    dispatchCommand("edit.undo");
    expect(commandLabel("edit.redo")).toBe("Redo delete Standard normal variate (SNV)");
    pipeline().setParam("nd_1", "ddof", 1);
    expect(commandLabel("edit.undo")).toBe("Undo");
    pipeline().add("model.pls");
    focusOn("<input>"); // Undo now means the text
    expect(commandLabel("edit.undo")).toBe("Undo");
  });
});

describe("clipboard, delete and select all", () => {
  it("acts on the text of a focused field and leaves the canvas alone", () => {
    const nativeEdit = vi.fn(() => Promise.resolve());
    const exec = vi.fn(() => true);
    bridge({ nativeEdit });
    document.execCommand = exec;
    draw();
    select("nd_1");
    focusOn("<input>");
    for (const id of ["edit.cut", "edit.copy", "edit.paste", "edit.select_all"] as const) {
      expect(COMMANDS[id].isEnabled(), id).toBe(true);
      dispatchCommand(id);
    }
    dispatchCommand("edit.delete");
    expect(nativeEdit.mock.calls).toEqual([["cut"], ["copy"], ["paste"], ["selectAll"]]);
    expect(exec).toHaveBeenCalledWith("delete");
    expect(ids()).toEqual(["nd_1", "nd_2"]);
  });

  it("copies selected text of the page, such as an error message, rather than blocks", () => {
    const nativeEdit = vi.fn(() => Promise.resolve());
    bridge({ nativeEdit });
    document.body.innerHTML = "<p>HTTP 500</p>";
    window.getSelection()?.selectAllChildren(document.body);
    expect(COMMANDS["edit.copy"].isEnabled()).toBe(true);
    dispatchCommand("edit.copy");
    expect(nativeEdit).toHaveBeenCalledWith("copy");
    window.getSelection()?.removeAllRanges();
  });

  it("copies and pastes blocks with the wires between them, one undo entry per paste", () => {
    draw();
    expect(COMMANDS["edit.copy"].isEnabled()).toBe(false);
    dispatchCommand("edit.select_all");
    dispatchCommand("edit.copy");
    dispatchCommand("edit.paste");
    dispatchCommand("edit.paste");
    const { nodes, edges } = pipeline();
    expect(new Set(nodes.map((n) => n.id)).size).toBe(6);
    expect(nodes.map((n) => n.position.x)).toEqual([0, 300, 24, 324, 48, 348]);
    expect(nodes.filter((n) => n.selected).map((n) => n.id)).toEqual(ids().slice(4));
    expect(edges).toHaveLength(3);
    expect(edges[2]).toMatchObject({ source: ids()[4], target: ids()[5], targetHandle: "b" });
    dispatchCommand("edit.undo");
    expect(pipeline().nodes).toHaveLength(4);
  });

  it("deletes or cuts a block with its wires as one undo entry", () => {
    for (const id of ["edit.delete", "edit.cut"] as const) {
      usePipeline.setState({ nodes: [], edges: [], next: 1 });
      draw();
      select("nd_1");
      dispatchCommand(id);
      expect(ids()).toEqual(["nd_2"]);
      expect(pipeline().edges).toEqual([]);
      dispatchCommand("edit.undo");
      expect(ids()).toEqual(["nd_1", "nd_2"]);
      expect(pipeline().edges).toHaveLength(1);
    }
    dispatchCommand("edit.paste"); // what was cut
    expect(pipeline().nodes.at(-1)?.data.blockId).toBe("preprocess.snv");
  });
});

/** What the test reads of an Electron menu item. */
interface Item {
  id?: string;
  label?: string;
  accelerator?: string;
  submenu?: Item[];
}
const flat = (items: Item[]): Item[] =>
  items.flatMap((item) => [item, ...flat(item.submenu ?? [])]);

describe("selected notes", () => {
  const notes = () => pipeline().annotations.map((a) => a.id);
  beforeEach(() => {
    pipeline().addTextNote({ x: 0, y: 0 }, "a");
  });

  it("are what Cut, Copy, Paste, Duplicate and Delete mean", () => {
    const EDITS = ["edit.cut", "edit.copy", "edit.duplicate", "edit.delete"] as const;
    for (const id of EDITS) expect(COMMANDS[id].isEnabled(), id).toBe(false);
    useCanvasView.getState().selectNotes(["nt_1"]);
    for (const id of EDITS) expect(COMMANDS[id].isEnabled(), id).toBe(true);
    dispatchCommand("edit.duplicate");
    expect(notes()).toEqual(["nt_1", "nt_2"]);
    expect(useCanvasView.getState().notes).toEqual(["nt_2"]);
    dispatchCommand("edit.cut");
    expect(notes()).toEqual(["nt_1"]);
    dispatchCommand("edit.paste");
    expect(notes()).toEqual(["nt_1", "nt_3"]);
    dispatchCommand("edit.delete");
    expect(notes()).toEqual(["nt_1"]);
    dispatchCommand("edit.undo");
    expect(notes()).toEqual(["nt_1", "nt_3"]);
  });

  it("give Paste back to the blocks once blocks are copied", () => {
    useCanvasView.getState().selectNotes(["nt_1"]);
    dispatchCommand("edit.copy");
    pipeline().add("preprocess.snv", { x: 0, y: 0 });
    select(ids()[0] ?? "");
    useCanvasView.getState().selectNotes([]);
    select(ids()[0] ?? "");
    dispatchCommand("edit.copy");
    dispatchCommand("edit.paste");
    expect(notes()).toEqual(["nt_1"]);
    expect(ids()).toHaveLength(2);
  });
});

describe("a picked executable group", () => {
  beforeEach(() => {
    pipeline().add("preprocess.snv", { x: 0, y: 0 });
    pipeline().add("preprocess.msc", { x: 200, y: 0 });
    useCanvasView.getState().pickGroup(pipeline().addExecGroup("best_of", ids()));
  });

  it("loses its frame, not its blocks, on Delete", () => {
    expect(COMMANDS["edit.delete"].isEnabled()).toBe(true);
    dispatchCommand("edit.delete");
    expect(pipeline().execGroups).toEqual([]);
    expect(ids()).toHaveLength(2);
    expect(COMMANDS["edit.delete"].isEnabled()).toBe(false);
    dispatchCommand("edit.undo");
    expect(pipeline().execGroups).toHaveLength(1);
  });

  it("stays when blocks are selected: Delete means these", () => {
    pipeline().add("model.pls", { x: 400, y: 0 });
    select(ids()[2] ?? "");
    dispatchCommand("edit.delete");
    expect(pipeline().execGroups).toHaveLength(1);
    expect(ids()).toHaveLength(2);
  });

  it("is dissolved by Ctrl+Shift+G, itself or a block of it being selected", () => {
    ungroupSelection();
    expect(pipeline().execGroups).toEqual([]);
    pipeline().addExecGroup("one_of", ids());
    ungroupSelection();
    expect(pipeline().execGroups).toHaveLength(1); // nothing is selected
    select(ids()[0] ?? "");
    ungroupSelection();
    expect(pipeline().execGroups).toEqual([]);
  });
});

describe("registry", () => {
  it("covers the seven menus, with unique shortcuts and defaults equal to the EN strings", () => {
    const all = Object.values(COMMANDS);
    expect(new Set(all.map((c) => c.menu))).toEqual(
      new Set(["file", "edit", "view", "block", "run", "window", "help"]),
    );
    const keys = all.flatMap((c) => (c.shortcut === undefined ? [] : [c.shortcut.accelerator]));
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of all) {
      expect(commandLabel(c.id)).toBeTruthy();
      if (i18n.exists(c.labelKey)) expect(i18n.t(c.labelKey), c.id).toBe(c.defaultLabel);
    }
  });

  it("agrees with the native menu on ids, labels and accelerators", async () => {
    // From the Vite root and not a literal: the web tsconfig has no Node or Electron types.
    const module = "/main/menu.ts";
    const { menuTemplate } = (await import(/* @vite-ignore */ module)) as {
      menuTemplate: (...args: unknown[]) => Item[];
    };
    const actions = { command: vi.fn(), native: vi.fn() };
    const native = new Map(
      flat(
        menuTemplate("en", "win32", false, actions, {
          openPopouts: ["data", "results", "panel"],
        }),
      ).flatMap((item) => (item.id === undefined ? [] : [[item.id, item] as const])),
    );
    // The seven menus, Export, the ways to align and the example datasets have an id only for the
    // menu bar of the page.
    const menus = ["file", "edit", "view", "block", "run", "window", "help", "file.export"];
    const commands = [...native.keys()].filter(
      (id) =>
        !menus.includes(id) &&
        !id.startsWith("block.align:") &&
        !id.startsWith("help.example_data:"),
    );
    expect([...native.keys()].filter((id) => id.startsWith("help.example_data:"))).toEqual([
      "help.example_data:general_table",
      "help.example_data:olive_oil_ftir",
      "help.example_data:wheat_nir",
      "help.example_data:polymer_raman",
      "help.example_data:nir_transfer",
    ]);
    // The recent-projects entry is wired to the page's recent list and not yet in main/menu.ts.
    const pageOnly = new Set<CommandId>(["file.open_recent"]);
    expect(commands.sort()).toEqual(
      Object.keys(COMMANDS)
        .filter((id) => !pageOnly.has(id as CommandId))
        .sort(),
    );
    for (const c of Object.values(COMMANDS)) {
      if (pageOnly.has(c.id)) continue;
      expect(native.get(c.id)?.label, c.id).toBe(c.defaultLabel);
      // Redo is Ctrl+Y in the Windows and Linux menus.
      if (c.shortcut !== undefined && c.id !== "edit.redo") {
        expect(native.get(c.id)?.accelerator, c.id).toBe(c.shortcut.accelerator);
      }
    }
  });

  it("keeps a command without an action disabled until a handler is registered", () => {
    const handler = vi.fn();
    expect(COMMANDS["edit.settings"].isEnabled()).toBe(false);
    expect(dispatchCommand("edit.settings")).toBe(false);
    const stop = registerCommandHandler("edit.settings", handler);
    expect(COMMANDS["edit.settings"].isEnabled()).toBe(true);
    expect(dispatchCommand("edit.settings")).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
    stop();
    expect(COMMANDS["edit.settings"].isEnabled()).toBe(false);
  });

  it("a later handler wins, and a late clean-up of the earlier one does not remove it", () => {
    const [first, second] = [vi.fn(), vi.fn()];
    const stopFirst = registerCommandHandler("view.fit", first);
    const stopSecond = registerCommandHandler("view.fit", second);
    stopFirst();
    pipeline().add("preprocess.snv");
    dispatchCommand("view.fit");
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
    stopSecond();
  });

  it("shows a failed command under the app bar", async () => {
    const error = new Error("no");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stop = registerCommandHandler("edit.settings", () => Promise.reject(error));
    dispatchCommand("edit.settings");
    await waitFor(() => {
      expect(useExecution.getState().error).toBe(error);
    });
    stop();
    log.mockRestore();
  });

  it("enables Run and Stop as the toolbar does, and says why a run cannot start", () => {
    dispatchCommand("run.all");
    expect(useExecution.getState().refusalKey).toBe("execution.refuse.no_project");
    openProject();
    draw();
    expect(COMMANDS["run.all"].isEnabled()).toBe(true);
    expect(COMMANDS["run.selected"].isEnabled()).toBe(false);
    dispatchCommand("run.selected");
    expect(useExecution.getState().refusalKey).toBe("execution.refuse.no_selection");
    select("nd_1");
    expect(COMMANDS["run.selected"].isEnabled()).toBe(true);
    expect(COMMANDS["run.stop"].isEnabled()).toBe(false);
    useExecution.setState({ manualRunId: "run_1" });
    expect(COMMANDS["run.all"].isEnabled()).toBe(false);
    expect(COMMANDS["run.stop"].isEnabled()).toBe(true);
    useExecution.setState({ manualRunId: null, autoRunId: "run_2" });
    expect(COMMANDS["run.all"].isEnabled()).toBe(true); // it takes the place of an auto-run
    expect(COMMANDS["run.stop"].isEnabled()).toBe(true);
  });

  it("checks and toggles auto-run, focus mode, wait for Run and the theme", () => {
    dispatchCommand("run.auto_run");
    expect(COMMANDS["run.auto_run"].isChecked?.()).toBe(false);
    dispatchCommand("view.focus_mode");
    expect(COMMANDS["view.focus_mode"].isChecked?.()).toBe(true);
    draw();
    select("nd_1", "nd_2");
    dispatchCommand("block.wait_for_run");
    expect(COMMANDS["block.wait_for_run"].isChecked?.()).toBe(true);
    expect(pipeline().nodes.map((n) => n.data.autoRun)).toEqual([false, false]);
    dispatchCommand("edit.undo"); // both blocks in one entry
    expect(pipeline().nodes.map((n) => n.data.autoRun)).toEqual([undefined, undefined]);
    setTheme("daylight");
    dispatchCommand("view.toggle_theme");
    expect(useTheme.getState().theme).toBe("moonlight");
    setTheme("daylight");
  });

  it("aligns the selected blocks as asked", () => {
    draw();
    select("nd_1", "nd_2");
    dispatchCommand("block.align", { how: "align-top" });
    expect(pipeline().nodes.map((n) => n.position)).toEqual([
      { x: 0, y: 0 },
      { x: 300, y: 0 },
    ]);
  });

  it("distributes three blocks or more: two have nothing between them", () => {
    draw();
    select("nd_1", "nd_2");
    const { isEnabled } = COMMANDS["block.align"];
    expect(isEnabled(undefined, { how: "align-top" })).toBe(true);
    for (const how of ["distribute-h", "distribute-v"] as const) {
      expect(isEnabled(undefined, { how }), how).toBe(false);
      expect(dispatchCommand("block.align", { how }), how).toBe(false);
    }
    pipeline().add("model.pcr", { x: 900, y: 0 });
    select(...ids());
    expect(dispatchCommand("block.align", { how: "distribute-h" })).toBe(true);
  });

  it("focuses open pop-out windows and brings them all back", () => {
    const openPopout = vi.fn(() => Promise.resolve());
    const closePopout = vi.fn(() => Promise.resolve());
    bridge({ openPopout, closePopout });
    openProject();
    expect(commandState().openPopouts).toEqual([]);
    expect(COMMANDS["window.bring_all_back"].isEnabled()).toBe(false);
    expect(COMMANDS["window.focus_popout:data"].isEnabled()).toBe(false);

    useDrawer.setState({ poppedOut: ["data"] });
    expect(commandState().openPopouts).toEqual(["data"]);
    expect(COMMANDS["window.bring_all_back"].isEnabled()).toBe(true);
    expect(COMMANDS["window.focus_popout:data"].isEnabled()).toBe(true);
    expect(COMMANDS["window.focus_popout:results"].isEnabled()).toBe(false);
    expect(COMMANDS["window.focus_popout:panel"].isEnabled()).toBe(false);

    dispatchCommand("window.focus_popout:data");
    expect(openPopout).toHaveBeenLastCalledWith("data", { projectId: "prj_1" });
    usePanel.setState({ poppedOut: true, nodeId: "nd_2" });
    expect(commandState().openPopouts).toEqual(["data", "panel"]);
    dispatchCommand("window.focus_popout:panel");
    expect(openPopout).toHaveBeenLastCalledWith("panel", { projectId: "prj_1", nodeId: "nd_2" });
    // The window's address stays: another one would load its page anew.
    usePanel.setState({ nodeId: "nd_3" });
    dispatchCommand("window.focus_popout:panel");
    expect(openPopout).toHaveBeenLastCalledWith("panel", { projectId: "prj_1", nodeId: "nd_2" });

    dispatchCommand("window.bring_all_back");
    expect(closePopout.mock.calls.sort()).toEqual([["data"], ["panel"]]);
  });

  it("exports a figure only from a project", () => {
    const stop = registerCommandHandler("file.export_figure", vi.fn());
    expect(COMMANDS["file.export_figure"].isEnabled()).toBe(false);
    openProject();
    expect(COMMANDS["file.export_figure"].isEnabled()).toBe(true);
    stop();
  });

  it("enables model and figure export once a handler is registered", () => {
    openProject();
    for (const id of ["file.export_model", "file.export_figure"] as const) {
      const handler = vi.fn();
      expect(COMMANDS[id].menu, id).toBe("file");
      expect(COMMANDS[id].isEnabled(), id).toBe(false);
      const stop = registerCommandHandler(id, handler);
      expect(COMMANDS[id].isEnabled(), id).toBe(true);
      expect(dispatchCommand(id), id).toBe(true);
      expect(handler, id).toHaveBeenCalledOnce();
      stop();
      expect(COMMANDS[id].isEnabled(), id).toBe(false);
    }
  });

  it("enables opening a recent project from the list or a named path", () => {
    const handler = vi.fn();
    const stop = registerCommandHandler("file.open_recent", handler);
    expect(COMMANDS["file.open_recent"].isEnabled()).toBe(false);
    expect(dispatchCommand("file.open_recent")).toBe(false);

    useRecents.setState({ projects: ["/lab/honey"] });
    expect(COMMANDS["file.open_recent"].isEnabled()).toBe(true);
    expect(dispatchCommand("file.open_recent")).toBe(true);
    expect(handler).toHaveBeenLastCalledWith(undefined);
    expect(dispatchCommand("file.open_recent", { path: "/lab/oil" })).toBe(true);
    expect(handler).toHaveBeenLastCalledWith({ path: "/lab/oil" });
    runMenuCommand({ id: "file.open_recent", path: "/lab/ice" });
    expect(handler).toHaveBeenLastCalledWith({ path: "/lab/ice" });
    stop();
    expect(COMMANDS["file.open_recent"].isEnabled()).toBe(false);
  });

  it("enables Example data once a handler is registered", () => {
    const handler = vi.fn();
    expect(COMMANDS["help.example_data"].isEnabled()).toBe(false);
    const stop = registerCommandHandler("help.example_data", handler);
    expect(COMMANDS["help.example_data"].isEnabled()).toBe(true);
    expect(dispatchCommand("help.example_data")).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
    stop();
    expect(COMMANDS["help.example_data"].isEnabled()).toBe(false);
  });
});

describe("runMenuCommand", () => {
  it("ignores anything that is not a command", () => {
    for (const message of [null, "edit.undo", { id: "toString" }, { id: 3 }, {}]) {
      expect(() => {
        runMenuCommand(message);
      }).not.toThrow();
    }
  });

  it("C12: a menu key pressed while typing runs only text, File and Settings commands", () => {
    draw();
    select("nd_1");
    focusOn("<input>");
    runMenuCommand({ id: "edit.duplicate", keys: true });
    expect(ids()).toHaveLength(2);
    runMenuCommand({ id: "edit.duplicate" }); // picked in the menu
    expect(ids()).toHaveLength(3);
    const settings = vi.fn();
    const stop = registerCommandHandler("edit.settings", settings);
    runMenuCommand({ id: "edit.settings", keys: true });
    expect(settings).toHaveBeenCalledOnce();
    stop();
  });
});

describe("useMenuCommandBridge", () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);

  it("runs menu commands and pushes each change of the menu state once", async () => {
    requestMock.mockImplementation(
      (_c: unknown, _method: string, route: string, options?: { body: object }) =>
        Promise.resolve(
          route === "/api/v1/system"
            ? { cpu_cores_logical: 8 }
            : (options?.body ?? { cores_to_use: 4 }),
        ),
    );
    let send: (message: unknown) => void = () => undefined;
    const stop = vi.fn();
    const syncMenuState = vi.fn();
    bridge({
      onMenuCommand: (listener: typeof send) => {
        send = listener;
        return stop;
      },
      syncMenuState,
    });
    const last = () =>
      syncMenuState.mock.lastCall?.[0] as {
        enabled: Record<CommandId, boolean>;
        undoLabel?: string;
        cores?: object;
        openPopouts: string[];
      };
    const { unmount } = renderHook(useMenuCommandBridge, { wrapper });
    await waitFor(() => {
      expect(last().cores).toEqual({ current: 4, max: 8 });
    });
    expect(last().enabled["edit.undo"]).toBe(false);
    expect(last().openPopouts).toEqual([]);
    act(() => {
      pipeline().add("preprocess.snv");
    });
    await waitFor(() => {
      expect(last().enabled["edit.undo"]).toBe(true);
    });
    expect(last().undoLabel).toBe("Undo add Standard normal variate (SNV)");
    act(() => {
      useDrawer.setState({ poppedOut: ["data"] });
      usePanel.setState({ poppedOut: true });
    });
    await waitFor(() => {
      expect(last().openPopouts).toEqual(["data", "panel"]);
    });
    expect(last().enabled["window.bring_all_back"]).toBe(true);
    expect(last().enabled["window.focus_popout:data"]).toBe(true);
    expect(last().enabled["window.focus_popout:results"]).toBe(false);

    // Several changes in one go are one message.
    const sent = syncMenuState.mock.calls.length;
    act(() => {
      pipeline().place({ nd_1: { x: 9, y: 9 } });
      pipeline().place({ nd_1: { x: 0, y: 0 } });
    });
    await waitFor(() => {
      expect(last().undoLabel).toBe("Undo move Standard normal variate (SNV)");
    });
    expect(syncMenuState.mock.calls.length).toBe(sent + 1);

    // Focus in a text field: Edit acts on the text.
    act(() => {
      focusOn("<input>");
    });
    await waitFor(() => {
      expect(last().enabled["edit.paste"]).toBe(true);
    });
    act(() => {
      send({ id: "run.cores", cores: 6 });
    });
    await waitFor(() => {
      expect(last().cores).toEqual({ current: 6, max: 8 });
    });
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });
});
