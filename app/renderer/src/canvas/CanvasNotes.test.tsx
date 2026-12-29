// SPDX-License-Identifier: GPL-3.0-or-later
// Free canvas notes: the Text box and Arrow tools, editing, moving, keys and undo, in a real React
// Flow (canvas px = screen px here: jsdom has no layout and the view stays at zoom 1).
import "@/i18n";

import { ReactFlow } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { useCanvasView } from "@/state/canvasView";
import { usePipeline } from "@/state/pipeline";

import { CanvasNotes } from "./CanvasNotes";

const state = () => usePipeline.getState();
const view = () => useCanvasView.getState();
const past = () => usePipeline.temporal.getState().pastStates.length;
const undo = () => {
  act(() => {
    usePipeline.temporal.getState().undo();
  });
};
const note = (id: string) => {
  const found = document.querySelector(`[data-note="${id}"]`);
  if (found === null) throw new Error(`no note ${id}`);
  return found;
};
const drag = (target: Element, from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(target, { button: 0, clientX: from[0], clientY: from[1] });
  const [mx, my] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  fireEvent.pointerMove(window, { clientX: mx, clientY: my });
  fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(window, { clientX: to[0], clientY: to[1] });
};
const key = (init: KeyboardEventInit) => fireEvent.keyDown(document.body, init);
/** Add notes to the store, then draw the canvas. */
const show = (add: () => void = () => {}) => {
  act(add);
  render(
    <ReactFlow>
      <CanvasNotes />
    </ReactFlow>,
  );
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  usePipeline.setState({ meta: null, nodes: [], edges: [], annotations: [], next: 1 });
  usePipeline.temporal.getState().clear();
  useCanvasView.setState({ tool: "select", notes: [], noteClipboard: [] });
});
afterEach(cleanup);

describe("text boxes", () => {
  const type = (text: string) => {
    const field = screen.getByRole("textbox", { name: "Note text" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: text } });
    return field;
  };
  const place = () => {
    act(() => {
      view().setTool("text");
    });
    fireEvent.click(screen.getByTestId("note-layer"), { clientX: 40, clientY: 60 });
  };

  it("opens a focused field where the canvas is clicked and keeps the text on blur, in one entry", () => {
    show();
    expect(screen.queryByTestId("note-layer")).toBeNull(); // the select tool leaves the canvas free
    place();
    expect(view().tool).toBe("select");
    expect(past()).toBe(0);
    fireEvent.blur(type("check the baseline"));
    expect(state().annotations).toEqual([
      { id: "nt_1", kind: "text", x: 40, y: 60, text: "check the baseline" },
    ]);
    expect(past()).toBe(1);
    undo();
    expect(state().annotations).toEqual([]);
  });

  it("leaves nothing behind when the new text is blank", () => {
    show();
    place();
    fireEvent.keyDown(type("   "), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(state().annotations).toEqual([]);
    expect(past()).toBe(0);
  });

  it("edits on double-click, commits on Esc and deletes when emptied", () => {
    show(() => void state().addTextNote({ x: 0, y: 0 }, "old"));
    fireEvent.doubleClick(note("nt_1"));
    fireEvent.keyDown(type("new"), { key: "Escape", isComposing: true }); // closes the IME only
    fireEvent.keyDown(type("new"), { key: "Escape" });
    expect(state().annotations).toMatchObject([{ text: "new" }]);
    expect(view().notes).toEqual(["nt_1"]);
    fireEvent.keyDown(note("nt_1"), { key: "Enter" }); // the keyboard way in
    fireEvent.blur(type(""));
    expect(state().annotations).toEqual([]);
    undo();
    expect(state().annotations).toMatchObject([{ text: "new" }]);
  });

  it("moves with a drag as one entry; a press alone only selects", () => {
    show(() => void state().addTextNote({ x: 10, y: 20 }, "a"));
    drag(note("nt_1"), [15, 25], [17, 25]); // a shaky click
    expect(view().notes).toEqual(["nt_1"]);
    expect(past()).toBe(1);
    drag(note("nt_1"), [15, 25], [65, 105]);
    expect(state().annotations).toMatchObject([{ x: 60, y: 100 }]);
    expect(past()).toBe(2);
    undo();
    expect(state().annotations).toMatchObject([{ x: 10, y: 20 }]);
  });

  it("moves with the arrow keys", () => {
    show(() => void state().addTextNote({ x: 10, y: 20 }, "a"));
    fireEvent.keyDown(note("nt_1"), { key: "ArrowRight" });
    fireEvent.keyDown(note("nt_1"), { key: "ArrowUp", shiftKey: true });
    expect(state().annotations).toMatchObject([{ x: 15, y: 0 }]);
  });
});

