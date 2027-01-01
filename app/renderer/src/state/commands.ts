// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/commands.ts — every app command, defined once (plan_phase7.md §2.1).
//
// The native menu (main/menu.ts), the shortcuts (canvas/shortcuts.ts) and the app's own buttons run
// a command with `dispatchCommand`, and read its label, enabled and checked state here, so they
// agree. A command that needs a component's own state has no action here: it stays disabled until
// that component gives it one with `registerCommandHandler`.
//
// Edit commands act on the text while a text field has the focus, else on the canvas (U02).
import type { Edge } from "@xyflow/react";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import type { ExampleDatasetId, PopoutKind } from "@/api/client";
import { type Arrange, arrange } from "@/canvas/arrange";
import { importFile } from "@/data/importData";
import { useDrawer } from "@/drawer/drawerState";
import i18n from "@/i18n";
import { useCoresSetting } from "@/jobs/useJobs";
import { useLearn } from "@/learn/state";
import { LIBRARY_SEARCH_ID } from "@/library/dragType";
import { usePanel } from "@/panel/panelState";
import { closePopOut, openBlockPanel, popOut } from "@/panel/popoutLink";
import { toggleTheme } from "@/settings/theme";
import { loadUpdate, openDownloadPage, useUpdate } from "@/settings/update";

import {
  copyNotes,
  deleteNotes,
  duplicateNotes,
  pasteNotes,
  pickedExecGroup,
  selectedNotes,
  selectedTargets,
  ungroupExecGroup,
  useCanvasView,
} from "./canvasView";
import {
  cancelActiveRun,
  explainRunRefusal,
  exportPipelineJson,
  exportProjectVcz,
  exportPython,
  startRun,
  useExecution,
} from "./execution";
import { openProjectArchive, useArchive } from "./openAt";
import { endBatch, type PipelineNode, startBatch, usePipeline } from "./pipeline";
import { ensureProject, newProject, openProject, saveProject, useProject } from "./project";
import { useRecents } from "./recents";

export type MenuId = "file" | "edit" | "view" | "block" | "run" | "window" | "help";

/** The choice of a command that has several. */
export interface CommandContext {
  /** `block.align` */
  how?: Arrange;
  /** `run.cores` */
  cores?: number;
  /** `help.example_data` */
  example?: ExampleDatasetId;
  /** `file.open_recent`: the project folder to open; the newest recent one when absent. */
  path?: string;
}
type Handler = (context?: CommandContext) => unknown;
type TextEdit = "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll" | "delete";
type Drawn = Pick<ReturnType<typeof usePipeline.getState>, "nodes" | "edges">;

const useCommands = create<{
  handlers: Readonly<Partial<Record<string, Handler>>>;
  /** Blocks cut or copied on the canvas, with the wires between them. */
  clipboard: { nodes: readonly PipelineNode[]; edges: readonly Edge[] } | null;
}>()(() => ({ handlers: {}, clipboard: null }));

const NOT_TEXT = ["button", "checkbox", "color", "file", "image", "radio", "range"]
  .concat("reset", "submit")
  .map((type) => `:not([type="${type}"])`)
  .join("");
const EDITABLE = `input${NOT_TEXT}, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]`;

/** Whether typing goes into `el`, so that Edit commands mean its text. */
export function isEditableElement(el: Element | null): boolean {
  return el !== null && el.closest(EDITABLE) !== null;
}

/** Whether `el` is in the menu bar of the page or in one of its open menus. */
export const isInMenuBar = (el: Element | null): boolean => el?.closest("[data-menu-bar]") != null;

let behindMenuBar: Element | null = null;
/** Remember what has, or had, the focus before the menu bar takes it. */
export function enterMenuBar(from: Element | null = document.activeElement): void {
  if (!isInMenuBar(from)) behindMenuBar = from;
}
/** What has the focus; while the menu bar is in use, what had it: Edit → Paste still means that. */
export const focusedElement = (): Element | null =>
  isInMenuBar(document.activeElement) ? behindMenuBar : document.activeElement;

/** The pop-out windows the drawer and Block panel say are open, in Window menu order. */
const OPEN_POPOUT_KINDS = ["data", "results", "panel"] as const satisfies readonly PopoutKind[];
const poppedOutKinds = (): PopoutKind[] =>
  OPEN_POPOUT_KINDS.filter((kind) =>
    kind === "panel"
      ? usePanel.getState().poppedOut
      : useDrawer.getState().poppedOut.includes(kind),
  );

