// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.test.tsx — port hit areas stay large enough at every zoom
// (R106 S4 (12)).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const xyflow = vi.hoisted(() => ({ scale: 1 }));

vi.mock("@xyflow/react", async () => {
  const { createElement } = await import("react");
  return {
    Position: { Left: "left", Right: "right" },
    useConnection: () => null,
    useStore: (selector: (state: { transform: [number, number, number] }) => unknown) =>
      selector({ transform: [0, 0, xyflow.scale] }),
    Handle: (props: { id?: string; type?: string; style?: Record<string, string> }) =>
      createElement("div", {
        "data-handleid": props.id,
        "data-handletype": props.type,
        style: props.style,
      }),
  };
});

vi.mock("@/library/useBlocks", () => ({
  useBlocks: () => ({
    data: [
      {
        block_id: "model.pls",
        block_class: "model",
        title_key: "blocks.model.pls.title",
        tooltip_key: "blocks.model.pls.tip",
        search_key: "blocks.model.pls.search",
        icon: "glyph",
        fitted: true,
        cost: "heavy",
        tier: "P0",
        version: "1.0.0",
        inputs: [{ port_id: "spectra", port_type: "Spectra", required: true, multiple: false }],
        outputs: [
          { port_id: "predictions", port_type: "Table" },
          { port_id: "model", port_type: "Model" },
        ],
      },
    ],
  }),
}));

vi.mock("./usePortTypes", () => ({
  usePortTypes: () => ({ data: { compatibility: [] } }),
}));

import { LibraryNode } from "./LibraryNode";

afterEach(cleanup);

function insets(scale: number) {
  xyflow.scale = scale;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    id: "nd_1",
    data: { blockId: "model.pls" },
    selected: false,
  } as unknown as Parameters<typeof LibraryNode>[0];
  render(
    <QueryClientProvider client={client}>
      <LibraryNode {...props} />
    </QueryClientProvider>,
  );
  const read = (side: "source" | "target", id: string) => {
    const handle = document.querySelector<HTMLElement>(
      `[data-handletype="${side}"][data-handleid="${id}"]`,
    );
    return {
      x: handle?.style.getPropertyValue("--port-hit-x"),
      y: handle?.style.getPropertyValue("--port-hit-y"),
    };
  };
  const result = {
    input: read("target", "spectra"),
    predictions: read("source", "predictions"),
    model: read("source", "model"),
  };
  cleanup();
  return result;
}

describe("LibraryNode port hit area", () => {
  it("keeps the insets at their minimums at 100 % zoom", () => {
    expect(insets(1)).toEqual({
      input: { x: "7px", y: "7px" },
      predictions: { x: "7px", y: "3px" },
      model: { x: "7px", y: "3px" },
    });
  });

  it("grows the insets when zoomed out so the screen hit area stays ≥ 24 × 24 or ≥ 24 × 16", () => {
    expect(insets(0.25)).toEqual({
      input: { x: "19px", y: "19px" },
      predictions: { x: "19px", y: "11px" },
      model: { x: "19px", y: "11px" },
    });
    expect(insets(0.5625)).toEqual({
      input: { x: "12px", y: "12px" },
      predictions: { x: "12px", y: "6px" },
      model: { x: "12px", y: "6px" },
    });
  });

  it("keeps the 25 % size below 25 % zoom", () => {
    expect(insets(0.1)).toEqual(insets(0.25));
  });
});
