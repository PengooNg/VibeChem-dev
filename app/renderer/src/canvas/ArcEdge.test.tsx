// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/ArcEdge.test.tsx — when a wire says what it carries, and what a click on that
// opens. Its line and click area are tested in BlockWidget.test.tsx.
import "@/i18n";

import { type Edge, type EdgeProps, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ArcEdge } from "./ArcEdge";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

const label = () => screen.queryByTestId("wire-label");
const onEdit = vi.fn();
const EDGES: Edge[] = ["eg_1", "eg_2"].map((id) => ({ id, source: "a", target: "b" }));

/** A wire in the element React Flow puts round it, which gets the focus. */
const wire = (selected: boolean, edges: Edge[]) => {
  const ends = { id: "eg_1", source: "a", target: "b" };
  const props = { ...ends, sourceX: 0, sourceY: 10, targetX: 200, targetY: 90, selected };
  const data = { channels: ["Model → Model"], onEdit };
  const given = { ...props, data } as unknown as Parameters<typeof ArcEdge>[0] & EdgeProps;
  return (
    <ReactFlowProvider>
      <ReactFlow edges={edges} />
      <svg>
        <g className="react-flow__edge" data-testid="wire" tabIndex={0}>
          <ArcEdge {...given} />
        </g>
      </svg>
    </ReactFlowProvider>
  );
};

describe("the label of a wire", () => {
  it("shows while the wire has the focus", async () => {
    render(wire(false, EDGES));
    expect(label()).toBeNull();
    act(() => {
      screen.getByTestId("wire").focus();
    });
    await waitFor(() => {
      expect(label()?.textContent).toBe("Model → Model");
    });
    act(() => {
      screen.getByTestId("wire").blur();
    });
    expect(label()).toBeNull();
  });

  it("shows for the one wire selected, not for each of many", async () => {
    const selected = (count: number) => EDGES.map((e, i) => ({ ...e, selected: i < count }));
    const { rerender } = render(wire(true, selected(1)));
    await waitFor(() => {
      expect(label()).not.toBeNull();
    });
    rerender(wire(true, selected(2)));
    await waitFor(() => {
      expect(label()).toBeNull();
    });
  });

  it("stays while the pointer moves onto it, and opens Edit links", async () => {
    render(wire(false, EDGES));
    const hit = screen.getByTestId("wire").querySelector(".react-flow__edge-interaction");
    fireEvent.mouseEnter(hit as Element);
    await waitFor(() => {
      expect(label()).not.toBeNull();
    });
    fireEvent.mouseLeave(hit as Element);
    fireEvent.mouseEnter(label() as Element);
    await act(() => new Promise((done) => setTimeout(done, 250)));
    fireEvent.click(label() as Element);
    expect(onEdit).toHaveBeenCalledExactlyOnceWith("eg_1");
    fireEvent.mouseLeave(label() as Element);
    await waitFor(() => {
      expect(label()).toBeNull();
    });
  });
});
