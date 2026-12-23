// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/hintsState.test.ts — one hint at a time, never while dragging or typing,
// and gone for good after use or two ignores (plan_phase7.md §3.4).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bindHints,
  closeHint,
  HINT_IDS,
  ignoreHint,
  markUsed,
  resetHints,
  showHint,
  useHints,
  watchHintSuppression,
} from "./hintsState";

let anchor: HTMLElement;
let stopWatching: () => void;
beforeEach(() => {
  localStorage.clear();
  bindHints(null);
  anchor = document.body.appendChild(document.createElement("button"));
  stopWatching = watchHintSuppression();
});
afterEach(() => {
  stopWatching();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const active = () => useHints.getState().activeHint;
/** The next start of the app: the saved record is read again. */
const restart = () => bindHints(null);
const pointer = (type: string, x: number, buttons = 1) =>
  anchor.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0, buttons }));

describe("first-use hints", () => {
  it("are the six of the plan", () => {
    expect(HINT_IDS).toEqual([
      "double_click_block",
      "drag_from_port",
      "middle_button_pan",
      "stop_autorun_off",
      "block_waiting",
      "drag_plot_out",
    ]);
  });

  it("show one at a time", () => {
    expect(showHint("double_click_block", anchor)).toBe(true);
    expect(showHint("drag_from_port", anchor)).toBe(false);
    expect(active()).toBe("double_click_block");
  });

  it("never return after the action was done, shown or not", () => {
    showHint("double_click_block", anchor);
    markUsed("double_click_block");
    markUsed("drag_from_port");
    expect(active()).toBeNull();
    restart();
    expect(showHint("double_click_block", anchor)).toBe(false);
    expect(showHint("drag_from_port", anchor)).toBe(false);
  });

  it("come back once after one ignore, and not after two", () => {
    showHint("block_waiting", anchor);
    ignoreHint("block_waiting");
    expect(active()).toBeNull();
    expect(showHint("block_waiting", anchor)).toBe(false); // not again in the same session
    restart();
    expect(showHint("block_waiting", anchor)).toBe(true);
    ignoreHint("block_waiting");
    restart();
    expect(showHint("block_waiting", anchor)).toBe(false);
    expect(useHints.getState().ignoredCount).toEqual({ block_waiting: 2 });
  });

  it("do not count an ignore for a hint that is not up", () => {
    ignoreHint("drag_plot_out");
    expect(useHints.getState().ignoredCount).toEqual({});
  });

  it("can close without counting, and show again", () => {
    showHint("drag_plot_out", anchor);
    closeHint();
    expect(useHints.getState().ignoredCount).toEqual({});
    expect(showHint("drag_plot_out", anchor)).toBe(true);
  });

  it("all come back after a reset", () => {
    markUsed("drag_from_port");
    showHint("block_waiting", anchor);
    ignoreHint("block_waiting");
    resetHints();
    expect(useHints.getState()).toMatchObject({ seenHints: [], ignoredCount: {} });
    expect(showHint("block_waiting", anchor)).toBe(true);
    closeHint();
    restart();
    expect(showHint("drag_from_port", anchor)).toBe(true);
  });

  it("are remembered in the profile when one is bound", () => {
    markUsed("drag_from_port"); // without a profile: kept on this machine
    const save = vi.fn();
    bindHints({ seenHints: ["drag_plot_out"], dismissedHints: {} }, save);
    expect(showHint("drag_plot_out", anchor)).toBe(false);
    expect(showHint("drag_from_port", anchor)).toBe(true); // this profile has not used it
    markUsed("drag_from_port");
    expect(save).toHaveBeenLastCalledWith({
      seenHints: ["drag_plot_out", "drag_from_port"],
      dismissedHints: {},
    });
    markUsed("drag_from_port");
    expect(save).toHaveBeenCalledTimes(1);
    restart();
    expect(useHints.getState().seenHints).toEqual(["drag_from_port"]);
  });

  it("start afresh from a broken saved record", () => {
    for (const text of ["{", "null", '{"seenHints":1,"dismissedHints":[]}']) {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      localStorage.setItem("vibechem.hints", text);
      restart();
      expect(useHints.getState()).toMatchObject({ seenHints: [], ignoredCount: {} });
    }
  });
});

describe("suppression", () => {
  it("holds hints back while dragging, not on a click", () => {
    pointer("pointerdown", 0);
    pointer("pointermove", 2);
    expect(useHints.getState().dragging).toBe(false);
    pointer("pointermove", 20);
    expect(showHint("drag_from_port", anchor)).toBe(false);
    pointer("pointerup", 20, 0);
    expect(showHint("drag_from_port", anchor)).toBe(true);
  });

  it("holds hints back during a native drag, although its pointer is cancelled", () => {
    anchor.dispatchEvent(new Event("dragstart", { bubbles: true }));
    pointer("pointercancel", 0, 0);
    expect(useHints.getState().dragging).toBe(true);
    anchor.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(useHints.getState().dragging).toBe(false);
  });

  it.each([
    ["a text field", "<input />"],
    ["a number field", '<input type="number" />'],
    ["a text area", "<textarea></textarea>"],
    ["editable text", '<div contenteditable="true" tabindex="0"></div>'],
  ])("holds hints back while typing in %s", (_name, html) => {
    const box = document.body.appendChild(document.createElement("div"));
    box.innerHTML = html;
    const field = box.firstElementChild as HTMLElement;
    field.focus();
    expect(useHints.getState().typing).toBe(true);
    expect(showHint("drag_from_port", anchor)).toBe(false);
    field.blur();
    expect(showHint("drag_from_port", anchor)).toBe(true);
  });

  it("does not take a focused checkbox for typing", () => {
    const box = document.body.appendChild(document.createElement("input"));
    box.type = "checkbox";
    box.focus();
    expect(showHint("drag_from_port", anchor)).toBe(true);
  });
});
