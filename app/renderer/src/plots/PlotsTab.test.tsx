// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Schemas } from "@/api/client";
import "@/i18n";
import { usePipeline } from "@/state/pipeline";

import { availablePlotKinds } from "./plotAvailability";
import { PlotsTab } from "./PlotsTab";

const outputs = vi.hoisted(() => vi.fn());
vi.mock("@/inspector/useNodeOutputs", () => ({ useNodeOutputs: outputs }));

type Output = Schemas["NodeOutput"];
const output = (portId: string, portType = "Table"): Output =>
  ({
    port_id: portId,
    port_type: portType,
    result_key: `result-${portId}`,
    summary: { columns: [], shape: [0, 0] },
  }) as Output;

const node = (id: string, selected: boolean, blockId = "data.dataset") => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId },
  selected,
});

afterEach(() => {
  cleanup();
  outputs.mockReset();
});

describe("availablePlotKinds", () => {
  it("offers all general views for Table and Spectra outputs", () => {
    expect(availablePlotKinds("data.dataset", undefined, [output("spectra", "Spectra")])).toEqual([
      "scatter",
      "line",
      "box_violin",
      "histogram_kde",
      "bar",
      "heatmap",
    ]);
  });

  it("defaults PCA to scores and exposes its model views before general table plots", () => {
    const kinds = availablePlotKinds("explore.pca", undefined, [
      output("scores"),
      output("model", "Model"),
    ]);
    expect(kinds.slice(0, 4)).toEqual(["pca_scores", "pca_loadings", "pca_biplot", "pca_variance"]);
    expect(kinds).toContain("heatmap");
  });

  it("uses correlation mode and hierarchical output ports for detection", () => {
    expect(availablePlotKinds("explore.correlation", "spectrum", [output("correlation")])).toEqual([
      "correlation_spectrum",
    ]);
    expect(availablePlotKinds("explore.correlation", "samples", [output("correlation")])).toEqual([
      "correlation_matrix",
    ]);
    expect(
      availablePlotKinds("explore.hierarchical", undefined, [
        output("dendrogram"),
        output("clusters"),
      ]),
    ).toEqual(["dendrogram", "bar", "scatter"]);
  });
});

describe("PlotsTab", () => {
  it("asks for exactly one selected block", () => {
    usePipeline.setState({ nodes: [node("a", false), node("b", false)] as never });
    render(<PlotsTab />);
    expect(screen.getByText(/Select one block/)).toBeDefined();
  });

  it("explains when the selected block has no stored plot output", () => {
    outputs.mockReturnValue({ list: [] });
    usePipeline.setState({ nodes: [node("a", true)] as never });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <PlotsTab />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/no stored outputs/)).toBeDefined();
  });
});