/** What the commands look at, read from the stores and the page at one moment. */
export function commandState() {
  const { meta, nodes, edges, groups, frames } = usePipeline.getState();
  const { pastStates, futureStates } = usePipeline.temporal.getState();
  const { region, focusMode, noteClipboard } = useCanvasView.getState();
  const { autoRun, manualRunId, autoRunId } = useExecution.getState();
  const project = useProject.getState().project;
  const targets = selectedTargets(nodes, groups, frames, region);
  const now = { nodes, edges };
  return {
    editing: isEditableElement(focusedElement()),
    textSelected: window.getSelection()?.isCollapsed === false,
    projectId: project?.project_id ?? null,
    hasPipeline: project !== null && meta !== null,
    hasBlocks: nodes.length > 0,
    selected: nodes.filter((n) => n.selected === true),
    wireSelected: edges.some((e) => e.selected === true),
    notesSelected: selectedNotes().length > 0,
    execGroupSelected: pickedExecGroup() !== null,
    /** What Run to selected runs. */
    targets,
    /** A manual run is active: no second one starts. */
    running: manualRunId !== null,
    /** A run of either lane is active: Stop ends it. */
    stoppable: manualRunId !== null || autoRunId !== null,
    openingCopy: useArchive.getState().step !== null,
    autoRun,
    focusMode,
    openPopouts: poppedOutKinds(),
    recentProjects: useRecents.getState().projects,
    undo: pastStates.length > 0 ? step(pastStates.at(-1), now) : null,
    redo: futureStates.length > 0 ? step(now, futureStates.at(-1)) : null,
    canUndo: pastStates.length > 0,
    canRedo: futureStates.length > 0,
    clipboard: useCommands.getState().clipboard !== null || noteClipboard.length > 0,
  };
}
export type CommandState = ReturnType<typeof commandState>;

interface Step {
  action: "add" | "delete" | "move" | "connect";
  nodes: readonly PipelineNode[];
}

/** What changed between two states of the canvas; `null` for a change with no short name. */
function step(before: Partial<Drawn> = {}, after: Partial<Drawn> = {}): Step | null {
  const { nodes: old = [], edges: oldEdges = [] } = before;
  const { nodes = [], edges = [] } = after;
  const was = new Map(old.map((n) => [n.id, n]));
  const is = new Set(nodes.map((n) => n.id));
  const added = nodes.filter((n) => !was.has(n.id));
  const gone = old.filter((n) => !is.has(n.id));
  if (added.length > 0 || gone.length > 0) {
    if (gone.length === 0) return { action: "add", nodes: added };
    return added.length === 0 ? { action: "delete", nodes: gone } : null;
  }
  if (edges.length > oldEdges.length) return { action: "connect", nodes: [] };
  const moved = nodes.filter((n) => {
    const from = was.get(n.id)?.position;
    return from?.x !== n.position.x || from.y !== n.position.y;
  });
  return moved.length > 0 ? { action: "move", nodes: moved } : null;
}

/** "delete SNV", "move 3 blocks", "connect nodes". */
function stepText({ action, nodes }: Step): string {
  const [node] = nodes;
  const name =
    nodes.length === 1 && node !== undefined
      ? (node.data.label ??
        i18n.t(`blocks.${node.data.blockId}.title`, { defaultValue: node.data.blockId }))
      : i18n.t("region.blocks", { count: nodes.length });
  switch (action) {
    case "add":
      return i18n.t("app_menu.step_add", { name, defaultValue: "add {{name}}" });
    case "delete":
      return i18n.t("app_menu.step_delete", { name, defaultValue: "delete {{name}}" });
    case "move":
      return i18n.t("app_menu.step_move", { name, defaultValue: "move {{name}}" });
    case "connect":
      return i18n.t("app_menu.step_connect", { defaultValue: "connect nodes" });
  }
}

/** Undo or redo one step of the canvas; an open drag is closed first, as its own step. */
function timeTravel(by: "undo" | "redo"): void {
  endBatch();
  usePipeline.temporal.getState()[by]();
}

const selectedNodes = () => usePipeline.getState().nodes.filter((n) => n.selected === true);

/**
 * Delete the selected notes, or the selected blocks and wires with the wires of those blocks, as one
 * undo entry; with none of them selected, the frame of the picked group.
 */
function deleteSelection(): void {
  const notes = selectedNotes();
  if (notes.length > 0) {
    deleteNotes(notes);
    return;
  }
  const { edges, onNodesChange, onEdgesChange } = usePipeline.getState();
  const gone = new Set(selectedNodes().map((n) => n.id));
  const cut = edges.filter((e) => e.selected === true || gone.has(e.source) || gone.has(e.target));
  const framed = pickedExecGroup();
  if (gone.size === 0 && cut.length === 0 && framed !== null) {
    ungroupExecGroup(framed);
    return;
  }
  startBatch();
  onEdgesChange(cut.map(({ id }) => ({ type: "remove", id })));
  onNodesChange([...gone].map((id) => ({ type: "remove", id })));
  endBatch();
}

