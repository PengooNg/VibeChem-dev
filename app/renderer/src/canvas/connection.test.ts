// SPDX-License-Identifier: GPL-3.0-or-later
// Connection checks of the canvas (DATA_MODEL.md §4.4): type rule from `/port-types`, graph rules.
import "@/i18n";

import type { Edge } from "@xyflow/react";
import i18next from "i18next";
import { describe, expect, it } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";

import { matchingPort, refusal, refusalText, toConnection } from "./connection";

const block = (
  id: string,
  inputs: [string, string, boolean?][],
  outputs: [string, string][],
): BlockSummary => ({
  block_id: id,
  version: "1.0.0",
  block_class: "preprocess",
  title_key: `blocks.${id}.title`,
  tooltip_key: `blocks.${id}.tip`,
  search_key: `blocks.${id}.search`,
  icon: id,
  fitted: false,
  cost: "light",
  tier: "P0",
  inputs: inputs.map(([port_id, port_type, multiple]) => ({
    port_id,
    port_type: port_type as BlockSummary["inputs"][number]["port_type"],
    required: true,
    multiple: multiple ?? false,
  })),
  outputs: outputs.map(([port_id, port_type]) => ({
    port_id,
    port_type: port_type as BlockSummary["outputs"][number]["port_type"],
  })),
});

const BLOCKS = [
  block("snv", [["spectra", "Spectra"]], [["spectra", "Spectra"]]),
  block("pls", [["spectra", "Spectra"]], [["model", "Model"]]),
  block("export", [["table", "Table", true]], []),
];
const NODES = [
  { id: "a", data: { blockId: "snv" } },
  { id: "b", data: { blockId: "snv" } },
  { id: "p", data: { blockId: "pls" } },
  { id: "x", data: { blockId: "export" } },
];
const COMPAT = [{ from: "Spectra", to: "Table", rule: "implicit_view" }];
const edge = (source: string, target: string, port = "spectra"): Edge => ({
  id: `${source}-${target}`,
  source,
  sourceHandle: "spectra",
  target,
  targetHandle: port,
});

const check = (
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
  edges: Edge[] = [],
) => refusal({ source, sourceHandle, target, targetHandle }, NODES, edges, BLOCKS, COMPAT);

describe("refusal", () => {
  it("accepts equal types and listed conversions", () => {
    expect(check("a", "spectra", "b", "spectra")).toBeNull();
    expect(check("a", "spectra", "x", "table")).toBeNull();
  });

  it("refuses an unlisted pair with the engine's code and params", () => {
    expect(check("p", "model", "b", "spectra")).toEqual({
      code: "PIPELINE_PORT_TYPE_MISMATCH",
      params: { from_port: "model", to_port: "spectra", from_type: "Model", to_type: "Spectra" },
    });
  });

  it("refuses a second edge into a single input, not into a multiple one", () => {
    expect(check("a", "spectra", "b", "spectra", [edge("p", "b")])?.code).toBe(
      "PIPELINE_INPUT_MULTIPLE_EDGES",
    );
    expect(check("b", "spectra", "x", "table", [edge("a", "x", "table")])).toBeNull();
  });

  it("refuses an edge that closes a loop, including onto itself", () => {
    expect(check("b", "spectra", "a", "spectra", [edge("a", "b")])?.code).toBe("PIPELINE_CYCLE");
    expect(check("a", "spectra", "a", "spectra")?.code).toBe("PIPELINE_CYCLE");
  });

  it("refuses a port the block does not declare", () => {
    expect(check("a", "nope", "b", "spectra")?.code).toBe("PIPELINE_PORT_UNKNOWN");
  });
});

describe("toConnection", () => {
  it("orders the ends output → input whichever end the drag started from", () => {
    const out = { nodeId: "a", id: "spectra", type: "source" as const };
    const inp = { nodeId: "b", id: "spectra", type: "target" as const };
    const expected = { source: "a", sourceHandle: "spectra", target: "b", targetHandle: "spectra" };
    expect(toConnection(out, inp)).toEqual(expected);
    expect(toConnection(inp, out)).toEqual(expected);
    expect(toConnection(out, { ...inp, type: "source" })).toBeNull();
  });
});

describe("refusalText", () => {
  it("uses the engine's message key with its params", () => {
    const r = check("p", "model", "b", "spectra");
    if (r === null) throw new Error("expected a refusal");
    expect(refusalText(r, i18next.t)).toBe(
      "A Model output (“model”) cannot feed a Spectra input (“spectra”).",
    );
  });
});

describe("matchingPort", () => {
  const [snv, pls, exp] = BLOCKS as [BlockSummary, BlockSummary, BlockSummary];
  it("finds an input for a wire from an output, through listed conversions too", () => {
    expect(matchingPort(snv, "source", "Spectra", COMPAT)).toBe("spectra");
    expect(matchingPort(exp, "source", "Spectra", COMPAT)).toBe("table");
    expect(matchingPort(exp, "source", "Model", COMPAT)).toBeNull();
  });
  it("finds an output for a wire from an input", () => {
    expect(matchingPort(pls, "target", "Model", COMPAT)).toBe("model");
    expect(matchingPort(pls, "target", "Spectra", COMPAT)).toBeNull();
    expect(matchingPort(snv, "target", "Table", COMPAT)).toBe("spectra");
  });
});
