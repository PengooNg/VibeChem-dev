// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/CuratedControls.test.tsx — the four curated controls: what they preview,
// what they commit, and the keyboard.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ColumnPickerControl,
  CuratedField,
  RangeOnSpectrumControl,
  SegmentedControl,
  SliderControl,
} from "./CuratedControls";
import {
  columnsFor,
  controlOf,
  type EnumParam,
  type NumberParam,
  numberScale,
  type Range,
  type RangesParam,
  sliderTrack,
  snapNumber,
  splitParams,
  type StringParam,
} from "./paramUi";

const base = (paramId: string, blockId = "preprocess.savgol") => ({
  param_id: paramId,
  label_key: `blocks.${blockId}.params.${paramId}`,
  tooltip_key: `blocks.${blockId}.params.${paramId}.tip`,
  advanced: false,
});
const windowParam: NumberParam = {
  ...base("window"),
  type: "int",
  default: 15,
  min: 5,
  max: 101,
  odd_only: true,
  control: "slider",
};
const deriv: EnumParam = {
  ...base("deriv"),
  type: "enum",
  default: 0,
  choices: [0, 1, 2],
  control: "segmented",
};
const ranges: RangesParam = {
  ...base("ranges", "preprocess.cut"),
  type: "wavelength_ranges",
  default: [[-1e9, 1e9]],
  control: "range_on_spectrum",
};
const column = (id: string, block: string): StringParam => ({
  ...base(id, block),
  type: "string",
  default: "",
  control: "column_picker",
});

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

describe("number snapping", () => {
  it.each([
    [8, 9],
    [9, 9],
    [6.9, 7],
    [4, 5],
    [500, 101],
  ])("odd_only: %d becomes %d", (from, to) => {
    expect(snapNumber(windowParam, from)).toBe(to);
  });

  it("moves even bounds inwards for odd_only, and rounds an int", () => {
    expect(numberScale({ ...windowParam, min: 4, max: 10 })).toEqual({ min: 5, max: 9, step: 2 });
    expect(snapNumber({ ...windowParam, min: 4, max: 10 }, 10)).toBe(9);
    expect(snapNumber({ ...windowParam, odd_only: null }, 7.6)).toBe(8);
  });

  it("keeps a float inside its bounds and steps a round part of them", () => {
    const float: NumberParam = { ...base("x"), type: "float", default: 0.5, min: 0, max: 1 };
    expect(snapNumber(float, 1.2)).toBe(1);
    expect(snapNumber(float, 0.123)).toBe(0.123);
    expect(numberScale(float).step).toBeCloseTo(0.01);
  });
});

describe("curation metadata", () => {
  it("ignores a hint that does not fit the type", () => {
    expect(controlOf(windowParam)).toBe("slider");
    expect(controlOf({ ...deriv, control: "slider" })).toBeNull();
    expect(controlOf({ ...deriv, choices: [1, 2, 3, 4, 5, 6] })).toBeNull();
    expect(controlOf({ ...windowParam, control: null })).toBeNull();
  });

  it("puts essential settings first, else the ones that are not advanced", () => {
    const [a, b] = [windowParam, { ...deriv, advanced: true }];
    expect(splitParams([a, b])).toEqual({ main: [a], more: [b] });
    const essential = { ...b, essential: true };
    expect(splitParams([a, essential])).toEqual({ main: [essential], more: [a] });
  });

  it("offers the kind of column the sibling setting asks for", () => {
    const data = [
      { y_columns: ["Protein"], class_columns: [], factor_columns: [], metadata_columns: ["Farm"] },
    ];
    const param = {
      ...column("column", "stats.describe"),
      visible_if: { param_id: "target", values: ["y", "metadata"] },
    };
    expect(columnsFor(param, { target: "y" }, data)).toEqual(["Protein"]);
    expect(columnsFor(param, { target: "metadata" }, data)).toEqual(["Farm"]);
    expect(columnsFor(column("column", "split.by_column"), {}, data)).toEqual(["Protein", "Farm"]);
  });
});