function copySelection(): void {
  const notes = selectedNotes();
  copyNotes(notes); // none when blocks are copied: Paste then means the blocks
  if (notes.length > 0) return;
  const nodes = selectedNodes();
  const ids = new Set(nodes.map((n) => n.id));
  const edges = usePipeline.getState().edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  if (nodes.length > 0) useCommands.setState({ clipboard: { nodes, edges } });
}

/** How far a pasted block lands from the one before, canvas px (as a duplicate does). */
const PASTE_OFFSET = 24;

/** Add the copied notes or blocks, a little lower right each time; they become the selection. */
function paste(): void {
  if (useCanvasView.getState().noteClipboard.length > 0) pasteNotes();
  else pasteBlocks();
}

function pasteBlocks(): void {
  const { clipboard } = useCommands.getState();
  if (clipboard === null) return;
  const nodes = clipboard.nodes.map((n) => ({
    ...n,
    position: { x: n.position.x + PASTE_OFFSET, y: n.position.y + PASTE_OFFSET },
  }));
  useCommands.setState({ clipboard: { ...clipboard, nodes } });
  usePipeline.setState((s) => {
    let { next } = s;
    const copyOf = new Map(nodes.map((n) => [n.id, `nd_${String(next++)}`]));
    const copy = (id: string) => copyOf.get(id) ?? id;
    return {
      nodes: [
        ...s.nodes.map((n) => ({ ...n, selected: false })),
        ...nodes.map(({ id, type, data, position }) => ({
          id: copy(id),
          type,
          data,
          position,
          selected: true,
        })),
      ],
      edges: [
        ...s.edges,
        ...clipboard.edges.map(({ source, sourceHandle, target, targetHandle }) => ({
          id: `eg_${String(next++)}`,
          source: copy(source),
          sourceHandle,
          target: copy(target),
          targetHandle,
        })),
      ],
      next,
    };
  });
}

function alignSelection(how: Arrange): void {
  usePipeline.getState().place(
    arrange(
      selectedNodes().map((n) => ({
        id: n.id,
        position: n.position,
        width: n.measured?.width ?? 0,
        height: n.measured?.height ?? 0,
      })),
      how,
    ),
  );
}

/** Blocks that always wait for Run; taking that back returns them to their block's default. */
const waits = (s: CommandState) =>
  s.selected.length > 0 && s.selected.every((n) => n.data.autoRun === false);

function toggleWaitForRun(): void {
  const value = waits(commandState()) ? null : false;
  startBatch();
  for (const n of selectedNodes()) usePipeline.getState().setAutoRun(n.id, value);
  endBatch();
}

/** Show the block library's search field; focus mode hides it. */
function findBlock(): void {
  const focus = () => document.getElementById(LIBRARY_SEARCH_ID)?.focus();
  if (!useCanvasView.getState().focusMode) focus();
  else {
    useCanvasView.getState().setFocusMode(false);
    requestAnimationFrame(focus);
  }
}

/** Open the Docs of a block, or of the app; focus mode hides that panel. */
function openDocs(blockId: string | null): void {
  useCanvasView.getState().setFocusMode(false);
  useLearn.getState().openLearn(blockId);
}

/** A newer version shows its notice; otherwise the release page says what the latest one is. */
async function checkForUpdates(): Promise<void> {
  useUpdate.setState({ dismissed: false });
  await loadUpdate();
  if (useUpdate.getState().status?.newVersion == null) await openDownloadPage();
}

/** The block the panel's window was opened with, which is in the window's address. */
let panelAddress: string | undefined;
usePanel.subscribe((now, before) => {
  if (now.poppedOut && !before.poppedOut) panelAddress = now.nodeId ?? undefined;
});

/**
 * Show an already open pop-out window again; the main process focuses the one of that kind. Another
 * address would load the page anew: the panel's window follows the chosen block by itself.
 */
function focusPopout(kind: PopoutKind): void {
  if (kind !== "panel") void popOut(kind);
  else if (panelAddress !== undefined) void popOut(kind, panelAddress);
}

/** Close every pop-out window, so its tab comes back to the main window. */
function bringPopoutsBack(): void {
  for (const kind of poppedOutKinds()) closePopOut(kind);
}

const one = (s: CommandState) => s.selected.length === 1;
const some = (s: CommandState) => s.selected.length > 0;
const someOrNotes = (s: CommandState) => some(s) || s.notesSelected;

interface Definition {
  menu: MenuId;
  labelKey: string;
  /** EN text until the key is in the string files. */
  defaultLabel: string;
  /** As shown to the user, and as Electron writes it. */
  shortcut?: { display: string; accelerator: string };
  /** What it does to the text of the focused field instead. */
  text?: TextEdit;
  /** When it can run; absent: always. `context`: the choice, of a command that has several. */
  when?: (s: CommandState, context?: CommandContext) => boolean;
  checked?: (s: CommandState) => boolean;
  label?: (s: CommandState) => string | null;
  /** Says why it did not run. */
  refuse?: () => void;
  /** Absent: disabled until a component registers a handler (or run by the main process). */
  execute?: Handler;
}

