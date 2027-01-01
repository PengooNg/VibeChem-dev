// SPDX-License-Identifier: GPL-3.0-or-later
// Connection checks of the canvas (DATA_MODEL.md §4.4): type rule from `/port-types`, graph rules.
import "@/i18n";

import type { Edge } from "@xyflow/react";
import i18next from "i18next";
import { describe, expect, it } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";

import {
  compatiblePorts,
  type KnownDataset,
  matchingPort,
  outputPorts,
  portLabel,
  refusal,
  refusalText,
  toConnection,
} from "./connection";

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

  it("refuses the same wire twice, also into an input that takes several", () => {
    expect(check("a", "spectra", "x", "table", [edge("a", "x", "table")])?.code).toBe(
      "PIPELINE_INPUT_MULTIPLE_EDGES",
    );
  });

  it("refuses an edge that closes a loop, including onto itself", () => {
    expect(check("b", "spectra", "a", "spectra", [edge("a", "b")])?.code).toBe("PIPELINE_CYCLE");
    expect(check("a", "spectra", "a", "spectra")?.code).toBe("PIPELINE_CYCLE");
  });

  it("refuses a port the block does not declare", () => {
    expect(check("a", "nope", "b", "spectra")?.code).toBe("PIPELINE_PORT_UNKNOWN");
  });
});

// Stage 1.7 T8: an unsupervised model has no Y or classes to validate against (RISKS R131). The rule
// is the engine's `refuses_unsupervised_model`, read from the block metadata.
describe("refusal of an unsupervised model", () => {
  const spectra = (requires?: ("y" | "classes")[]) => ({
    port_id: "spectra",
    port_type: "Spectra" as const,
    required: true,
    multiple: false,
    requires,
  });
  const model = { port_id: "model", port_type: "Model" as const };
  const modelIn = [{ ...model, required: true, multiple: false }];
  const as = (id: string, block_class: string, over: Partial<BlockSummary>): BlockSummary => ({
    ...block(id, [], []),
    block_class,
    ...over,
  });
  const REAL = [
    as("explore.pca", "explore", {
      inputs: [spectra()],
      outputs: [{ port_id: "scores", port_type: "Table" }, model],
    }),
    as("explore.kmeans", "explore", { inputs: [spectra()], outputs: [model] }),
    as("model.pls", "model", { inputs: [spectra(["y"])], outputs: [model] }),
    as("model.lda", "model", { inputs: [spectra(["classes"])], outputs: [model] }),
    as("validate.cv", "validate", { inputs: modelIn, outputs: [model] }),
    as("validate.test_set", "validate", { inputs: modelIn }),
    as("deploy.predict", "deploy", { inputs: modelIn }),
  ];
  const node = (id: string) => ({ id, data: { blockId: id } });
  const nodes = REAL.map((b) => node(b.block_id));
  const draw = (source: string, target: string) =>
    refusal(
      { source, sourceHandle: "model", target, targetHandle: "model" },
      nodes,
      [],
      REAL,
      COMPAT,
    );

  it.each(["explore.pca", "explore.kmeans"])("%s cannot feed a validation block", (source) => {
    for (const target of ["validate.cv", "validate.test_set"]) {
      const r = draw(source, target);
      expect(r).toEqual({
        code: "BLOCK_INPUT_REQUIREMENT_MISSING",
        params: { requirement: "predictive_model", port: "model" },
      });
      if (r !== null) expect(refusalText(r, i18next.t)).toContain("a model that predicts Y");
    }
  });

  it("leaves supervised models, checked models and other targets alone", () => {
    expect(draw("model.pls", "validate.cv")).toBeNull();
    expect(draw("model.lda", "validate.cv")).toBeNull();
    expect(draw("validate.cv", "validate.test_set")).toBeNull(); // checked further upstream
    expect(draw("explore.pca", "deploy.predict")).toBeNull();
  });

  it("offers no port pair for it either", () => {
    const pairs = (from: string) =>
      compatiblePorts(node(from), node("validate.cv"), REAL, [], COMPAT);
    expect(pairs("explore.pca")).toEqual([]);
    expect(pairs("model.pls")).toHaveLength(1);
  });
});

describe("compatiblePorts", () => {
  const sink = block(
    "sink",
    [
      ["table", "Table"],
      ["reference", "Spectra"],
      ["spectra", "Spectra"],
    ],
    [["spectra", "Spectra"]],
  );
  const blocks = [
    block("source", [], [["spectra", "Spectra"]]),
    {
      ...sink,
      inputs: sink.inputs.map((p) => ({ ...p, required: p.port_id !== "reference" })),
    },
  ];
  const a = { id: "a", data: { blockId: "source" } };
  const b = { id: "b", data: { blockId: "sink" } };
  const pairs = (edges: Edge[] = []) =>
    compatiblePorts(a, b, blocks, edges, COMPAT).map((p) => [
      p.sourcePort.port_id,
      p.targetPort.port_id,
    ]);

  it("lists every pair that may be drawn: same type first, then needed inputs", () => {
    expect(pairs()).toEqual([
      ["spectra", "spectra"],
      ["spectra", "reference"],
      ["spectra", "table"],
    ]);
  });

  it("leaves out inputs that are taken, and everything when the wire would close a loop", () => {
    expect(pairs([edge("x", "b")])).toEqual([
      ["spectra", "reference"],
      ["spectra", "table"],
    ]);
    expect(pairs([edge("b", "a")])).toEqual([]);
    expect(compatiblePorts(b, a, blocks, [], COMPAT)).toEqual([]);
  });
});