describe("SliderControl", () => {
  function Host(props: Partial<ComponentProps<typeof SliderControl>>) {
    const [value, setValue] = useState<unknown>(15);
    return (
      <>
        <span id="l">Window</span>
        <SliderControl
          id="n"
          labelId="l"
          param={windowParam}
          value={value}
          onPreview={onPreview}
          onCommit={(next) => {
            onCommit(next);
            setValue(next);
          }}
          {...props}
        />
      </>
    );
  }
  const slider = () => screen.getByRole<HTMLInputElement>("slider", { name: "Window" });
  const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Window" });

  it("previews every value while dragging and commits once on release", () => {
    render(<Host />);
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: "21" } });
    fireEvent.change(slider(), { target: { value: "31" } });
    expect(onPreview.mock.calls).toEqual([[21], [31]]);
    expect(field().value).toBe("31");
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider());
    fireEvent.blur(slider());
    expect(onCommit.mock.calls).toEqual([[31]]);
  });

  it("commits a keyboard move when the key is let go", () => {
    render(<Host />);
    fireEvent.change(slider(), { target: { value: "17" } });
    fireEvent.keyUp(slider(), { key: "ArrowRight" });
    expect(onCommit.mock.calls).toEqual([[17]]);
  });

  it("snaps a typed even number to an odd one, on Enter or blur", () => {
    render(<Host />);
    fireEvent.change(field(), { target: { value: "20" } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: "Enter" });
    fireEvent.blur(field());
    expect(onCommit.mock.calls).toEqual([[21]]);
    fireEvent.change(field(), { target: { value: "999" } });
    fireEvent.blur(field());
    expect(onCommit).toHaveBeenLastCalledWith(101);
    expect(slider().value).toBe("101");
  });

  it("keeps text that is not a number, and drops it on Esc without closing the panel", () => {
    render(<Host />);
    fireEvent.change(field(), { target: { value: "abc" } });
    fireEvent.blur(field());
    expect(field().value).toBe("abc");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(onCommit).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(field(), { key: "Escape" })).toBe(false); // default prevented
    expect(field().value).toBe("15");
  });

  it("slides over the usual values without an upper bound, but takes a typed one beyond", () => {
    render(<Host param={{ ...windowParam, max: null }} />);
    expect([slider().min, slider().max, slider().step]).toEqual(["5", "99", "2"]);
    fireEvent.change(field(), { target: { value: "151" } });
    fireEvent.blur(field());
    expect(onCommit).toHaveBeenLastCalledWith(151);
    expect(slider().value).toBe("99");
  });

  it("slides a smoothing weight by factors", () => {
    const lam: NumberParam = { ...base("lam"), type: "float", default: 1e6, min: 1e-8 };
    render(<Host param={{ ...lam, control: "slider" }} value={1e6} />);
    expect([slider().min, slider().max, slider().value]).toEqual(["2", "9", "6"]);
    expect(field().value).toBe("1000000");
    fireEvent.change(slider(), { target: { value: "9" } });
    expect(onPreview).toHaveBeenLastCalledWith(1e9);
    expect(field().value).toBe("1e9");
    fireEvent.change(slider(), { target: { value: "4.1" } });
    expect(onPreview).toHaveBeenLastCalledWith(13000);
  });

  it.each([
    ["n_components", 1, 30],
    ["poly_order", 1, 6],
    ["n_test", 1, 50],
  ])("knows a usual range for %s", (id, min, max) => {
    expect(sliderTrack({ ...base(id), type: "int", default: 1, min: 1 })).toMatchObject({
      min,
      max,
    });
    expect(sliderTrack({ ...base(id), type: "int", default: 1, min: 0, max: 9 })?.max).toBe(9);
  });

  it("has only the number field when no range is known, and shows the unit", () => {
    render(<Host param={{ ...windowParam, param_id: "offset", max: null, unit: "cm-1" }} />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByText("cm⁻¹")).toBeTruthy();
  });
});