const DEFINITIONS = {
  "file.new_project": {
    menu: "file",
    labelKey: "project.new",
    defaultLabel: "New project",
    shortcut: { display: "Ctrl/⌘+N", accelerator: "CmdOrCtrl+N" },
    execute: () => newProject(i18n.t("project.pick_new")),
  },
  "file.open_project": {
    menu: "file",
    labelKey: "project.open",
    defaultLabel: "Open project",
    shortcut: { display: "Ctrl/⌘+O", accelerator: "CmdOrCtrl+O" },
    execute: () => openProject(i18n.t("project.pick_open")),
  },
  // App registers this one: it opens the named recent project, else the newest one.
  "file.open_recent": {
    menu: "file",
    labelKey: "app_menu.open_recent",
    defaultLabel: "Open recent project",
    when: (s, context) =>
      context?.path === undefined ? s.recentProjects.length > 0 : context.path.length > 0,
  },
  "file.open_archive": {
    menu: "file",
    labelKey: "project.open_archive",
    defaultLabel: "Open project copy (.vcz)…",
    when: (s) => !s.openingCopy,
    execute: () =>
      openProjectArchive({
        file: i18n.t("project.pick_archive"),
        filter: i18n.t("project.pick_archive_filter"),
        folder: i18n.t("project.pick_archive_folder"),
      }),
  },
  "file.import_data": {
    menu: "file",
    labelKey: "import.button",
    defaultLabel: "Import data",
    shortcut: { display: "Ctrl/⌘+I", accelerator: "CmdOrCtrl+I" },
    when: (s) => s.projectId !== null || window.vibechem?.project?.createScratch !== undefined,
    execute: async () => {
      const project = await ensureProject();
      await importFile(
        project.project_id,
        i18n.t("import.pick_title"),
        i18n.t("import.pick_filter"),
        "canvas",
        i18n.t("import.pick_all_files"),
      );
    },
  },
  "file.save": {
    menu: "file",
    labelKey: "app_menu.save",
    defaultLabel: "Save",
    shortcut: { display: "Ctrl/⌘+S", accelerator: "CmdOrCtrl+S" },
    when: (s) => s.hasPipeline,
    execute: () => saveProject(i18n.t("project.pick_new")),
  },
  // The app has no "work on in the new file": this writes a `.vcz` copy, and its label says so.
  "file.save_as": {
    menu: "file",
    labelKey: "app_menu.save_copy",
    defaultLabel: "Save project copy (.vcz)…",
    shortcut: { display: "Ctrl/⌘+Shift+S", accelerator: "CmdOrCtrl+Shift+S" },
    when: (s) => s.projectId !== null,
    execute: () => exportProjectVcz(i18n.t("toolbar.export_project_title")),
  },
  "file.export_pipeline": {
    menu: "file",
    labelKey: "toolbar.export_pipeline",
    defaultLabel: "Export pipeline (.vcp.json)…",
    when: (s) => s.hasPipeline,
    execute: exportPipelineJson,
  },
  "file.export_python": {
    menu: "file",
    labelKey: "toolbar.export_python",
    defaultLabel: "Export Python script (.py)…",
    when: (s) => s.hasPipeline && s.hasBlocks,
    execute: () => exportPython(i18n.t("toolbar.export_python_title")),
  },
  "file.export_report_html": {
    menu: "file",
    labelKey: "toolbar.export_report",
    defaultLabel: "Export report…",
    when: (s) => s.hasPipeline && s.hasBlocks,
  },
  // App registers the export handlers: a saved model needs a selected model block.
  "file.export_model": {
    menu: "file",
    labelKey: "app_menu.export_model",
    defaultLabel: "Export model (.vcm)…",
  },
  // App registers this one: it opens the figure composer with the plot of the selected block.
  "file.export_figure": {
    menu: "file",
    labelKey: "app_menu.export_figure",
    defaultLabel: "Export figures…",
    when: (s) => s.projectId !== null,
  },
  // App registers this one: it opens "All settings" at its Profile section.
  "file.switch_profile": {
    menu: "file",
    labelKey: "app_menu.switch_profile",
    defaultLabel: "Switch profile",
  },
  "file.quit": { menu: "file", labelKey: "app_menu.quit", defaultLabel: "Quit VibeChem" },

  "edit.undo": {
    menu: "edit",
    labelKey: "app_menu.undo",
    defaultLabel: "Undo",
    shortcut: { display: "Ctrl/⌘+Z", accelerator: "CmdOrCtrl+Z" },
    text: "undo",
    when: (s) => s.canUndo,
    label: (s) =>
      s.undo &&
      i18n.t("app_menu.undo_step", { step: stepText(s.undo), defaultValue: "Undo {{step}}" }),
    execute: () => {
      timeTravel("undo");
    },
  },
  "edit.redo": {
    menu: "edit",
    labelKey: "app_menu.redo",
    defaultLabel: "Redo",
    shortcut: { display: "Ctrl/⌘+Shift+Z (Ctrl+Y)", accelerator: "CmdOrCtrl+Shift+Z" },
    text: "redo",
    when: (s) => s.canRedo,
    label: (s) =>
      s.redo &&
      i18n.t("app_menu.redo_step", { step: stepText(s.redo), defaultValue: "Redo {{step}}" }),
    execute: () => {
      timeTravel("redo");
    },
  },
  "edit.cut": {
    menu: "edit",
    labelKey: "app_menu.cut",
    defaultLabel: "Cut",
    shortcut: { display: "Ctrl/⌘+X", accelerator: "CmdOrCtrl+X" },
    text: "cut",
    when: someOrNotes,
    execute: () => {
      copySelection();
      deleteSelection();
    },
  },
  "edit.copy": {
    menu: "edit",
    labelKey: "app_menu.copy",
    defaultLabel: "Copy",
    shortcut: { display: "Ctrl/⌘+C", accelerator: "CmdOrCtrl+C" },
    text: "copy",
    when: someOrNotes,
    execute: copySelection,
  },
  "edit.paste": {
    menu: "edit",
    labelKey: "app_menu.paste",
    defaultLabel: "Paste",
    shortcut: { display: "Ctrl/⌘+V", accelerator: "CmdOrCtrl+V" },
    text: "paste",
    when: (s) => s.clipboard,
    execute: paste,
  },
  "edit.duplicate": {
    menu: "edit",
    labelKey: "menu.duplicate",
    defaultLabel: "Duplicate",
    shortcut: { display: "Ctrl/⌘+D", accelerator: "CmdOrCtrl+D" },
    when: someOrNotes,
    execute: () => {
      const notes = selectedNotes();
      if (notes.length > 0) duplicateNotes(notes);
      else usePipeline.getState().duplicate(selectedNodes().map((n) => n.id));
    },
  },
  // On the canvas React Flow handles the key itself; this is the same deletion for the menu.
  "edit.delete": {
    menu: "edit",
    labelKey: "menu.delete",
    defaultLabel: "Delete",
    shortcut: { display: "Del / Backspace", accelerator: "Delete" },
    text: "delete",
    when: (s) => someOrNotes(s) || s.wireSelected || s.execGroupSelected,
    execute: deleteSelection,
  },
  "edit.select_all": {
    menu: "edit",
    labelKey: "app_menu.select_all",
    defaultLabel: "Select all",
    shortcut: { display: "Ctrl/⌘+A", accelerator: "CmdOrCtrl+A" },
    text: "selectAll",
    when: (s) => s.hasBlocks,
    execute: () => {
      const { nodes, onNodesChange } = usePipeline.getState();
      onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: true })));
    },
  },
  "edit.find_block": {
    menu: "edit",
    labelKey: "library.search",
    defaultLabel: "Search nodes",
    shortcut: { display: "/", accelerator: "/" },
    execute: findBlock,
  },
  "edit.settings": {
    menu: "edit",
    labelKey: "settings.title",
    defaultLabel: "Settings",
    shortcut: { display: "Ctrl/⌘+,", accelerator: "CmdOrCtrl+," },
  },

  "view.toggle_library": {
    menu: "view",
    labelKey: "app_menu.toggle_library",
    defaultLabel: "Show or hide the node library",
  },
  "view.toggle_drawer": {
    menu: "view",
    labelKey: "app_menu.toggle_drawer",
    defaultLabel: "Show or hide data and results",
  },
  "view.toggle_minimap": {
    menu: "view",
    labelKey: "app_menu.toggle_minimap",
    defaultLabel: "Show or hide the minimap",
  },
  // Zoom of the whole window (WCAG 1.4.4), by the main process.
  "view.zoom_reset": {
    menu: "view",
    labelKey: "app_menu.actual_size",
    defaultLabel: "Actual size",
  },
  "view.zoom_in": { menu: "view", labelKey: "app_menu.zoom_in", defaultLabel: "Zoom in" },
  "view.zoom_out": { menu: "view", labelKey: "app_menu.zoom_out", defaultLabel: "Zoom out" },
  // The canvas registers this one: it holds the viewport.
  "view.fit": {
    menu: "view",
    labelKey: "menu.fit",
    defaultLabel: "Fit all nodes in view",
    shortcut: { display: "F", accelerator: "F" },
    when: (s) => s.hasBlocks,
  },
  "view.focus_mode": {
    menu: "view",
    labelKey: "toolbar.focus_mode",
    defaultLabel: "Focus mode",
    shortcut: { display: "Ctrl/⌘+Shift+F", accelerator: "CmdOrCtrl+Shift+F" },
    checked: (s) => s.focusMode,
    execute: () => {
      useCanvasView.getState().toggleFocusMode();
    },
  },
  "view.full_screen": {
    menu: "view",
    labelKey: "app_menu.full_screen",
    defaultLabel: "Full screen",
  },
  "view.toggle_theme": {
    menu: "view",
    labelKey: "app_menu.toggle_theme",
    defaultLabel: "Switch between day and night",
    execute: () => {
      toggleTheme();
    },
  },

  "block.open_settings": {
    menu: "block",
    labelKey: "app_menu.block_settings",
    defaultLabel: "Node settings",
    when: one,
    execute: () => {
      const [node] = selectedNodes();
      if (node === undefined) return;
      useCanvasView.getState().setFocusMode(false);
      openBlockPanel(node.id);
    },
  },
  "block.change_source": {
    menu: "block",
    labelKey: "app_menu.change_source",
    defaultLabel: "Change data source…",
    when: (s) => one(s) && s.selected[0]?.data.blockId === "data.dataset",
  },
  "block.rename": {
    menu: "block",
    labelKey: "app_menu.rename_block",
    defaultLabel: "Rename node",
    when: one,
  },
  "block.align": {
    menu: "block",
    labelKey: "selection.label",
    defaultLabel: "Arrange selected nodes",
    // Distributing two blocks changes nothing: it needs a third between them.
    when: (s, { how } = {}) =>
      s.selected.length >= (how?.startsWith("distribute") === true ? 3 : 2),
    execute: ({ how = "align-left" } = {}) => {
      alignSelection(how);
    },
  },
  "block.wait_for_run": {
    menu: "block",
    labelKey: "menu.auto_run_wait",
    defaultLabel: "Do not run automatically",
    when: some,
    checked: waits,
    execute: toggleWaitForRun,
  },
  "block.docs": {
    menu: "block",
    labelKey: "app_menu.block_docs",
    defaultLabel: "Node documentation",
    when: one,
    execute: () => {
      openDocs(selectedNodes()[0]?.data.blockId ?? null);
    },
  },

  "run.all": {
    menu: "run",
    labelKey: "app_menu.run_all",
    defaultLabel: "Run all",
    shortcut: { display: "Ctrl/⌘+Enter", accelerator: "CmdOrCtrl+Enter" },
    when: (s) => s.projectId !== null && s.hasBlocks && !s.running,
    refuse: () => {
      explainRunRefusal("all");
    },
    execute: () => startRun({ targets: [], lane: "manual" }),
  },
  "run.selected": {
    menu: "run",
    labelKey: "toolbar.run_selected",
    defaultLabel: "Run to selected",
    shortcut: { display: "Ctrl/⌘+Shift+Enter", accelerator: "CmdOrCtrl+Shift+Enter" },
    when: (s) => s.projectId !== null && s.targets.length > 0 && !s.running,
    refuse: () => {
      explainRunRefusal("selected");
    },
    execute: () => startRun({ targets: commandState().targets, lane: "manual" }),
  },
  "run.stop": {
    menu: "run",
    labelKey: "toolbar.stop",
    defaultLabel: "Stop",
    when: (s) => s.stoppable,
    execute: () => cancelActiveRun(),
  },
  "run.auto_run": {
    menu: "run",
    labelKey: "app_menu.auto_run",
    defaultLabel: "Auto-run",
    checked: (s) => s.autoRun,
    execute: () => {
      useExecution.getState().toggleAutoRun();
    },
  },
  // `useMenuCommandBridge` registers this one once the engine has told the core counts.
  "run.cores": { menu: "run", labelKey: "jobs.cores_label", defaultLabel: "CPU cores to use" },

  "window.minimize": { menu: "window", labelKey: "app_menu.minimize", defaultLabel: "Minimize" },
  "window.focus_popout:data": {
    menu: "window",
    labelKey: "right_drawer.tab.data",
    defaultLabel: "Data",
    when: (s) => s.openPopouts.includes("data"),
    execute: () => {
      focusPopout("data");
    },
  },
  "window.focus_popout:results": {
    menu: "window",
    labelKey: "right_drawer.tab.results",
    defaultLabel: "Results",
    when: (s) => s.openPopouts.includes("results"),
    execute: () => {
      focusPopout("results");
    },
  },
  "window.focus_popout:panel": {
    menu: "window",
    labelKey: "app_menu.popout_panel",
    defaultLabel: "Node panel",
    when: (s) => s.openPopouts.includes("panel"),
    execute: () => {
      focusPopout("panel");
    },
  },
  "window.bring_all_back": {
    menu: "window",
    labelKey: "app_menu.bring_all_back",
    defaultLabel: "Bring all windows back",
    when: (s) => s.openPopouts.length > 0,
    execute: bringPopoutsBack,
  },
  "window.close": {
    menu: "window",
    labelKey: "app_menu.close_window",
    defaultLabel: "Close window",
  },

  // The main process runs these three itself, so they work when the page does not.
  "help.copy_diagnostics": {
    menu: "help",
    labelKey: "app_menu.copy_diagnostics",
    defaultLabel: "Copy diagnostics",
  },
  "help.cite": {
    menu: "help",
    labelKey: "app_menu.cite_vibechem",
    defaultLabel: "Cite VibeChem",
  },
  "help.report_problem": {
    menu: "help",
    labelKey: "app_menu.report_problem",
    defaultLabel: "Report a problem…",
  },
  "help.docs": {
    menu: "help",
    labelKey: "app_menu.docs",
    defaultLabel: "Documentation",
    execute: () => {
      openDocs(null);
    },
  },
  // The canvas registers this one: it shows the sheet.
  "help.shortcuts": {
    menu: "help",
    labelKey: "shortcuts.title",
    defaultLabel: "Keyboard shortcuts",
    shortcut: { display: "?", accelerator: "?" },
  },
  "help.example_data": {
    menu: "help",
    labelKey: "app_menu.example_datasets",
    defaultLabel: "Example datasets",
  },
  "help.check_updates": {
    menu: "help",
    labelKey: "app_menu.check_updates",
    defaultLabel: "Check for updates",
    execute: checkForUpdates,
  },
  "help.about": { menu: "help", labelKey: "app_menu.about", defaultLabel: "About VibeChem" },
} satisfies Record<string, Definition>;

