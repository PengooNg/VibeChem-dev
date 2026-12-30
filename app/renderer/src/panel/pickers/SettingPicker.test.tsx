// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/SettingPicker.test.tsx — settings picked from the data of the input:
// what is offered, what is stored, and what is proposed.
import "@/i18n";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ParamSpec } from "@/inspector/schema";
import type { Range } from "@/panel/paramUi";

import { NO_INPUT, type PickerInput, PickerInputContext, readColumns } from "./pickerInput";
import { RegionsOnSpectrum } from "./RegionsOnSpectrum";
import { SettingPicker } from "./SettingPicker";

const onPreview = vi.fn();
const onCommit = vi.fn();
beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  cleanup();
  onPreview.mockClear();
  onCommit.mockClear();
  vi.restoreAllMocks();
});

const SAMPLES = Array.from({ length: 20 }, (_, i) => `s${String(i + 1)}`);
const table = {
  sample_id: SAMPLES,
  group_id: SAMPLES.map((_, i) => `g${String(i % 3)}`),
  Protein: Float64Array.from(SAMPLES, (_, i) => i / 10),
  Farm: SAMPLES.map((_, i) => (i % 2 === 0 ? "North" : "South")),
  Moisture: Float64Array.from(SAMPLES, (_, i) => i % 4),
  Set: SAMPLES.map((_, i) => (i < 15 ? "cal" : "val")),
  "1000.0": Float64Array.from(SAMPLES, () => 0.1),
  "1100.0": Float64Array.from(SAMPLES, () => 0.9),
  "1200.0": Float64Array.from(SAMPLES, () => 0.2),
  row_index: Float64Array.from(SAMPLES, (_, i) => i),
};
const dataset = {
  y_columns: ["Protein"],
  class_columns: [],
  factor_columns: ["Farm"],
  metadata_columns: ["Farm", "Moisture", "Set"],
  has_groups: true,
};
const axis = { min: 1000, max: 1200, unit: "nm" };
const INPUT: PickerInput = {
  status: "ready",
  table,
  ...readColumns(table, [dataset], axis, false),
};
const PLOT_INPUT: PickerInput = { ...INPUT, ...readColumns(table, [dataset], axis, true) };

const spec = (block: string, id: string, rest: object = {}) =>
  ({
    param_id: id,
    label_key: `blocks.${block}.params.${id}`,
    tooltip_key: "",
    type: "string",
    default: "",
    ...rest,
  }) as ParamSpec;
const picker = { control: "column_picker" };

