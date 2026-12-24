// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/hintsState.ts — which first-use hint is up and which are finished
// (plan_phase7.md §3.4). One at a time, never while dragging or typing; doing the action or ignoring
// a hint twice ends it. The record lives in the active profile (`bindHints`), else on this machine.
//
// A feature calls `showHint(id, element)` when it is first met and `markUsed(id)` when it is used.
import { create } from "zustand";

export const HINT_IDS = [
  "double_click_block",
  "drag_from_port",
  "middle_button_pan",
  "stop_autorun_off",
  "block_waiting",
  "drag_plot_out",
] as const;
export type HintId = (typeof HINT_IDS)[number];

const IGNORE_LIMIT = 2;
const KEY = "vibechem.hints";
/** A pointer that moves less than this with a button held is a click. */
const DRAG_PX = 4;
/** `<input>` types that nobody types into. */
const NOT_TEXT = new Set(["button", "checkbox", "color", "file", "radio", "range", "submit"]);

/** The part of a profile's settings that the hints keep (main/profiles.ts). */
export interface HintRecord {
  seenHints: string[];
  dismissedHints: Record<string, number>;
}

interface HintsState {
  seenHints: string[];
  ignoredCount: Record<string, number>;
  activeHint: HintId | null;
  /** What the popup stands beside. */
  anchor: Element | null;
  dragging: boolean;
  typing: boolean;
}

export const useHints = create<HintsState>(() => ({
  seenHints: [],
  ignoredCount: {},
  activeHint: null,
  anchor: null,
  dragging: false,
  typing: false,
}));

/** A hint that was up does not come back before the next start, so two ignores are two sittings. */
const shown = new Set<HintId>();

function localRecord(): HintRecord {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<HintRecord> | null;
    const { seenHints, dismissedHints } = stored ?? {};
    return {
      seenHints: Array.isArray(seenHints) ? seenHints : [],
      dismissedHints:
        typeof dismissedHints === "object" && !Array.isArray(dismissedHints) ? dismissedHints : {},
    };
  } catch (error) {
    console.warn("[hints] saved record not read", error);
    return { seenHints: [], dismissedHints: {} };
  }
}

function saveLocal(record: HintRecord): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(record));
  } catch (error) {
    console.warn("[hints] record not saved", error); // the hints are right until the app closes
  }
}

let save: (record: HintRecord) => void = saveLocal;

/** Takes the record of a profile and how to keep it; `null` is "no profile": this machine's. */
export function bindHints(record: HintRecord | null, keep?: (record: HintRecord) => void): void {
  save = record === null || keep === undefined ? saveLocal : keep;
  const { seenHints, dismissedHints } = record ?? localRecord();
  shown.clear();
  useHints.setState({ seenHints, ignoredCount: dismissedHints, activeHint: null, anchor: null });
}
bindHints(null);

function record(change: Partial<Pick<HintsState, "seenHints" | "ignoredCount">>): void {
  useHints.setState(change);
  const { seenHints, ignoredCount } = useHints.getState();
  save({ seenHints, dismissedHints: ignoredCount });
}

const gone = { activeHint: null, anchor: null };

function isTextEntry(element: unknown): boolean {
  if (element instanceof HTMLInputElement) return !NOT_TEXT.has(element.type);
  if (element instanceof HTMLTextAreaElement) return true;
  return (
    element instanceof Element &&
    element.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

/** Puts the hint up beside `anchor`; false when this is not the moment or the hint is finished. */
export function showHint(id: HintId, anchor: Element): boolean {
  const { seenHints, ignoredCount, activeHint, dragging, typing } = useHints.getState();
  if (activeHint !== null || dragging || typing || isTextEntry(document.activeElement))
    return false;
  if (shown.has(id) || seenHints.includes(id) || (ignoredCount[id] ?? 0) >= IGNORE_LIMIT) {
    return false;
  }
  shown.add(id);
  useHints.setState({ activeHint: id, anchor });
  return true;
}

/** The blocks drawn now that wait because they are over the auto-run limit. */
const waiting = new Set<string>();

/** Returns the way to stop, for when the block no longer waits. */
export function watchWaitingBlock(nodeId: string): () => void {
  waiting.add(nodeId);
  return () => void waiting.delete(nodeId);
}

/** A run the user started (no targets: all blocks): running a waiting block ends its hint. */
export function ranManually(targets: readonly string[]): void {
  if (targets.length === 0 ? waiting.size > 0 : targets.some((id) => waiting.has(id))) {
    markUsed("block_waiting");
  }
}

/** Takes the hint away without counting it: it could not be read (its anchor left the page). */
export function closeHint(): void {
  const { activeHint } = useHints.getState();
  if (activeHint !== null) shown.delete(activeHint);
  useHints.setState(gone);
}

/** The time ran out or the user dismissed it. */
export function ignoreHint(id: HintId): void {
  const { activeHint, ignoredCount } = useHints.getState();
  if (activeHint !== id) return;
  useHints.setState(gone);
  record({ ignoredCount: { ...ignoredCount, [id]: (ignoredCount[id] ?? 0) + 1 } });
}

/** The user did what the hint is about: it never returns for this profile. */
export function markUsed(id: HintId): void {
  const { seenHints, activeHint } = useHints.getState();
  if (activeHint === id) useHints.setState(gone);
  if (!seenHints.includes(id)) record({ seenHints: [...seenHints, id] });
}

/** Settings → General → "Show hints again". */
export function resetHints(): void {
  shown.clear();
  useHints.setState(gone);
  record({ seenHints: [], ignoredCount: {} });
}

/** Keeps `dragging` and `typing` up to date; returns the way to stop. The popup host runs it. */
export function watchHintSuppression(): () => void {
  let from: { x: number; y: number } | null = null;
  /** The browser cancels the pointer of a native drag, which goes on until `dragend` or `drop`. */
  let native = false;
  const set = (change: Partial<Pick<HintsState, "dragging" | "typing">>) => {
    useHints.setState(change);
  };
  const end = () => {
    from = null;
    native = false;
    set({ dragging: false });
  };
  const listeners: [string, (event: Event) => void][] = [
    ["pointerdown", (e) => (from = { x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY })],
    [
      "pointermove",
      (e) => {
        const { buttons, clientX, clientY } = e as MouseEvent;
        if (from === null) return;
        if (buttons === 0) end();
        else if (Math.hypot(clientX - from.x, clientY - from.y) > DRAG_PX) set({ dragging: true });
      },
    ],
    ["pointerup", end],
    ["pointercancel", () => void (native || end())],
    [
      "dragstart",
      () => {
        native = true;
        set({ dragging: true });
      },
    ],
    ["dragend", end],
    ["drop", end],
    ["focusin", (e) => set({ typing: isTextEntry(e.target) })],
    ["focusout", () => set({ typing: false })],
  ];
  // Capture: the canvas stops some of these before they would bubble up to the window.
  for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
  set({ dragging: false, typing: isTextEntry(document.activeElement) });
  return () => {
    for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
  };
}