export type CommandId = keyof typeof DEFINITIONS;

/** One command as the menus and buttons see it. Run it with `dispatchCommand`. */
export interface Command extends Pick<
  Definition,
  "menu" | "labelKey" | "defaultLabel" | "shortcut" | "text" | "refuse" | "execute"
> {
  id: CommandId;
  /** Whether it can run now, with this choice (`state`: a `commandState()` already at hand). */
  isEnabled: (state?: CommandState, context?: CommandContext) => boolean;
  /** Only for commands that show a check mark. */
  isChecked?: (state?: CommandState) => boolean;
  /** Only for commands whose label changes; `null` when the plain label holds. */
  dynamicLabel?: (state?: CommandState) => string | null;
}

function command(id: CommandId, definition: Definition): Command {
  const { when, checked, label, ...rest } = definition;
  const { text, execute } = rest;
  return {
    ...rest,
    id,
    isEnabled: (s = commandState(), context = undefined) => {
      if (text !== undefined && (s.editing || (text === "copy" && s.textSelected))) return true;
      const wired = execute !== undefined || useCommands.getState().handlers[id] !== undefined;
      return wired && (when?.(s, context) ?? true);
    },
    ...(checked && { isChecked: (s = commandState()) => checked(s) }),
    // While a text field has the focus the step on the canvas is not what Undo undoes.
    ...(label && { dynamicLabel: (s = commandState()) => (s.editing ? null : label(s)) }),
  };
}

