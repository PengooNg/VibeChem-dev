// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/shortcuts.ts — canvas keyboard shortcuts (UI_GUIDE.md §8, §0 C12).
//
// React Flow handles Delete/Backspace, arrows, Space+drag and Esc itself; this file adds the rest
// of the §8 keys that exist so far. Every shortcut is ignored in editable fields and while an IME
// composition (JA input) is open. `Ctrl/⌘+(Shift+)Enter` is taken before React Flow sees it: on a
// focused block it would add the block to, or take it from, the selection. Keys of an app command run it through the command registry, like
// the menu does (state/commands.ts). None fires behind an open modal window.
//
// Also here: giving the focus back when something over the canvas closes, and what is being dragged
// over the window, which the canvas and the start screen on top of it both need to know.
import { useEffect, useRef, useState } from "react";

import { BLOCK_DRAG_TYPE } from "@/library/dragType";
import { type CommandId, dispatchCommand, registerCommandHandler } from "@/state/commands";

export type Action =
  | "undo"
  | "redo"
  | "fit"
  | "fit-selection"
  | "search"
  | "sheet"
  | "palette"
  | "select-all"
  | "duplicate"
  | "group"
  | "ungroup"
  | "focus-mode"
  | "auto-layout"
  | "new-tab"
  | "next-tab"
  | "prev-tab"
  | "run-all"
  | "run-selected";

/** The app command of an action; the other actions are the canvas's own. */
const COMMAND_OF: Partial<Record<Action, CommandId>> = {
  undo: "edit.undo",
  redo: "edit.redo",
  search: "edit.find_block",
  "select-all": "edit.select_all",
  duplicate: "edit.duplicate",
  fit: "view.fit",
  "focus-mode": "view.focus_mode",
  "run-all": "run.all",
  "run-selected": "run.selected",
  sheet: "help.shortcuts",
};

/** C12: typing in a field or composing with an IME never fires a shortcut. */
export function ignoredKey(event: KeyboardEvent): boolean {
  // keyCode 229: the keydown that starts a composition, before `isComposing` is set.
  if (event.isComposing || event.keyCode === 229) return true;
  const target = event.target;
  const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  return target instanceof Element && target.closest(editable) !== null;
}

/** The §8 action of a key press, or `null`. */
export function shortcutFor(event: KeyboardEvent): Action | null {
  if (event.altKey) return null;
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === "enter") return event.shiftKey ? "run-selected" : "run-all";
    if (key === "z") return event.shiftKey ? "redo" : "undo";
    if (key === "y" && event.ctrlKey) return "redo";
    if (key === "tab") return event.shiftKey ? "prev-tab" : "next-tab";
    // The group menu makes executable groups; `Ctrl+G` no longer makes legacy visual groups.
    if (key === "g" && event.shiftKey) return "ungroup";
    if (key === "f" && event.shiftKey) return "focus-mode";
    if (key === "l" && event.shiftKey) return "auto-layout";
    if (event.shiftKey) return null;
    if (key === "t") return "new-tab";
    if (key === "k") return "palette";
    if (key === "a") return "select-all";
    if (key === "d") return "duplicate";
    return null;
  }
  if (key === "f") return event.shiftKey ? "fit-selection" : "fit";
  if (event.key === "/") return "search";
  if (event.key === "?") return "sheet";
  return null;
}

/** A modal window has the keys: nothing behind it may run, move or open. */
const behindModal = () => document.querySelector('[aria-modal="true"]') !== null;

/** Focus `opener` again; the canvas when it is gone, so that the keys still work. */
export function returnFocus(opener: Element | null): void {
  if (opener === document.body) return; // nothing had the focus
  const canvas = document.querySelector(".react-flow")?.closest('[tabindex="-1"]') ?? null;
  const target = opener?.isConnected === true ? opener : canvas;
  if (target instanceof HTMLElement || target instanceof SVGElement) target.focus();
}

/** Give the focus back when this component goes, unless something else has taken it by then. */
export function useReturnFocus(): void {
  const [opener] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      const active = document.activeElement;
      if (active === null || active === document.body) returnFocus(opener);
    },
    [opener],
  );
}

/** A library entry (its id), or files from outside. */
export type WindowDrag = { kind: "block"; id: string } | { kind: "files" };

/** What is being dragged over the window now. */
export function useWindowDrag(): WindowDrag | null {
  const [drag, setDrag] = useState<WindowDrag | null>(null);
  useEffect(() => {
    const has = (event: DragEvent, type: string) =>
      event.dataTransfer?.types.includes(type) === true;
    // A picture dragged out of a plot says "Files" too: only what comes from outside is a file.
    let isOurs = false;
    // Only this event may read the data; a later one just sees its type.
    const onStart = (event: DragEvent) => {
      isOurs = true;
      if (!has(event, BLOCK_DRAG_TYPE)) return;
      setDrag({ kind: "block", id: event.dataTransfer?.getData(BLOCK_DRAG_TYPE) ?? "" });
    };
    const onEnter = (event: DragEvent) => {
      if (isOurs || !has(event, "Files")) return;
      setDrag((now) => (now?.kind === "files" ? now : { kind: "files" }));
    };
    const onLeave = (event: DragEvent) => {
      // Files that leave the window send no `dragend`.
      if (event.relatedTarget === null) setDrag((now) => (now?.kind === "files" ? null : now));
    };
    const onEnd = () => {
      isOurs = false;
      setDrag(null);
    };
    window.addEventListener("dragstart", onStart);
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragend", onEnd);
    window.addEventListener("drop", onEnd, { capture: true });
    return () => {
      window.removeEventListener("dragstart", onStart);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragend", onEnd);
      window.removeEventListener("drop", onEnd, { capture: true });
    };
  }, []);
  return drag;
}

/**
 * Run the command of each shortcut pressed anywhere in the window, or `handlers[action]` when it is
 * the canvas's own. Fit and the shortcut sheet need the canvas, so it is their command handler.
 */
export function useShortcuts(handlers: Record<Action, () => void>): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const stops = (["fit", "sheet"] as const).map((action) =>
      registerCommandHandler(action === "fit" ? "view.fit" : "help.shortcuts", () => {
        latest.current[action]();
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ignoredKey(event) || behindModal()) return;
      const action = shortcutFor(event);
      if (action === null) return;
      // A held key repeats undo/redo (as in editors), never a toggle or a jump.
      if (event.repeat && action !== "undo" && action !== "redo") return;
      event.preventDefault(); // e.g. `/` must not type into the search field it focuses
      const command = COMMAND_OF[action];
      if (command === undefined) latest.current[action]();
      else dispatchCommand(command);
    };
    const onRunKey = (event: KeyboardEvent) => {
      const action = shortcutFor(event);
      if ((action !== "run-selected" && action !== "run-all") || ignoredKey(event)) return;
      if (behindModal()) return;
      onKey(event);
      event.preventDefault(); // also for a held key, which runs nothing
      event.stopPropagation();
    };
    window.addEventListener("keydown", onRunKey, { capture: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onRunKey, { capture: true });
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}
