// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas view state: entered group, selected region, focus mode (TASKS.md T6.17a) and view mode
// (T6.16).
import { beforeEach, describe, expect, it } from "vitest";

import { useCanvasView } from "./canvasView";

describe("useCanvasView focus mode", () => {
  beforeEach(() => {
    useCanvasView.setState({ entered: null, region: null, focusMode: false, mode: "canvas" });
  });

  it("is off by default and toggles", () => {
    expect(useCanvasView.getState().focusMode).toBe(false);
    useCanvasView.getState().toggleFocusMode();
    expect(useCanvasView.getState().focusMode).toBe(true);
    useCanvasView.getState().toggleFocusMode();
    expect(useCanvasView.getState().focusMode).toBe(false);
  });

  it("sets focus mode explicitly without touching group or region", () => {
    useCanvasView.getState().enter("grp_1");
    useCanvasView.getState().select({ kind: "group", id: "grp_1" });
    useCanvasView.getState().setFocusMode(true);
    expect(useCanvasView.getState().focusMode).toBe(true);
    expect(useCanvasView.getState().entered).toBe("grp_1");
    expect(useCanvasView.getState().region).toEqual({ kind: "group", id: "grp_1" });
    useCanvasView.getState().setFocusMode(false);
    expect(useCanvasView.getState().focusMode).toBe(false);
  });
});

describe("useCanvasView view mode", () => {
  beforeEach(() => {
    useCanvasView.setState({ entered: null, region: null, focusMode: false, mode: "canvas" });
  });

  it("defaults to the canvas and switches to guided", () => {
    expect(useCanvasView.getState().mode).toBe("canvas");
    useCanvasView.getState().setMode("guided");
    expect(useCanvasView.getState().mode).toBe("guided");
    useCanvasView.getState().setMode("canvas");
    expect(useCanvasView.getState().mode).toBe("canvas");
  });

  it("switches mode without touching group, region or focus mode", () => {
    useCanvasView.getState().enter("grp_1");
    useCanvasView.getState().select({ kind: "group", id: "grp_1" });
    useCanvasView.getState().setFocusMode(true);
    useCanvasView.getState().setMode("guided");
    expect(useCanvasView.getState().entered).toBe("grp_1");
    expect(useCanvasView.getState().region).toEqual({ kind: "group", id: "grp_1" });
    expect(useCanvasView.getState().focusMode).toBe(true);
  });
});