const IDS = Object.keys(DEFINITIONS) as CommandId[];
/** Every command, in menu order. */
export const COMMANDS = Object.fromEntries(
  IDS.map((id) => [id, command(id, DEFINITIONS[id])]),
) as Record<CommandId, Command>;

/** The command's label in the app language, e.g. "Undo delete SNV". */
export function commandLabel(id: CommandId, state?: CommandState): string {
  const { labelKey, defaultLabel, dynamicLabel } = COMMANDS[id];
  return dynamicLabel?.(state) ?? i18n.t(labelKey, { defaultValue: defaultLabel });
}

/**
 * Give a command its action, instead of its own if it has one; returns the way to take it back.
 * The last registration wins.
 */
export function registerCommandHandler(id: CommandId, fn: Handler): () => void {
  useCommands.setState((s) => ({ handlers: { ...s.handlers, [id]: fn } }));
  return () => {
    useCommands.setState((s) =>
      s.handlers[id] === fn ? { handlers: { ...s.handlers, [id]: undefined } } : s,
    );
  };
}

/** Whether a component has given this command its action; follows the registrations. */
export const useCommandHandled = (id: CommandId): boolean =>
  useCommands((s) => s.handlers[id] !== undefined);

/** Chromium's own text editing; `execCommand` in a plain browser. */
async function editText(action: TextEdit): Promise<void> {
  if (action !== "delete" && window.vibechem?.nativeEdit !== undefined) {
    await window.vibechem.nativeEdit(action);
  } else document.execCommand(action);
}