describe("SegmentedControl", () => {
  function Host() {
    const [value, setValue] = useState<unknown>(0);
    return (
      <>
        <span id="l">Derivative</span>
        <SegmentedControl
          labelId="l"
          param={deriv}
          value={value}
          onCommit={(next) => {
            onCommit(next);
            setValue(next);
          }}
        />
      </>
    );
  }
  const radios = () => screen.getAllByRole("radio");
  const chosen = () => radios().findIndex((r) => r.getAttribute("aria-checked") === "true");

  it("offers the usual whole numbers of a parameter without choices, and the stored one", () => {
    const order: NumberParam = { ...base("polyorder"), type: "int", default: 2, min: 0 };
    expect(controlOf({ ...order, control: "segmented" })).toBe("segmented");
    expect(controlOf({ ...order, param_id: "other", control: "segmented" })).toBeNull();
    render(<SegmentedControl labelId="l" param={order} value={2} onCommit={onCommit} />);
    expect(radios().map((r) => r.textContent)).toEqual(["0", "1", "2", "3", "4", "5"]);
    expect(chosen()).toBe(2);
    fireEvent.click(radios()[4] as HTMLElement);
    expect(onCommit.mock.calls).toEqual([[4]]);
    cleanup();
    render(<SegmentedControl labelId="l" param={order} value={7} onCommit={onCommit} />);
    expect(radios()).toHaveLength(7);
    expect(chosen()).toBe(6);
    cleanup();
    const plain: NumberParam = { ...order, param_id: "deriv" };
    render(<SegmentedControl labelId="l" param={plain} value={0} onCommit={onCommit} />);
    expect(radios()).toHaveLength(3);
  });

  it("is one named radio group with one Tab stop", () => {
    render(<Host />);
    expect(screen.getByRole("radiogroup", { name: "Derivative" })).toBeTruthy();
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.click(radios()[2] as HTMLElement);
    expect(onCommit.mock.calls).toEqual([[2]]); // the choice itself, not its text
    expect(chosen()).toBe(2);
    fireEvent.click(radios()[2] as HTMLElement);
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it("moves with the arrows, around the ends, and with Home and End", () => {
    render(<Host />);
    const press = (key: string) => fireEvent.keyDown(radios()[chosen()] as HTMLElement, { key });
    press("ArrowLeft");
    expect(chosen()).toBe(2);
    expect(document.activeElement).toBe(radios()[2]);
    press("ArrowRight");
    expect(chosen()).toBe(0);
    press("ArrowDown");
    expect(chosen()).toBe(1);
    press("End");
    expect(chosen()).toBe(2);
    press("Home");
    expect(chosen()).toBe(0);
  });
});

describe("RangeOnSpectrumControl", () => {
  const spectrum = { axis: [1000, 1500, 2000], signal: [0, 1, 0.5], unit: "nm" };
  function Host(
    props: Partial<ComponentProps<typeof RangeOnSpectrumControl>> & { start?: Range[] },
  ) {
    const { start = [[1200, 1400]], ...rest } = props;
    const [value, setValue] = useState<Range[]>(start);
    return (
      <>
        <span id="l">Ranges</span>
        <RangeOnSpectrumControl
          id="r"
          labelId="l"
          param={ranges}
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

  it("shows an open end as an empty field and takes it back", () => {
    render(<Host start={[[-1e9, 1e9]]} />);
    expect(low().value).toBe("");
    expect(band()).toEqual(["0%", "100%"]);
    fireEvent.change(low(), { target: { value: "1100" } });
    fireEvent.keyDown(low(), { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith([[1100, 1e9]]);
    fireEvent.change(low(), { target: { value: "" } });
    fireEvent.keyDown(low(), { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith([[-1e9, 1e9]]);
  });

  it("adds and removes ranges but keeps one", () => {
    render(<Host />);
    const remove = () => screen.getByRole<HTMLButtonElement>("button", { name: "Remove range 1" });
    expect(remove().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add range" }));
    expect(onCommit).toHaveBeenLastCalledWith([
      [1200, 1400],
      [1400, 1600],
    ]);
    expect(screen.getAllByTestId("range-band")).toHaveLength(2);
    fireEvent.click(remove());
    expect(onCommit).toHaveBeenLastCalledWith([[1400, 1600]]);
  });

  it("still takes numbers without a spectrum", () => {
    render(<Host spectrum={null} start={[[-1e9, 1e9]]} />);
    expect(screen.queryByTestId("range-strip")).toBeNull();
    expect(low()).toBeTruthy();
  });
});

describe("ColumnPickerControl", () => {
  const show = (param: StringParam, value: string, columns: string[], hasReplicates = false) =>
    render(
      <ColumnPickerControl
        id="c"
        labelId="l"
        param={param}
        value={value}
        columns={columns}
        hasReplicates={hasReplicates}
        onCommit={onCommit}
      />,
    );

  it("lists the data's columns and keeps a stored one that is gone", () => {
    show(column("column", "split.by_column"), "Old", ["Set", "Farm"]);
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Choose a column", "Old (not in the data)", "Set", "Farm"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Farm" } });
    expect(onCommit.mock.calls).toEqual([["Farm"]]);
  });

  it("takes a typed name before any data is connected", () => {
    show(column("column", "split.by_column"), "", []);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Set" } });
    expect(onCommit.mock.calls).toEqual([["Set"]]);
  });

  it("combines group columns where the block takes several", () => {
    show(column("group_column", "split.by_group"), "Cultivar", ["Cultivar", "Farm"], true);
    fireEvent.click(screen.getByRole("button", { name: "Farm" }));
    expect(onCommit.mock.calls).toEqual([["Cultivar, Farm"]]);
    expect(screen.getByRole("button", { name: "Replicate" })).toBeTruthy();
  });

  describe("for several columns", () => {
    const pick = (value: string, columns: string[], allWhenEmpty = true) =>
      render(
        <ColumnPickerControl
          id="c"
          labelId="l"
          param={column("columns", "data.transform_columns")}
          value={value}
          columns={columns}
          allWhenEmpty={allWhenEmpty}
          onCommit={onCommit}
        />,
      );
    const pressed = () =>
      screen
        .getAllByRole("button")
        .filter((b) => b.getAttribute("aria-pressed") === "true")
        .map((b) => b.textContent);

    it("presses every named column and edits the text they are stored as", () => {
      pick("c0,c1", ["c0", "c1", "c2"]);
      expect(pressed()).toEqual(["c0", "c1"]);
      expect(screen.queryByText(/not in the data/)).toBeNull();
      expect(screen.queryByText("All Y columns")).toBeNull();
      expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("c0,c1");
      fireEvent.click(screen.getByRole("button", { name: "c2" }));
      fireEvent.click(screen.getByRole("button", { name: "c0" }));
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "c2" } });
      expect(onCommit.mock.calls).toEqual([["c0, c1, c2"], ["c1"], ["c2"]]);
    });

    it("says what an empty value means", () => {
      pick("", ["c0"]);
      expect(pressed()).toEqual([]);
      const described = screen.getByRole("textbox").getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(described)?.textContent).toBe("All Y columns");
      cleanup();
      pick("", ["Farm"], false);
      expect(screen.getByText("No column chosen yet.")).toBeTruthy();
    });

    it("marks a column that is gone, and lets it be taken out", () => {
      pick("c0, old", ["c0"]);
      fireEvent.click(screen.getByRole("button", { name: "old (not in the data)" }));
      expect(onCommit.mock.calls).toEqual([["c0"]]);
    });

    it("takes typed names before any data is connected", () => {
      pick("c0", []);
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.getByRole("textbox")).toBeTruthy();
    });
  });

  it("swaps the group column where the block takes one", () => {
    show(column("group_column", "stats.describe"), "Cultivar", ["Cultivar", "Farm"], true);
    fireEvent.click(screen.getByRole("button", { name: "Farm" }));
    expect(onCommit.mock.calls).toEqual([["Farm"]]);
    expect(screen.queryByRole("button", { name: "Replicate" })).toBeNull();
  });
});

describe("CuratedField", () => {
  it("names the control, says what is wrong once, and resets", () => {
    const onReset = vi.fn();
    render(
      <CuratedField
        param={windowParam}
        value={8}
        allValues={{ window: 8 }}
        engineErrors={[
          {
            code: "BLOCK_PARAM_INVALID",
            message_key: "errors.block.param_invalid",
            node_id: "nd_1",
            port_id: null,
            severity: "error",
            params: { param_id: "window", reason: "not_odd" },
          },
        ]}
        engineWarnings={[]}
        spectrum={null}
        columns={[]}
        hasReplicates={false}
        onPreview={onPreview}
        onCommit={onCommit}
        onReset={onReset}
      />,
    );
    expect(screen.getAllByRole("alert").map((e) => e.textContent)).toEqual([
      "Value must be an odd integer.",
    ]);
    const name = screen.getByRole("textbox").getAttribute("aria-labelledby") ?? "";
    const label = document.getElementById(name)?.textContent ?? "";
    expect(label).not.toBe("");
    fireEvent.click(screen.getByRole("button", { name: `Reset ${label} to default` }));
    expect(onReset).toHaveBeenCalledOnce();
  });
});
