// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/EditLinksDialog.test.tsx — "Edit links": every wire between two blocks at
// once, as a draft that "Done" writes back in one undo entry.
import "@/i18n";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Edge } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";
import { type PipelineNode, usePipeline } from "@/state/pipeline";

import { EditLinksDialog } from "./EditLinksDialog";

const DATASETS = vi.hoisted(() => [
  {
    dataset_id: "ds_ranges",
    outputs: [
      { port_id: "nir", name: "NIR", n_variables: 5, axis: { min: 900, max: 1700 } },
      { port_id: "ch", name: "C–H", n_variables: 5, axis: { min: 1300, max: 1700 } },
    ],
  },
]);
vi.mock("@/drawer/useDatasets", () => ({ useDatasets: () => ({ data: DATASETS }) }));

type Input = [id: string, type: string, multiple?: boolean];
const block = (block_id: string, inputs: Input[], outputs: [string, string][]) =>
  ({
    block_id,
    block_class: block_id.split(".")[0],
    title_key: `blocks.${block_id}.title`,
    inputs: inputs.map(([port_id, port_type, multiple = false]) => ({
      port_id,
      port_type,
      required: true,
      multiple,
    })),
    outputs: outputs.map(([port_id, port_type]) => ({ port_id, port_type })),
  }) as unknown as BlockSummary;

const BLOCKS = [
  block("data.dataset", [], [["spectra", "Spectra"]]),
  block("preprocess.snv", [["spectra", "Spectra"]], [["spectra", "Spectra"]]),
  block(
    "model.pls",
    [["spectra", "Spectra"]],
    [
      ["predictions", "Table"],
      ["model", "Model"],
      ["scores", "Table"],
    ],
  ),
  block(
    "plot.x",
    [
      ["train", "Table"],
      ["test", "Table"],
      ["reference", "Spectra"],
    ],
    [],
  ),
  block("deploy.export", [["table", "Table", true]], []),
];
const node = (id: string, blockId: string, data = {}): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId, ...data },
});
const wire = (id: string, source: string, from: string, target: string, to: string): Edge => ({
  id,
  source,
  sourceHandle: from,
  target,
  targetHandle: to,
});
const NODES = [
  node("data", "data.dataset"),
  node("snv", "preprocess.snv"),
  node("pls", "model.pls", { label: "Protein" }),
  node("plot", "plot.x", { label: "Chart" }),
  node("out", "deploy.export", { label: "Export" }),
];

const edges = () =>
  usePipeline
    .getState()
    .edges.map((e) => `${e.id} ${e.source}.${e.sourceHandle ?? ""}>${e.targetHandle ?? ""}`);
const undoSteps = () => usePipeline.temporal.getState().pastStates.length;
const onClose = vi.fn();

function show(source: string, target: string, wires: Edge[], nodes = NODES) {
  usePipeline.setState({ nodes, edges: wires, next: 50 });
  usePipeline.temporal.getState().clear();
  render(
    <EditLinksDialog
      ends={{ source, target }}
      blocks={BLOCKS}
      compatibility={[]}
      onClose={onClose}
    />,
  );
}
const side = (name: string) => within(screen.getByRole("list", { name }));
const port = (block: string, name: string) => side(block).getByRole("button", { name });
const press = (block: string, name: string) => fireEvent.click(port(block, name));
const button = (name: string) => screen.getByRole("button", { name });
const lines = () =>
  screen.queryAllByRole("button", { name: /^Disconnect .+→/ }).map((l) => l.ariaLabel);
const done = () => fireEvent.click(button("Done"));

beforeEach(() => {
  onClose.mockClear();
});
afterEach(() => {
  cleanup();
  usePipeline.setState({ nodes: [], edges: [], next: 1 });
});