/** The setting with its stored value, as the panel keeps it. */
function show(param: ParamSpec, value: unknown, allValues: object = {}, input = INPUT) {
  function Host() {
    const [stored, setStored] = useState(value);
    return (
      <PickerInputContext value={input}>
        <span id="l">Setting</span>
        <SettingPicker
          id="c"
          labelId="l"
          param={param}
          value={stored}
          allValues={{ ...allValues, [param.param_id]: stored }}
          onPreview={onPreview}
          onCommit={(next) => {
            onCommit(next);
            setStored(next);
          }}
        />
      </PickerInputContext>
    );
  }
  return render(<Host />);
}
const committed = () => onCommit.mock.calls.map(([value]: unknown[]) => value);
const options = () => screen.getAllByRole("option").map((o) => o.textContent);
const check = (name: string) => {
  fireEvent.click(screen.getByRole("checkbox", { name }));
};
const use = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Use this: ${name}` }));
};
const search = () => screen.getByRole<HTMLInputElement>("searchbox");

describe("samples", () => {
  const rows = spec("data.select", "row_sample_ids");
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: "Choose samples" }));
  };

  it("are searched and ticked, one by one or all that are shown", () => {
    show(rows, "s3");
    expect(screen.getByText("1 sample selected")).toBeTruthy();
    open();
    check("s1");
    fireEvent.change(search(), { target: { value: "s2" } });
    check("Select all shown"); // s2 and s20
    expect(committed()).toEqual(["s3, s1", "s3, s1, s2, s20"]);
    check("Select all shown");
    expect(committed().at(-1)).toBe("s3, s1");
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(committed().at(-1)).toBe("");
    expect(screen.getByText("All samples")).toBeTruthy();
  });

  it("are taken from a pasted Excel column, and unknown names are listed", () => {
    show(rows, "");
    open();
    const paste = (text: string) =>
      fireEvent.paste(search(), { clipboardData: { getData: () => text } });
    paste("S4\r\ns5\r\nx9\r\n");
    expect(committed()).toEqual(["s4, s5"]);
    expect(screen.getByText("Not in the data: x9")).toBeTruthy();
    paste("s6"); // one name is searched for
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it("show the chosen ones to take out, also one the data lost", () => {
    show(rows, "s1, old");
    expect(screen.getByText("old (not in the data)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove old (not in the data)" }));
    expect(committed()).toEqual(["s1"]);
  });

  it("of a plot are stored by row number", () => {
    show(spec("plot.scatter", "selected_rows"), "", {}, PLOT_INPUT);
    expect(screen.getByText("Or hold Shift and drag over the chart")).toBeTruthy();
    open();
    check("s3");
    expect(committed()).toEqual(["2"]);
  });

  it("wait for the data", () => {
    show(rows, "", {}, NO_INPUT);
    expect(options()).toEqual(["Choose samples"]);
    expect(screen.getByRole<HTMLSelectElement>("combobox").disabled).toBe(true);
  });

  it("are typed when the data cannot be read here", () => {
    show(rows, "", {}, { ...INPUT, status: "failed", table: null });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "s1" } });
    expect(committed()).toEqual(["s1"]);
  });
});

describe("values of a column", () => {
  it("are those the column has", () => {
    show(spec("data.select", "filter_values"), "", { filter_column: "Moisture" });
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual(["0", "1", "2", "3"]);
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(committed()).toEqual(["2"]);
  });

  it("need the column first", () => {
    show(spec("data.select", "filter_values"), "", { filter_column: "" });
    expect(options()).toEqual(["Choose a column first"]);
  });

  it("are the groups for a split by group", () => {
    const groups = spec("split.by_group", "test_groups");
    show(groups, "", { group_by: "metadata", group_column: "Farm, __replicate__" });
    expect(screen.getAllByRole("button")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "South \u00d7 g1" }));
    expect(committed()).toEqual(["South \u00d7 g1"]);
  });

  it("are offered for a train/test column with other names, and stored only when taken", () => {
    show(spec("split.by_column", "test_value", { default: "test" }), "test", { column: "Set" });
    expect(onCommit).not.toHaveBeenCalled();
    use("val");
    expect(committed()).toEqual(["val"]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(options()).toEqual(["cal", "val"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cal" } });
    expect(committed()).toEqual(["val", "cal"]);
  });
});

describe("true and false", () => {
  const flags = { ...table, Organic: SAMPLES.map((_, i) => i % 4 === 0) };
  const input = {
    ...INPUT,
    table: flags,
    ...readColumns(flags, [{ ...dataset, metadata_columns: ["Farm", "Organic"] }], axis, false),
  };

  it("are shown in words and stored as the engine writes them", () => {
    show(spec("data.select", "filter_values"), "", { filter_column: "Organic" }, input);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(committed()).toEqual(["True"]);
    cleanup();
    onCommit.mockClear();
    show(spec("data.select", "filter_values"), "", { filter_column: "Farm, Organic" }, input);
    fireEvent.click(screen.getByRole("button", { name: "South \u00d7 No" }));
    expect(committed()).toEqual(["South \u00d7 False"]);
  });
});

describe("columns", () => {
  it("are typed while there is nothing to choose from", () => {
    const type = (text: string) => {
      fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
    };
    for (const param of [
      spec("split.by_column", "column", picker),
      spec("split.by_group", "group_column", picker),
    ]) {
      show(param, "", {}, NO_INPUT);
      type("Farm");
      cleanup();
      show(param, "", {}, { ...INPUT, status: "failed", table: null });
      type("Set");
      cleanup();
    }
    expect(committed()).toEqual(["Farm", "Set", "Farm", "Set"]);
  });

  it("can be several for the filter of a selection", () => {
    show(spec("data.select", "filter_column", picker), "");
    expect(screen.getByText("None")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Farm" }));
    fireEvent.click(screen.getByRole("button", { name: "Replicate" }));
    expect(committed()).toEqual(["Farm", "Farm, __replicate__"]);
  });

  it("are offered by kind, and one that is gone stays", () => {
    show(spec("plot.scatter", "color_by", picker), "Old", {}, PLOT_INPUT);
    expect(options()).toEqual([
      "None",
      "Old (not in the data)",
      ...["Protein", "Farm", "Moisture", "Set", "Replicate", "Sample"],
    ]);
    const group = screen.getByRole("group", { name: "Reference values (Y)" });
    expect(within(group).getAllByRole("option")).toHaveLength(1);
  });

  it("know one position of the spectrum by its number", () => {
    show(spec("plot.scatter", "x", picker), "1100", {}, PLOT_INPUT);
    expect(options()).toContain("1100");
  });

  it("show the one the block takes by itself", () => {
    show(spec("validate.compare", "y_column", picker), "");
    expect(options()).toEqual(["Protein"]);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("are offered with one click when only one fits, and never stored by themselves", () => {
    const attribute = spec("preprocess.normalise", "attribute", picker);
    show(attribute, "");
    expect(onCommit).not.toHaveBeenCalled();
    use("Moisture");
    expect(committed()).toEqual(["Moisture"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(committed()).toEqual(["Moisture", ""]);
  });

  it("can be several, joined to one group", () => {
    show(spec("split.by_group", "group_column", picker), "Farm");
    fireEvent.click(screen.getByRole("button", { name: "Replicate" }));
    expect(committed()).toEqual(["Farm, __replicate__"]);
    expect(screen.getByText("Groups: Farm \u00d7 Replicate")).toBeTruthy();
  });

  it("say what none chosen means", () => {
    show(spec("data.transform_columns", "columns", picker), "", { target: "y" });
    expect(screen.getByText("All Y columns")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Protein" }));
    expect(committed()).toEqual(["Protein"]);
  });
});

describe("a position on the spectrum", () => {
  const position = (id: string, block = "stats.describe") =>
    spec(block, id, { type: "float", default: 0 });

  it("offers the strongest band instead of 0 outside the axis", () => {
    show(position("wavelength"), 0);
    expect(onCommit).not.toHaveBeenCalled();
    use("1100 nm");
    expect(committed()).toEqual([1100]);
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("1100 nm");
  });

  it("offers the ends of the axis for an interpolation", () => {
    show(position("start", "data.interpolate"), 0);
    show(spec("data.interpolate", "stop", { type: "float", default: 1 }), 1);
    use("1000 nm");
    use("1200 nm");
    expect(committed()).toEqual([1000, 1200]);
  });

  it("follows a click to the nearest measured point, and the keyboard", () => {
    show(position("wavelength"), 1100);
    const strip = screen.getByTestId("range-strip");
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue({ left: 0, width: 200 } as DOMRect);
    fireEvent.pointerDown(strip, { pointerId: 1, button: 0, clientX: 190 });
    fireEvent.pointerUp(strip, { pointerId: 1 });
    expect(committed()).toEqual([1200]);
    fireEvent.keyDown(screen.getByRole("slider"), { key: "Home" });
    fireEvent.keyUp(screen.getByRole("slider"), { key: "Home" });
    expect(committed()).toEqual([1200, 1000]);
  });

  it("keeps a typed place outside, and says so", () => {
    show(position("wavelength"), 1500);
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByText(/goes from 1000 nm to 1200 nm/)).toBeTruthy();
  });
});

describe("RegionsOnSpectrum", () => {
  const spectrum = { axis: [1000, 1500, 2000], signal: [0, 1, 0.5], unit: "nm" };
  function Host(props: Partial<ComponentProps<typeof RegionsOnSpectrum>> & { start?: Range[] }) {
    const { start = [[1200, 1400]], ...rest } = props;
    const [value, setValue] = useState<Range[]>(start);
    return (
      <>
        <span id="l">Ranges</span>
        <RegionsOnSpectrum
          id="r"
          labelId="l"
          value={value}
          spectrum={spectrum}
          onPreview={onPreview}
          onCommit={(next) => {
            onCommit(next);
            setValue(next);
          }}
          {...rest}
        />
      </>
    );
  }
  const low = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Range 1: low end" });
  const edge = (name: string) => screen.getByRole("slider", { name });
  const band = () => {
    const [rect] = screen.getAllByTestId("range-band");
    return [rect?.getAttribute("x"), rect?.getAttribute("width")];
  };
  const layStrip = () => {
    vi.spyOn(screen.getByTestId("range-strip"), "getBoundingClientRect").mockReturnValue({
      left: 100,
      width: 200,
    } as DOMRect);
  };

  it("draws the band on the spectrum, never JSON", () => {
    const { container } = render(<Host />);
    expect(band()).toEqual(["20%", "20%"]);
    expect(container.querySelector("path")?.getAttribute("d")).toMatch(/^M0\.0 64\.0L200\.0 0\.0/);
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).not.toContain("[");
  });

  it("previews while an edge is dragged and commits on release, not past the other edge", () => {
    render(<Host />);
    layStrip();
    const high = edge("Range 1: high end");
    fireEvent.pointerDown(high, { pointerId: 1, clientX: 180 });
    fireEvent.pointerMove(high, { pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(high, { pointerId: 1, clientX: 260 });
    expect(onPreview.mock.calls).toEqual([[[[1200, 1500]]], [[[1200, 1800]]]]);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerMove(high, { pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(high, { pointerId: 1 });
    expect(onCommit.mock.calls).toEqual([[[[1200, 1200]]]]);
    fireEvent.pointerMove(high, { pointerId: 1, clientX: 250 }); // only hovering now
    expect(onPreview).toHaveBeenCalledTimes(3);
  });

  it("draws wavenumbers from high to low and drags them that way", () => {
    render(<Host spectrum={{ ...spectrum, unit: "cm-1" }} />);
    expect(band()).toEqual(["60%", "20%"]);
    layStrip();
    const lowEdge = edge("Range 1: low end");
    fireEvent.pointerDown(lowEdge, { pointerId: 1 });
    fireEvent.pointerMove(lowEdge, { pointerId: 1, clientX: 280 });
    expect(onPreview).toHaveBeenLastCalledWith([[1100, 1400]]);
  });

  it("moves a whole range by its middle and keeps its width, inside the axis", () => {
    render(<Host />);
    layStrip();
    const middle = edge("Move range 1");
    fireEvent.pointerDown(middle, { pointerId: 1, button: 0, clientX: 160 });
    expect(onPreview).not.toHaveBeenCalled(); // nor does it begin a new range
    fireEvent.pointerMove(middle, { pointerId: 1, clientX: 180 });
    expect(onPreview).toHaveBeenLastCalledWith([[1300, 1500]]);
    fireEvent.pointerMove(middle, { pointerId: 1, clientX: 900 });
    expect(onPreview).toHaveBeenLastCalledWith([[1800, 2000]]);
    fireEvent.pointerUp(middle, { pointerId: 1 });
    fireEvent.lostPointerCapture(middle, { pointerId: 1 });
    expect(onCommit.mock.calls).toEqual([[[[1800, 2000]]]]);
    fireEvent.keyDown(middle, { key: "ArrowLeft" });
    fireEvent.keyUp(middle, { key: "ArrowLeft" });
    expect(onCommit).toHaveBeenLastCalledWith([[1795, 1995]]);
  });

  it("moves a range of wavenumbers with the picture", () => {
    render(<Host spectrum={{ ...spectrum, unit: "cm-1" }} />);
    fireEvent.keyDown(edge("Move range 1"), { key: "ArrowRight" });
    expect(onPreview).toHaveBeenLastCalledWith([[1195, 1395]]);
  });

  it("does not offer to move a range that is open on one side", () => {
    render(<Host start={[[-1e9, 1400]]} />);
    expect(screen.queryByRole("slider", { name: "Move range 1" })).toBeNull();
    expect(edge("Range 1: high end")).toBeTruthy();
  });

  it("lets go of an edge when the pointer is lost", () => {
    render(<Host />);
    layStrip();
    const high = edge("Range 1: high end");
    fireEvent.pointerDown(high, { pointerId: 1, clientX: 180 });
    fireEvent.pointerMove(high, { pointerId: 1, clientX: 200 });
    fireEvent.lostPointerCapture(high, { pointerId: 1 });
    fireEvent.pointerMove(high, { pointerId: 1, clientX: 260 });
    expect(onCommit.mock.calls).toEqual([[[[1200, 1500]]]]);
    expect(onPreview).toHaveBeenCalledOnce();
  });

  it("moves an edge with the arrow keys", () => {
    render(<Host />);
    fireEvent.keyDown(edge("Range 1: low end"), { key: "ArrowRight" });
    expect(onPreview).toHaveBeenLastCalledWith([[1205, 1400]]);
    fireEvent.keyUp(edge("Range 1: low end"), { key: "ArrowRight" });
    expect(onCommit.mock.calls).toEqual([[[[1205, 1400]]]]);
  });

  it("commits typed ends in order", () => {
    render(<Host />);
    fireEvent.change(low(), { target: { value: "1600" } });
    fireEvent.blur(low());
    expect(onCommit.mock.calls).toEqual([[[[1400, 1600]]]]);
  });

  it("says whole spectrum instead of numbers nobody typed, and starts a range on it", () => {
    const { container } = render(<Host start={[[-1e9, 1e9]]} />);
    expect(screen.getByText("Whole spectrum")).toBeTruthy();
    expect(container.textContent).not.toMatch(/1000000000|1e9/);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add range" }));
    expect(onCommit).toHaveBeenLastCalledWith([[1400, 1600]]);
  });

  it("draws a new range with a drag, in the place of the whole spectrum", () => {
    render(<Host start={[[-1e9, 1e9]]} />);
    layStrip();
    const strip = screen.getByTestId("range-strip");
    fireEvent.pointerDown(strip, { pointerId: 1, button: 0, clientX: 200 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 160 });
    fireEvent.pointerUp(strip, { pointerId: 1 });
    expect(onCommit.mock.calls).toEqual([[[[1300, 1500]]]]);
    // The next one is added; a click without a drag adds nothing.
    fireEvent.pointerDown(strip, { pointerId: 1, button: 0, clientX: 260 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 280 });
    fireEvent.pointerUp(strip, { pointerId: 1 });
    fireEvent.pointerDown(strip, { pointerId: 1, button: 0, clientX: 290 });
    fireEvent.pointerUp(strip, { pointerId: 1 });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith([
      [1300, 1500],
      [1800, 1900],
    ]);
  });

  it("shows one open end as an empty field and takes it back", () => {
    render(<Host start={[[-1e9, 1400]]} />);
    expect(low().value).toBe("");
    expect(low().placeholder).toBe("Start");
    fireEvent.change(low(), { target: { value: "1100" } });
    fireEvent.keyDown(low(), { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith([[1100, 1400]]);
    fireEvent.change(low(), { target: { value: "" } });
    fireEvent.keyDown(low(), { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith([[-1e9, 1400]]);
  });

  it("goes back to the whole spectrum when the last range is removed", () => {
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Add range" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove range 1" }));
    expect(onCommit).toHaveBeenLastCalledWith([[1400, 1600]]);
    fireEvent.click(screen.getByRole("button", { name: "Remove range 1" }));
    expect(onCommit).toHaveBeenLastCalledWith([[-1e9, 1e9]]);
  });

  it("explains an overlap only where the block joins the ranges", () => {
    const start: Range[] = [
      [1100, 1300],
      [1200, 1400],
    ];
    render(<Host start={start} />);
    expect(screen.queryByText(/overlap/)).toBeNull();
    cleanup();
    render(<Host start={start} joined />);
    expect(screen.getByText(/Ranges 1 and 2 overlap/)).toBeTruthy();
  });

  it("still takes numbers without a spectrum", () => {
    render(<Host spectrum={null} />);
    expect(screen.queryByTestId("range-strip")).toBeNull();
    expect(low()).toBeTruthy();
  });
});