/** Run a command; `false` when it cannot run now. A failure shows under the app bar. */
export function dispatchCommand(id: CommandId, context?: CommandContext): boolean {
  const { text, refuse, execute, isEnabled } = COMMANDS[id];
  const state = commandState();
  const failed = (error: unknown): void => {
    console.error(`[command] ${id}`, error);
    useExecution.setState({ error: error instanceof Error ? error : new Error(String(error)) });
  };
  if (text !== undefined && (state.editing || (text === "copy" && state.textSelected))) {
    editText(text).catch(failed);
    return true;
  }
  if (!isEnabled(state, context)) {
    refuse?.();
    return false;
  }
  try {
    const result = (useCommands.getState().handlers[id] ?? execute)?.(context);
    if (result instanceof Promise) result.catch(failed);
  } catch (error) {
    failed(error);
  }
  return true;
}

const ARRANGE: readonly unknown[] = ["align-left", "align-top", "distribute-h", "distribute-v"];

/** Run a `menu:command` message of the native menu (main/menu.ts `MenuCommand`). */
export function runMenuCommand(message: unknown): void {
  if (typeof message !== "object" || message === null) return;
  if (document.querySelector('[aria-modal="true"]') !== null) return;
  const { id, how, cores, example, keys, path } = message as Record<string, unknown>;
  if (typeof id !== "string" || !Object.hasOwn(COMMANDS, id)) return;
  const { menu, text } = COMMANDS[id as CommandId];
  // C12: a key typed in a field runs no canvas command; a pick in the menu does.
  const whileTyping = text !== undefined || menu === "file" || id === "edit.settings";
  if (keys === true && !whileTyping && isEditableElement(document.activeElement)) return;
  dispatchCommand(id as CommandId, {
    ...(ARRANGE.includes(how) ? { how: how as Arrange } : {}),
    ...(typeof cores === "number" ? { cores } : {}),
    ...(typeof example === "string" ? { example: example as ExampleDatasetId } : {}),
    ...(typeof path === "string" ? { path } : {}),
  });
}