describe("EditLinksDialog", () => {
  it("lists every port of both blocks under their names, and a line for each wire", () => {
    show("pls", "plot", [wire("e1", "pls", "predictions", "plot", "train")]);
    expect(screen.getByRole("dialog", { name: "Edit links" })).toBeDefined();
    const names = (block: string) =>
      side(block)
        .getAllByRole("button")
        .map((b) => b.textContent);
    // The name of the port, and its semantic type where the name does not say it.
    expect(names("Protein")).toEqual(["PredictionsTable", "Model", "ScoresTable"]);
    expect(names("Chart")).toEqual([
      "Training samplesTable",
      "Test samplesTable",
      "ReferenceNumeric features",
    ]);
    expect(lines()).toEqual(["Disconnect Predictions → Training samples"]);
  });

  it("connects a port and one on the other side, from either side, as one undo entry", () => {
    show("pls", "plot", [wire("e1", "pls", "predictions", "plot", "train")]);
    press("Protein", "ScoresTable");
    expect(port("Protein", "ScoresTable").getAttribute("aria-pressed")).toBe("true");
    press("Chart", "Test samplesTable");
    expect(lines()).toHaveLength(2);
    expect(edges()).toHaveLength(1); // a draft until Done
    done();
    expect(edges()).toEqual(["e1 pls.predictions>train", "eg_50 pls.scores>test"]);
    expect(undoSteps()).toBe(1);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("moves a wire to another output: an input that takes one wire changes over, in its place", () => {
    show("pls", "plot", [
      wire("e1", "pls", "predictions", "plot", "train"),
      wire("e2", "pls", "scores", "plot", "test"),
      wire("e3", "data", "spectra", "plot", "reference"),
    ]);
    press("Chart", "Training samplesTable");
    press("Protein", "ScoresTable");
    expect(lines()).toHaveLength(2);
    done();
    expect(edges()).toEqual([
      "e1 pls.scores>train",
      "e2 pls.scores>test",
      "e3 data.spectra>reference",
    ]);
    expect(undoSteps()).toBe(1);
  });

  it("swaps two wires", () => {
    show("pls", "plot", [
      wire("e1", "pls", "predictions", "plot", "train"),
      wire("e2", "pls", "scores", "plot", "test"),
    ]);
    press("Protein", "ScoresTable");
    press("Chart", "Training samplesTable");
    press("Protein", "PredictionsTable");
    press("Chart", "Test samplesTable");
    done();
    expect(edges()).toEqual(["e1 pls.scores>train", "e2 pls.predictions>test"]);
  });

  it("disconnects by the line, the keyboard or the same two ports", () => {
    show("pls", "plot", [
      wire("e1", "pls", "predictions", "plot", "train"),
      wire("e2", "pls", "scores", "plot", "test"),
    ]);
    fireEvent.click(button("Disconnect Predictions → Training samples"));
    expect(lines()).toEqual(["Disconnect Scores → Test samples"]);
    fireEvent.keyDown(button("Disconnect Scores → Test samples"), { key: "Enter" });
    expect(lines()).toEqual([]);
    for (const expected of [1, 0]) {
      press("Protein", "PredictionsTable");
      press("Chart", "Test samplesTable");
      expect(lines()).toHaveLength(expected);
    }
    done();
    expect(edges()).toEqual([]);
    usePipeline.temporal.getState().undo();
    expect(edges()).toHaveLength(2);
  });

  it("works for two blocks with one pair of ports", () => {
    show("data", "snv", [wire("e1", "data", "spectra", "snv", "spectra")]);
    expect(lines()).toEqual(["Disconnect Features and target → Spectra"]);
    // What the port needs is a long text: it is in the tooltip, not cut off under the name.
    expect(
      side("Standard normal variate (SNV)").getByRole("button", { name: "Spectra" }).title,
    ).toContain("Numeric variables in order");
    fireEvent.click(button("Disconnect all"));
    expect(button("Disconnect all").hasAttribute("disabled")).toBe(true);
    done();
    expect(edges()).toEqual([]);
  });

  it("offers only what fits: by type, and not an input that another block feeds", () => {
    show("pls", "plot", [
      wire("e1", "pls", "predictions", "plot", "train"),
      wire("e2", "out", "x", "plot", "test"),
    ]);
    const can = (block: string, name: string) => !port(block, name).hasAttribute("disabled");
    // Nothing in the chart takes a model, and nothing here gives it spectra.
    expect(can("Protein", "Model")).toBe(false);
    expect(port("Protein", "Model").title).toBe("Nothing in Chart fits this.");
    expect(can("Chart", "ReferenceNumeric features")).toBe(false);
    press("Protein", "ScoresTable");
    expect(can("Chart", "Training samplesTable")).toBe(true); // its own wire gives way
    expect(can("Chart", "Test samplesTable")).toBe(false);
    expect(port("Chart", "Test samplesTable").title).toContain("only one connection");
    press("Protein", "ScoresTable"); // a second press lets go
    expect(port("Protein", "ScoresTable").getAttribute("aria-pressed")).toBe("false");
  });

  /** Press a port, move, and let go on another one (or elsewhere). */
  const drag = (from: HTMLElement, to: Element) => {
    fireEvent.pointerDown(from, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 80, clientY: 40 });
    const line = screen.queryByTestId("link-in-hand");
    fireEvent.pointerUp(to, { clientX: 80, clientY: 40 });
    return line;
  };

  it("connects by dragging from one port to another, from either side", () => {
    show("pls", "plot", []);
    expect(drag(port("Protein", "ScoresTable"), port("Chart", "Test samplesTable"))).not.toBeNull();
    expect(lines()).toEqual(["Disconnect Scores → Test samples"]);
    expect(screen.queryByTestId("link-in-hand")).toBeNull();
    expect(port("Protein", "ScoresTable").getAttribute("aria-pressed")).toBe("false");
    drag(port("Chart", "Training samplesTable"), port("Protein", "PredictionsTable"));
    expect(lines()).toHaveLength(2);
    // Drawn again it stays: only a click on both, or on the line, takes it away.
    drag(port("Protein", "ScoresTable"), port("Chart", "Test samplesTable"));
    expect(lines()).toHaveLength(2);
    done();
    expect(edges()).toEqual(["eg_50 pls.scores>test", "eg_51 pls.predictions>train"]);
    expect(undoSteps()).toBe(1);
  });

  it("connects nothing when the wire is let go beside a port, or on one that does not fit", () => {
    show("pls", "plot", []);
    drag(port("Protein", "ScoresTable"), screen.getByRole("dialog"));
    drag(port("Protein", "ScoresTable"), port("Protein", "PredictionsTable"));
    drag(port("Protein", "ScoresTable"), port("Chart", "ReferenceNumeric features"));
    expect(lines()).toEqual([]);
    // A press that hardly moves is a click.
    const scores = port("Protein", "ScoresTable");
    fireEvent.pointerDown(scores, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 11, clientY: 10 });
    fireEvent.pointerUp(scores);
    fireEvent.click(scores);
    expect(scores.getAttribute("aria-pressed")).toBe("true");
  });

  it("gives the focus back to the wire, or to the canvas when it is gone", async () => {
    const canvas = document.body.appendChild(document.createElement("div"));
    canvas.tabIndex = -1;
    canvas.innerHTML =
      '<div class="react-flow"><i class="react-flow__edge" data-id="e1" tabindex="0"></i></div>';
    show("pls", "plot", [wire("e1", "pls", "scores", "plot", "test")]);
    cleanup();
    await waitFor(() => {
      expect(document.activeElement?.getAttribute("data-id")).toBe("e1");
    });
    show("pls", "plot", [wire("e1", "pls", "scores", "plot", "test")]);
    fireEvent.click(button("Disconnect all"));
    done();
    cleanup();
    await waitFor(() => {
      expect(document.activeElement).toBe(canvas);
    });
    canvas.remove();
  });

  it("lets an input that takes several have several", () => {
    show("pls", "out", [wire("e1", "pls", "predictions", "out", "table")]);
    press("Protein", "ScoresTable");
    press("Export", "Table");
    expect(lines()).toHaveLength(2);
  });

  it("goes back to the best single pair", () => {
    show("pls", "plot", [wire("e1", "pls", "scores", "plot", "test")]);
    fireEvent.click(button("Reset to default"));
    expect(lines()).toEqual(["Disconnect Predictions → Training samples"]);
  });

  it.each(["Escape", "Cancel"])("changes nothing on %s", (way) => {
    show("pls", "plot", [wire("e1", "pls", "scores", "plot", "test")]);
    fireEvent.click(button("Disconnect all"));
    if (way === "Escape") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    else fireEvent.click(button("Cancel"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(edges()).toHaveLength(1);
    expect(undoSteps()).toBe(0);
  });

  it("adds no undo entry when nothing changed", () => {
    show("pls", "plot", [wire("e1", "pls", "scores", "plot", "test")]);
    done();
    expect(undoSteps()).toBe(0);
    expect(edges()).toEqual(["e1 pls.scores>test"]);
  });

  it("names the ranges of a dataset, which are its outputs", () => {
    const params = { dataset_id: "ds_ranges", output_ports: "nir,ch" };
    show(
      "data",
      "snv",
      [wire("e1", "data", "nir", "snv", "spectra")],
      [node("data", "data.dataset", { params }), node("snv", "preprocess.snv")],
    );
    expect(lines()).toEqual(["Disconnect NIR [900, 1700] → Spectra"]);
    press("Dataset", "C–H [1300, 1700]Features and target");
    fireEvent.click(side("Standard normal variate (SNV)").getByRole("button", { name: "Spectra" }));
    done();
    expect(edges()).toEqual(["e1 data.ch>spectra"]);
  });
});
