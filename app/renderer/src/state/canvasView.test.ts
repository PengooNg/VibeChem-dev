// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas view state: entered group, selected region and focus mode (TASKS.md T6.17a).
import { beforeEach, describe, expect, it } from "vitest";

import { useCanvasView } from "./canvasView";

describe("useCanvasView focus mode", () => {
  beforeEach(() => {
    useCanvasView.setState({ entered: null, region: null, focusMode: false });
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