/** The menu follows the state at most this often. */
const MENU_SYNC_MS = 100;

/**
 * Connects the native menu (once, in App): runs what is picked in it, and tells it what is enabled
 * and checked after every change it shows.
 */
export function useMenuCommandBridge(): void {
  const { coresToUse, logicalCores, setCores } = useCoresSetting();
  const latest = useRef(setCores);
  /** The state the main process has, as JSON. */
  const sent = useRef("");
  useEffect(() => {
    latest.current = setCores;
  });

  useEffect(() => window.vibechem?.onMenuCommand?.(runMenuCommand), []);

  useEffect(() => {
    const cores =
      coresToUse === undefined || logicalCores === undefined
        ? undefined
        : { current: coresToUse, max: logicalCores };
    const stops: (() => void)[] = [];
    if (cores !== undefined) {
      stops.push(
        registerCommandHandler("run.cores", (context) => {
          if (context?.cores !== undefined) latest.current(context.cores);
        }),
      );
    }

    const push = (): void => {
      const s = commandState();
      const all = Object.values(COMMANDS);
      const state = {
        enabled: Object.fromEntries(all.map((c) => [c.id, c.isEnabled(s)])),
        checked: Object.fromEntries(
          all.flatMap((c) => (c.isChecked === undefined ? [] : [[c.id, c.isChecked(s)]])),
        ),
        undoLabel: commandLabel("edit.undo", s),
        redoLabel: commandLabel("edit.redo", s),
        openPopouts: s.openPopouts,
        selectedCount: s.selected.length,
        ...(cores && { cores }),
      };
      const text = JSON.stringify(state);
      if (text === sent.current) return;
      sent.current = text;
      window.vibechem?.syncMenuState?.(state);
    };
    // A burst of changes (a drag, focus moving from field to field) is one look at the state.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
      timer ??= setTimeout(() => {
        timer = undefined;
        push();
      }, MENU_SYNC_MS);
    };
    push();

    const stores: { subscribe: (listener: () => void) => () => void }[] = [
      usePipeline,
      usePipeline.temporal,
      useProject,
      useArchive,
      useCanvasView,
      useExecution,
      useCommands,
      useDrawer,
      usePanel,
      useRecents,
    ];
    stops.push(...stores.map((store) => store.subscribe(schedule)));
    const events = ["focusin", "focusout", "selectionchange"];
    for (const event of events) document.addEventListener(event, schedule);
    i18n.on("languageChanged", schedule);
    return () => {
      clearTimeout(timer);
      for (const stop of stops) stop();
      for (const event of events) document.removeEventListener(event, schedule);
      i18n.off("languageChanged", schedule);
    };
  }, [coresToUse, logicalCores]);
}
