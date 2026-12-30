// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { ParamSpec } from "@/inspector/schema";

import {
  allowedColumns,
  cellLabel,
  choicesFrom,
  columnRule,
  type InputColumn,
  namesIn,
  pastedItems,
  pickerOf,
  REPLICATE,
  rowChoices,
  rowLabels,
  trainAndTest,
} from "./settingKinds";

const spec = (block: string, id: string, rest: object = {}) =>
  ({
    param_id: id,
    label_key: `blocks.${block}.params.${id}`,
    type: "string",
    default: "",
    ...rest,
  }) as ParamSpec;
const picker = { control: "column_picker" };

describe("pickerOf", () => {
  it("knows the settings that are picked from the data", () => {
    const kinds = [
      spec("data.select", "row_sample_ids"),
      spec("plot.box", "selected_rows"),
      spec("split.by_group", "test_groups"),
      spec("split.by_column", "test_value"),
      spec("stats.describe", "wavelength", { type: "float" }),
      spec("stats.correlation", "x_wavelength", { type: "float" }),
      spec("preprocess.cut", "ranges", { type: "wavelength_ranges" }),
      spec("split.by_group", "group_column", picker),
      spec("stats.describe", "group_column", picker),
    ].map(pickerOf);
    expect(kinds).toEqual([
      "samples",
      "rows",
      "groups",
      "value",
      "position",
      "position",
      "regions",
      "columns",
      "column",
    ]);
  });

  it("leaves the user's own words and other numbers alone", () => {
    expect(pickerOf(spec("plot.box", "title"))).toBeNull();
    expect(pickerOf(spec("data.select", "reason"))).toBeNull();
    expect(pickerOf(spec("stats.describe", "confidence", { type: "float" }))).toBeNull();
  });
});

describe("the columns of a setting", () => {
  const columns: InputColumn[] = [
    { name: "sample_id", kind: "sample", numeric: false },
    { name: "Farm", kind: "metadata", numeric: false },
    { name: "Moisture", kind: "metadata", numeric: true },
    { name: "Variety", kind: "class", numeric: false },
    { name: "Protein", kind: "y", numeric: true },
    { name: REPLICATE, kind: "group", numeric: false },
  ];
  const offered = (param: ParamSpec, values = {}) =>
    allowedColumns(columnRule(param, values), columns).map((c) => c.name);

  it("are only those the block can use", () => {
    const visible = { ...picker, visible_if: { param_id: "target", values: ["y", "metadata"] } };
    const column = spec("stats.describe", "column", visible);
    expect(offered(column, { target: "y" })).toEqual(["Protein"]);
    expect(offered(column, { target: "metadata" })).toEqual(["Moisture"]);
    expect(offered(spec("stats.describe", "group_column", picker), { target: "y" })).toEqual([
      "Variety", // the class is a factor under its own name
      "Farm",
      "Moisture",
    ]);
    expect(offered(spec("split.by_column", "column", picker))).toEqual([
      "Variety",
      "Farm",
      "Moisture",
    ]);
    expect(offered(spec("preprocess.normalise", "attribute", picker))).toEqual(["Moisture"]);
    expect(offered(spec("data.select", "filter_column", picker))).toEqual([
      "Variety",
      "Farm",
      "Moisture",
      REPLICATE,
    ]);
    expect(offered(spec("validate.compare", "y_column", picker))).toEqual(["Protein"]);
    expect(offered(spec("plot.scatter", "x", picker))).toEqual(["Protein", "Moisture"]);
    expect(offered(spec("plot.scatter", "color_by", picker))).toHaveLength(columns.length);
  });

  it("say what an empty setting means", () => {
    const empty = (param: ParamSpec, values = {}) => columnRule(param, values).empty;
    expect(empty(spec("plot.scatter", "x"))).toBe("auto");
    expect(empty(spec("plot.scatter", "color_by"))).toBe("none");
    expect(empty(spec("split.by_column", "column"))).toBe("choose");
    expect(empty(spec("data.transform_columns", "columns"), { target: "y" })).toBe("all");
    expect(empty(spec("validate.iso12099", "y_column"))).toBe("first");
  });
});

describe("labels", () => {
  it("writes numbers as the engine does", () => {
    expect([3, 0.25, 1e-5, 1.5e16, Number.NaN, " a "].map(cellLabel)).toEqual([
      "3",
      "0.25",
      "1e-05",
      "1.5e+16",
      "",
      "a",
    ]);
  });

  it("joins several columns, and takes the replicates and the class by their stand-in names", () => {
    const table = { Farm: ["N", "S"], group_id: ["g1", "g2"], Variety: ["A", "B"] };
    expect(rowLabels(table, ["Farm", REPLICATE])).toEqual(["N \u00d7 g1", "S \u00d7 g2"]);
    expect(rowLabels(table, ["class"], "Variety")).toEqual(["A", "B"]);
    expect(rowLabels(table, ["Gone"])).toBeNull();
    expect(rowLabels(table, [])).toBeNull();
  });

  it("sorts choices as a person would", () => {
    expect(choicesFrom(["10", "2", "", "2"]).map((c) => c.value)).toEqual(["2", "10"]);
  });

  it("names rows by sample, with the row where a name comes twice", () => {
    const table = { sample_id: ["a", "b", "b"], row_index: [4, 7, 9] };
    expect(rowChoices(table)).toEqual([
      { value: "4", label: "a" },
      { value: "7", label: "b (#8)" },
      { value: "9", label: "b (#10)" },
    ]);
    expect(rowChoices({ pc_1: [0.1] })).toEqual([{ value: "0", label: "#1" }]);
  });

  it("cuts pasted lists and stored names", () => {
    expect(pastedItems("s1\r\ns2\ts3; s1,\n")).toEqual(["s1", "s2", "s3"]);
    expect(namesIn("Farm, Year,Farm")).toEqual(["Farm", "Year"]);
    expect(namesIn("Dose, mg/L", (name) => name === "Dose, mg/L")).toEqual(["Dose, mg/L"]);
  });
});

describe("trainAndTest", () => {
  it("reads which value is the test set by its name, else takes the rarer one", () => {
    expect(trainAndTest(["cal", "val", "cal"])).toEqual({ train: "cal", test: "val" });
    expect(trainAndTest(["Test", "Train"])).toEqual({ train: "Train", test: "Test" });
    expect(trainAndTest(["1", "2", "2"])).toEqual({ train: "2", test: "1" });
    expect(trainAndTest(["a", "b", "c"])).toBeNull();
  });
});
