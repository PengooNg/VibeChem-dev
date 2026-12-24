// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/useHintTriggers.ts — the moment each first-use hint is first met
// (plan_phase7.md §3.4), and the element it stands beside. `markUsed` is called where the action is.
import { type RefObject, useEffect, useRef } from "react";

import { useExecution } from "@/state/execution";

import { type HintId, markUsed, showHint } from "./hintsState";

/** Lets the canvas lay out, and a gesture end, before a hint looks for its place, ms. */
export const SETTLE_MS = 400;
/** A pointer that moved further than this has panned, px. */
const PAN_PX = 4;

export function showSoon(id: HintId, find: () => Element | null | undefined): () => void {
  const timer = setTimeout(() => {
    const anchor = find();
    if (anchor) showHint(id, anchor);
  }, SETTLE_MS);
  return () => {
    clearTimeout(timer);
  };
}

interface HintNode {
  id: string;
  selected?: boolean;
  data: { blockId: string };
}

const isBlock = (node: HintNode) => node.data.blockId !== "data.dataset";

function showOnZoom(canvas: Element | null): void {
  if (canvas !== null) showHint("middle_button_pan", canvas);
}

/** Double-click, drag from a port and middle-button pan. Returns what to call on a zoom. */
export function useCanvasHints(
  pane: RefObject<HTMLElement | null>,
  nodes: readonly HintNode[],
  wires: number,
): () => void {
  const count = nodes.length;
  const block = (nodes.find((n) => n.selected === true && isBlock(n)) ?? nodes.findLast(isBlock))
    ?.id;
  useEffect(() => {
    if (block === undefined) return;
    return showSoon("double_click_block", () =>
      [...(pane.current?.querySelectorAll(".react-flow__node") ?? [])].find(
        (el) => el.getAttribute("data-id") === block,
      ),
    );
  }, [pane, block]);
  useEffect(() => {
    if (count < 2 || wires > 0) return;
    return showSoon("drag_from_port", () =>
      pane.current?.querySelector(".react-flow__node .react-flow__handle.source"),
    );
  }, [pane, count, wires]);
  useEffect(() => {
    if (count < 3) return;
    return showSoon("middle_button_pan", () => pane.current);
  }, [pane, count]);

  // Zoom with Ctrl/⌘ + wheel or a pinch; pan with the middle button or Space + drag.
  useEffect(() => {
    let space = false;
    let from: { x: number; y: number } | null = null;
    const inside = (e: Event) => e.target instanceof Node && pane.current?.contains(e.target);
    const listeners: [string, (event: Event) => void][] = [
      ["keydown", (e) => (space ||= (e as KeyboardEvent).code === "Space")],
      ["keyup", (e) => (space &&= (e as KeyboardEvent).code !== "Space")],
      ["blur", (e) => (space &&= e.target !== window)],
      [
        "wheel",
        (e) => {
          const { ctrlKey, metaKey } = e as WheelEvent;
          if ((ctrlKey || metaKey) && inside(e)) showOnZoom(pane.current);
        },
      ],
      [
        "pointerdown",
        (e) => {
          const { button, clientX, clientY } = e as MouseEvent;
          const pans = button === 1 || (button === 0 && space);
          from = pans && inside(e) ? { x: clientX, y: clientY } : null;
        },
      ],
      [
        "pointermove",
        (e) => {
          const { buttons, clientX, clientY } = e as MouseEvent;
          if (from === null || buttons === 0) return;
          if (Math.hypot(clientX - from.x, clientY - from.y) <= PAN_PX) return;
          from = null;
          markUsed("middle_button_pan");
        },
      ],
      ["pointerup", () => (from = null)],
    ];
    // Capture: the canvas stops some of these before they would reach the window.
    for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
    return () => {
      for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
    };
  }, [pane]);

  return () => {
    showOnZoom(pane.current);
  };
}

/** Stop switched Auto-run off: says so beside the switch in `box`; switching it on again ends it. */
export function useStopAutoRunHint(box: RefObject<HTMLElement | null>): void {
  const stopped = useRef(false);
  useEffect(
    () =>
      useExecution.subscribe((now, before) => {
        if (now.stoppedAutoRunNotice && !before.stoppedAutoRunNotice) {
          stopped.current = true;
          const anchor = box.current?.querySelector('[role="switch"]');
          if (anchor) showHint("stop_autorun_off", anchor);
        }
        if (now.autoRun && !before.autoRun && stopped.current) {
          stopped.current = false;
          markUsed("stop_autorun_off");
        }
      }),
    [box],
  );
}

/** Data or Results shows something that could stand in its own window: says so beside `button`. */
export function usePopOutHint(button: RefObject<HTMLElement | null>, shown: boolean): void {
  useEffect(() => {
    if (!shown) return;
    return showSoon("drag_plot_out", () => button.current);
  }, [button, shown]);
}