describe("arrows", () => {
  it("draws from the press to the release, selected, in one entry", () => {
    show();
    act(() => {
      view().setTool("arrow");
    });
    const layer = screen.getByTestId("note-layer");
    drag(layer, [10, 10], [11, 10]); // no drag: nothing drawn, the tool stays
    expect(state().annotations).toEqual([]);
    expect(view().tool).toBe("arrow");
    drag(layer, [10, 10], [110, 60]);
    expect(state().annotations).toEqual([
      { id: "nt_1", kind: "arrow", x1: 10, y1: 10, x2: 110, y2: 60 },
    ]);
    expect(view()).toMatchObject({ tool: "select", notes: ["nt_1"] });
    expect(past()).toBe(1);
  });

  it("moves one end by its handle, or the whole arrow by its shaft, one entry each", () => {
    show(() => void state().addArrowNote({ x: 0, y: 0 }, { x: 100, y: 0 }));
    expect(note("nt_1").querySelector("[data-handle]")).toBeNull();
    drag(note("nt_1"), [50, 0], [60, 30]);
    expect(state().annotations).toMatchObject([{ x1: 10, y1: 30, x2: 110, y2: 30 }]);
    const handle = (end: string) => {
      const found = note("nt_1").querySelector(`[data-handle="${end}"]`);
      if (found === null) throw new Error(`no ${end} handle`);
      return found;
    };
    drag(handle("end"), [110, 30], [210, 80]);
    expect(state().annotations).toMatchObject([{ x1: 10, y1: 30, x2: 210, y2: 80 }]);
    drag(handle("start"), [10, 30], [0, 0]);
    expect(state().annotations).toMatchObject([{ x1: 0, y1: 0, x2: 210, y2: 80 }]);
    expect(past()).toBe(4);
    undo();
    undo();
    expect(state().annotations).toMatchObject([{ x1: 10, y1: 30, x2: 110, y2: 30 }]);
  });

  it("Esc drops the arrow being drawn and the tool", () => {
    show();
    act(() => {
      view().setTool("arrow");
    });
    const layer = screen.getByTestId("note-layer");
    fireEvent.pointerDown(layer, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 50 });
    key({ key: "Escape" });
    fireEvent.pointerUp(window, { clientX: 50, clientY: 50 });
    expect(view().tool).toBe("select");
    expect(state().annotations).toEqual([]);
  });
});

describe("keys and selection", () => {
  const two = () => {
    state().addTextNote({ x: 0, y: 0 }, "a");
    state().addArrowNote({ x: 0, y: 0 }, { x: 100, y: 0 });
  };
  const click = (id: string, init = {}) => {
    fireEvent.pointerDown(note(id), { button: 0, ...init });
    fireEvent.pointerUp(window);
  };

  it.each(["Delete", "Backspace"])("%s deletes every selected note in one entry", (name) => {
    show(two);
    key({ key: name }); // nothing selected: nothing happens
    expect(state().annotations).toHaveLength(2);
    click("nt_1");
    click("nt_2", { ctrlKey: true });
    expect(view().notes).toEqual(["nt_1", "nt_2"]);
    key({ key: name });
    expect(state().annotations).toEqual([]);
    undo();
    expect(state().annotations).toHaveLength(2);
  });

  it("copies, pastes and duplicates the selected notes", () => {
    show(two);
    click("nt_1");
    key({ key: "c", ctrlKey: true });
    key({ key: "v", ctrlKey: true });
    key({ key: "v", metaKey: true });
    expect(state().annotations.slice(2)).toMatchObject([
      { id: "nt_3", text: "a", x: 24, y: 24 },
      { id: "nt_4", text: "a", x: 48, y: 48 },
    ]);
    expect(view().notes).toEqual(["nt_4"]);
    key({ key: "d", ctrlKey: true });
    expect(state().annotations.at(-1)).toMatchObject({ id: "nt_5", x: 72, y: 72 });
    // Copying with no note selected (blocks are copied) hands Ctrl+V back to the blocks.
    act(() => {
      view().selectNotes([]);
    });
    key({ key: "c", ctrlKey: true });
    expect(key({ key: "v", ctrlKey: true })).toBe(true); // not prevented
    expect(state().annotations).toHaveLength(5);
  });

  it("cuts the selected note, in one entry, and pastes it again", () => {
    show(two);
    const before = past();
    click("nt_1");
    key({ key: "x", ctrlKey: true });
    expect(state().annotations.map((a) => a.id)).toEqual(["nt_2"]);
    expect(past()).toBe(before + 1);
    key({ key: "v", ctrlKey: true });
    expect(state().annotations.at(-1)).toMatchObject({ kind: "text", text: "a" });
    act(() => {
      view().selectNotes([]);
    });
    expect(key({ key: "x", ctrlKey: true })).toBe(true); // not prevented: the blocks are cut
  });

  it("hides what lies under a text box", () => {
    show(two);
    expect(note("nt_1").classList).toContain("bg-surface");
  });

  it("leaves the keys alone inside text fields", () => {
    show(two);
    click("nt_1");
    const input = document.body.appendChild(document.createElement("input"));
    fireEvent.keyDown(input, { key: "Backspace" });
    input.remove();
    expect(state().annotations).toHaveLength(2);
  });

  it("selects notes or blocks, never both", () => {
    show(() => {
      two();
      state().add("preprocess.snv", { x: 0, y: 0 });
      state().onNodesChange([{ type: "select", id: "nd_3", selected: true }]);
    });
    click("nt_1");
    expect(state().nodes[0]?.selected).toBe(false);
    act(() => {
      state().onNodesChange([{ type: "select", id: "nd_3", selected: true }]);
    });
    expect(view().notes).toEqual([]);
    expect(state().nodes[0]?.selected).toBe(true);
  });
});