describe("portLabel", () => {
  const t = i18next.t.bind(i18next);
  type Port = BlockSummary["outputs"][number];
  const port = (port_id: string, port_type: Port["port_type"]): Port => ({ port_id, port_type });

  it("names what a port carries", () => {
    const label = (id: string, type: Port["port_type"]) =>
      portLabel(port(id, type), [port(id, type)], t);
    expect(label("spectra", "Spectra")).toBe("Features and target");
    expect(label("reference", "Spectra")).toBe("Reference");
    expect(label("model", "Model")).toBe("Model");
    expect(label("folds", "Folds")).toBe("Folds");
    expect(label("results", "Results")).toBe("Results");
    expect(label("scores", "Table")).toBe("Scores");
    expect(label("table", "Table")).toBe("Table");
  });

  it("names the ranges of a dataset, also where the dataset is not known", () => {
    const side = [port("feature_1", "Spectra"), port("ch", "Spectra"), port("model", "Model")];
    expect(side.map((p) => portLabel(p, side, t))).toEqual(["Feature 1", "ch", "Model"]);
  });

  it("adds the port's name where two other ports of a side carry the same", () => {
    const side = [port("a", "Table"), port("b", "Table")];
    expect(side.map((p) => portLabel(p, side, t))).toEqual(["Table (a)", "Table (b)"]);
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
    expect(refusalText(r, i18next.t)).toMatch(/^This output gives .*model/i);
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

describe("outputs of a Dataset block", () => {
  const blocks = [block("data.dataset", [], [["spectra", "Spectra"]]), ...BLOCKS];
  const [source, snv] = blocks as [BlockSummary, BlockSummary];
  const data = (output_ports?: string) => ({
    id: "d",
    data: { blockId: "data.dataset", params: { output_ports } },
  });
  const target = { id: "a", data: { blockId: "snv" } };
  const ids = (b: BlockSummary, output_ports: unknown) =>
    outputPorts(b, { output_ports }).map((p) => p.port_id);

  it("are the named ranges, else the declared port", () => {
    expect(ids(source, "nir, ch")).toEqual(["nir", "ch"]);
    expect(ids(source, "")).toEqual(["spectra"]);
    expect(ids(source, undefined)).toEqual(["spectra"]);
    expect(ids(snv, "nir,ch")).toEqual(["spectra"]); // no other block names its ports
  });

  describe("with the ranges the dataset was imported with", () => {
    const t = i18next.t.bind(i18next);
    const range = (port_id: string, name: string, min: number, max: number) => ({
      port_id,
      name,
      n_variables: 5,
      axis: { unit: "nm", min, max, step: 1 },
    });
    const several = {
      dataset_id: "ds_1",
      outputs: [
        range("feature_1", "Feature 1", 900, 1700),
        range("reference", "Reference", 1300.00004, 1700.5),
      ],
    };
    const labels = (dataset: KnownDataset, output_ports?: string, dataset_id = "ds_1") => {
      const ports = outputPorts(source, { dataset_id, output_ports }, [dataset]);
      return ports.map((p) => portLabel(p, ports, t));
    };

    it("are called by the name and the ends of their range", () => {
      expect(labels(several, "feature_1,reference")).toEqual([
        "Feature 1 [900, 1700]",
        "Reference [1300, 1700.5]",
      ]);
      expect(labels(several, "reference")).toEqual(["Reference [1300, 1700.5]"]);
      expect(labels(several)).toEqual(["Feature 1 [900, 1700]"]); // the first range
    });

    it("keep the name without the ends while the dataset is not known", () => {
      expect(labels(several, "feature_1,nir", "other")).toEqual(["Feature 1", "nir"]);
      expect(labels(several, undefined, "other")).toEqual(["Features and target"]);
    });

    it("say the ends of a single range, with its name if it has one", () => {
      const single = (name: string) => ({
        dataset_id: "ds_1",
        outputs: [range("spectra", name, 900, 1700)],
      });
      expect(labels(single("spectra"))).toEqual(["Feature [900, 1700]"]);
      expect(labels(single("NIR"))).toEqual(["NIR [900, 1700]"]);
    });

    it("leaves the ports of other blocks alone", () => {
      expect(outputPorts(snv, { dataset_id: "ds_1" }, [several])).toBe(snv.outputs);
    });
  });

  it("are what an edge may start from", () => {
    const from = (sourceHandle: string) => {
      const wire = { source: "d", sourceHandle, target: "a", targetHandle: "spectra" };
      return refusal(wire, [data("nir,ch"), target], [], blocks, COMPAT)?.code ?? null;
    };
    expect(from("ch")).toBeNull();
    expect(from("spectra")).toBe("PIPELINE_PORT_UNKNOWN");
    expect(
      compatiblePorts(data("nir,ch"), target, blocks, [], COMPAT).map((p) => p.sourcePort.port_id),
    ).toEqual(["nir", "ch"]);
  });
});
