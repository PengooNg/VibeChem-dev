// SPDX-License-Identifier: GPL-3.0-or-later
// "Try several" and the settings of an executable group, on the real pipeline store.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render as mount, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import type { NumberParam, ParamSpec } from "@/inspector/schema";
import { useTryMemory } from "@/panel/tryMemory";
import { type ExecGroup, usePipeline } from "@/state/pipeline";

import { GroupSettingsEditor } from "./GroupSettingsEditor";
import { canTry, formatTry, logSpacedValues, parseTry, powersOfTen, proposeTry } from "./tryValues";
import { TryValuesEditor } from "./TryValuesEditor";

const spec = (rest: object) =>
  ({
    param_id: "window",
    label_key: "blocks.preprocess.savgol.params.window",
    tooltip_key: "",
    advanced: false,
    default: 5,
    type: "int",
    min: 3,
    max: 101,
    ...rest,
  }) as unknown as ParamSpec;
const WINDOW = spec({ odd_only: true });
const ALPHA = spec({ param_id: "alpha", label_key: "x.alpha", type: "float", min: 0, max: 10 });
const MODE = spec({
  param_id: "mode",
  label_key: "x.mode",
  type: "enum",
  choices: ["interp", "mirror", "nearest"],
  default: "interp",
});
const VALUES = { window: 5, alpha: 1, mode: "interp" };

const state = () => usePipeline.getState();
const render = (ui: ReactElement) =>
  mount(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const tried = () => state().nodes[0]?.data.tryParams;
const undoSteps = () => usePipeline.temporal.getState().pastStates.length;

beforeEach(() => {
  useTryMemory.getState().resetAll();
  usePipeline.setState({
    nodes: [
      { id: "nd_1", type: "library", position: { x: 0, y: 0 }, data: { blockId: "preprocess.savgol" } },
    ], // prettier-ignore
    edges: [],
    groups: [],
    execGroups: [],
  });
  usePipeline.temporal.getState().clear();
});
afterEach(() => {
  cleanup();
  useTryMemory.getState().resetAll();
});

describe("the text of several values", () => {
  it("is a list or a range", () => {
    expect(parseTry("5, 11;15, 5", WINDOW, VALUES)).toEqual({ values: [5, 11, 15] });
    expect(parseTry("5..15 step 2", WINDOW, VALUES)).toEqual({
      values: { from: 5, to: 15, step: 2 },
    });
    expect(parseTry("0.1 .. 0.3 0.1", ALPHA, VALUES)).toEqual({
      values: { from: 0.1, to: 0.3, step: 0.1 },
    });
    expect(parseTry("1e-3, .5", ALPHA, VALUES)).toEqual({ values: [0.001, 0.5] });
    expect(parseTry("  ", WINDOW, VALUES)).toEqual({ values: null });
  });

  it.each([
    ["5, x", "type"],
    ["5,,7", "type"],
    ["5..15..20", "type"],
    ["5, 7.5", "type"],
    ["1, 5", "below_min"],
    ["5..203 step 2", "above_max"],
    ["5..9", "not_odd"], // 6 and 8 are even
    ["9..5", "order"],
    ["5..9 step 0", "order"],
    ["5", "count"], // one value compares nothing
  ])("refuses %s (%s)", (text, reason) => {
    expect(parseTry(text, WINDOW, VALUES)).toMatchObject({ error: { reason } });
  });

  it("refuses millions of values without writing them out", () => {
    const started = performance.now();
    expect(parseTry("0..10 step 1e-12", ALPHA, VALUES)).toMatchObject({
      error: { reason: "count" },
    });
    expect(parseTry("9".repeat(2000), ALPHA, VALUES)).toHaveProperty("error");
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("reads back what it wrote", () => {
    for (const raw of [[5, 11], { from: 5, to: 15, step: 2 }]) {
      expect(parseTry(formatTry(raw), WINDOW, VALUES)).toEqual({ values: raw });
    }
    expect(formatTry(undefined)).toBe("");
  });

  it("proposes values around the one in use that the setting takes", () => {
    const num = (rest: object) => spec(rest) as NumberParam;
    const propose = (param: NumberParam, value: number) =>
      proposeTry(param, value, { [param.param_id]: value }, {});
    expect(propose(num({ odd_only: true }), 21)).toEqual({ from: 5, to: 37, step: 8 });
    expect(propose(num({ param_id: "n_components", min: 1, max: undefined }), 1)).toEqual({
      from: 1,
      to: 17,
      step: 4,
    });
    const lam = num({ param_id: "lam", type: "float", min: 1e-8, max: undefined });
    expect(propose(lam, 1e6)).toEqual([1e4, 1e5, 1e6, 1e7, 1e8]);
    // Nothing is known of a free number: ones upwards.
    const offset = num({ param_id: "offset", type: "float", min: undefined, max: undefined });
    expect(propose(offset, 0)).toEqual({ from: 0, to: 4, step: 1 });
  });

  it("is for numbers and choices only", () => {
    expect([WINDOW, ALPHA, MODE].every(canTry)).toBe(true);
    expect(canTry(spec({ type: "string" }))).toBe(false);
    expect(canTry(spec({ type: "wavelength_ranges" }))).toBe(false);
    // Not alternatives to compare: how the model finds its size, and the random numbers.
    expect(canTry({ ...MODE, param_id: "n_components_mode" })).toBe(false);
    expect(canTry({ ...ALPHA, param_id: "seed" })).toBe(false);
  });
  it("stops at the powers of ten of a range by factors, and at its ends", () => {
    expect(powersOfTen(1, 1e4)).toEqual([1, 10, 100, 1000, 1e4]);
    expect(powersOfTen(1e-4, 0.5)).toEqual([1e-4, 1e-3, 0.01, 0.1, 0.5]);
  });
  it("generates clean log-spaced values for logarithmic sliders", () => {
    expect(logSpacedValues(1e4, 1e7, 10)).toEqual([1e4, 1e5, 1e6, 1e7]);
    expect(logSpacedValues(1e-4, 1e-2, 10)).toEqual([1e-4, 1e-3, 1e-2]);
    expect(logSpacedValues(10, 5, 10)).toEqual([]);
  });
});

describe("TryValuesEditor", () => {
  const show = (param: ParamSpec, onChanged = vi.fn()) => {
    render(
      <TryValuesEditor
        nodeId="nd_1"
        param={param}
        allValues={VALUES}
        label="Try several"
        onChanged={onChanged}
      />,
    );
    return onChanged;
  };
  const start = () => fireEvent.click(screen.getByRole("button", { name: /^Try several/ }));
  const enter = (name: string, text: string) => {
    const field = screen.getByRole<HTMLInputElement>("textbox", { name });
    fireEvent.change(field, { target: { value: text } });
    fireEvent.blur(field);
    return field;
  };

  it("opens empty on first click, morphs to dual-thumb RangeSlider + From/To/Step, and remembers on misclick Stop", () => {
    const onChanged = show(WINDOW);
    expect(screen.queryByRole("textbox")).toBeNull();
    start();
    // Default state on first entering Tune: EMPTY / DESELECTED (nothing written to node.try yet).
    expect(tried()).toBeUndefined();
    expect(undoSteps()).toBe(0);
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("Set a range to tune");
    // Dual-thumb RangeSlider is present for bounded sliders.
    expect(screen.getAllByRole("slider")).toHaveLength(2);

    enter("From", "5");
    enter("To", "37");
    enter("Step", "8");
    expect(tried()).toEqual({ window: { from: 5, to: 37, step: 8 } });
    expect(screen.getByText("Tries 5, 13, 21, 29, 37")).toBeDefined();
    expect(onChanged).toHaveBeenCalled();

    enter("Step", "2");
    expect(tried()).toEqual({ window: { from: 5, to: 37, step: 2 } });
    expect(screen.getByText("Tries 17 values, from 5 to 37")).toBeDefined();

    // Misclick Stop tune: stashes range in memory and clears node.try.
    fireEvent.click(screen.getByRole("button", { name: "Use one value" }));
    expect(tried()).toBeUndefined();

    // Clicking + Tune again immediately restores the stashed range!
    start();
    expect(tried()).toEqual({ window: { from: 5, to: 37, step: 2 } });

    // Explicit Clear resets to 0 selected AND forgets misclick memory.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(tried()).toBeUndefined();
    expect(screen.getByRole("status").textContent).toBe("Set a range to tune");
    fireEvent.click(screen.getByRole("button", { name: "Use one value" }));
    start();
    expect(tried()).toBeUndefined();
  });

  it("keeps a wrong range alert visible and stores nothing invalid", () => {
    show(WINDOW);
    act(() => {
      state().setTryParam("nd_1", "window", { from: 5, to: 37, step: 8 });
    });
    enter("Step", "3");
    expect(screen.getByRole("alert").textContent).not.toBe("");
    expect(tried()).toEqual({ window: { from: 5, to: 37, step: 8 } });
    enter("Step", "8");
    expect(screen.queryByRole("alert")).toBeNull();
    enter("To", "1");
    expect(screen.getByRole("alert").textContent).toContain("larger than “From”");
  });

  it("toggles to Custom values chips, adds values, and converts back to a range", () => {
    show(WINDOW);
    act(() => {
      state().setTryParam("nd_1", "window", { from: 5, to: 37, step: 8 });
    });
    fireEvent.click(screen.getByRole("button", { name: "Custom values" }));
    expect(tried()).toEqual({ window: [5, 13, 21, 29, 37] });
    for (const n of ["13", "21", "29"]) {
      fireEvent.click(screen.getByRole("button", { name: `Remove ${n}` }));
    }
    expect(tried()).toEqual({ window: [5, 37] });
    // One value compares nothing.
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Remove 5" }).disabled).toBe(true);
    enter("Add a value", "7, 9");
    expect(tried()).toEqual({ window: [5, 37, 7, 9] });
    enter("Add a value", "8");
    expect(screen.getByRole("alert")).toBeDefined();
    enter("Add a value", "");
    fireEvent.click(screen.getByRole("button", { name: "Choose a range" }));
    expect(tried()).toEqual({ window: { from: 5, to: 37, step: 2 } });
  });

  it("reads a range typed in words, and adds its values to the single ones", () => {
    show(WINDOW);
    act(() => {
      state().setTryParam("nd_1", "window", [7, 9]);
    });
    enter("Add a value", "5 to 25 step 10");
    expect(tried()).toEqual({ window: [7, 9, 5, 15, 25] });
    const field = enter("Add a value", "25 to 5");
    expect(screen.getByRole("alert").textContent).toContain("larger than “From”");
    expect(field.value).toBe("25 to 5");
    expect(tried()).toEqual({ window: [7, 9, 5, 15, 25] });
  });

  it("keeps both ends between a range and custom values, and says when it leaves some out", () => {
    show(WINDOW);
    act(() => {
      state().setTryParam("nd_1", "window", [5, 11, 37]);
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose a range" }));
    expect(tried()).toEqual({ window: { from: 5, to: 37, step: 2 } });
    act(() => {
      state().setTryParam("nd_1", "window", { from: 3, to: 101, step: 2 });
    });
    fireEvent.click(screen.getByRole("button", { name: "Custom values" }));
    const singles = tried()?.["window"] as number[];
    expect([singles.length, singles[0], singles.at(-1)]).toEqual([32, 3, 101]);
    expect(screen.getByRole("status").textContent).toBe(
      "Kept 32 of 50 values, with the first and the last.",
    );
  });

  it("says how much more there is to fit, and that LVs cost nothing", () => {
    show(WINDOW);
    expect(screen.queryByTestId("try-size")).toBeNull();
    act(() => {
      state().setTryParam("nd_1", "window", { from: 5, to: 37, step: 8 });
    });
    expect(screen.getByTestId("try-size").textContent).toBe("×5 values");
    cleanup();
    usePipeline.setState({
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "model.pls", tryParams: { n_components: { from: 1, to: 20, step: 1 } } },
        },
      ],
    });
    show(spec({ param_id: "n_components", min: 1 }));
    expect(screen.getByTestId("try-size").textContent).toBe("1 fit tests all LV");
  });

  it("shows the unit once beside the range", () => {
    show(spec({ param_id: "width", type: "float", unit: "nm", min: 0, max: 100 }));
    start();
    expect(screen.getAllByText("nm")).toHaveLength(1);
  });

  it("morphs a boolean into an empty [Off] [On] multi-select toggle", () => {
    show(spec({ param_id: "robust", label_key: "x.robust", type: "bool", default: false }));
    start();
    expect(tried()).toBeUndefined();
    const off = screen.getByRole("checkbox", { name: "Off" });
    const on = screen.getByRole("checkbox", { name: "On" });
    expect([off.getAttribute("aria-checked"), on.getAttribute("aria-checked")]).toEqual([
      "false",
      "false",
    ]);
    expect(screen.getByRole("status").textContent).toBe("Pick 2 or more values to tune");
    fireEvent.click(off);
    expect(tried()).toBeUndefined();
    fireEvent.click(on);
    expect(tried()).toEqual({ robust: [false, true] });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("morphs segmented and 5+ enum controls with 0 selected by default and stores once 2 are chosen", () => {
    show({ ...MODE, control: "segmented" } as ParamSpec);
    start();
    const box = (name: string) => screen.getByRole("checkbox", { name });
    expect(box("interp").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe("Pick 2 or more values to tune");
    expect(tried()).toBeUndefined();
    fireEvent.click(box("interp"));
    expect(tried()).toBeUndefined();
    fireEvent.click(box("mirror"));
    expect(tried()).toEqual({ mode: ["interp", "mirror"] });
    fireEvent.click(box("interp"));
    expect(tried()).toBeUndefined();
    expect(box("mirror").getAttribute("aria-checked")).toBe("true");
  });

  const DEGREE = spec({
    param_id: "poly_order",
    label_key: "blocks.preprocess.baseline.params.poly_order",
    type: "int",
    default: 2,
    min: 1,
    max: 20,
  });
  it("turns a stepper into number chips and one box for other numbers, not a second way to type them", () => {
    show(DEGREE);
    start();
    expect(document.querySelector('[data-tune-morph="stepper"]')).not.toBeNull();
    expect(tried()).toBeUndefined();
    fireEvent.click(screen.getByRole("checkbox", { name: "1" }));
    expect(tried()).toBeUndefined();
    fireEvent.click(screen.getByRole("checkbox", { name: "3" }));
    expect(tried()).toEqual({ poly_order: [1, 3] });
    expect(screen.queryByRole("textbox", { name: "From" })).toBeNull();

    enter("Add a value", "9");
    expect(tried()).toEqual({ poly_order: [1, 3, 9] });
    expect(screen.getByRole("checkbox", { name: "9" }).getAttribute("aria-checked")).toBe("true");
    enter("Add a value", "50");
    expect(screen.getByRole("alert").textContent).not.toBe("");
    expect(tried()).toEqual({ poly_order: [1, 3, 9] });
  });

  it("shows a stored range of a stepper as chips", () => {
    show(DEGREE);
    act(() => {
      state().setTryParam("nd_1", "poly_order", { from: 2, to: 8, step: 3 });
    });
    const on = screen
      .getAllByRole("checkbox")
      .filter((chip) => chip.getAttribute("aria-checked") === "true")
      .map((chip) => chip.textContent);
    expect(on).toEqual(["2", "5", "8"]);
  });

  it("gives a dragged range a step of about ten values, and one undo step for the whole drag", () => {
    show(spec({ param_id: "threshold", type: "float", min: 0, max: 100, label_key: "blocks.preprocess.despike.params.threshold" })); // prettier-ignore
    start();
    const thumb = screen.getByRole("slider", { name: "To" });
    for (let i = 0; i < 5; i++) fireEvent.keyDown(thumb, { key: "ArrowLeft" });
    fireEvent.keyUp(thumb, { key: "ArrowLeft" });
    const range = tried()?.["threshold"] as { from: number; to: number; step: number };
    expect((range.to - range.from) / range.step).toBeLessThanOrEqual(10);
    expect(undoSteps()).toBe(1);
  });

  const LAM = spec({ param_id: "lam", type: "float", min: 1e-8, max: undefined, label_key: "x" });
  const text = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name }).value;

  it("leaves the other end of a range by factors where it is, while one end is dragged", () => {
    show(LAM);
    start();
    const from = screen.getByRole("slider", { name: "From" });
    const to = screen.getByRole("slider", { name: "To" });
    const end = to.getAttribute("aria-valuetext");
    for (let i = 0; i < 7; i++) fireEvent.keyDown(from, { key: "ArrowRight" });
    expect(to.getAttribute("aria-valuetext")).toBe(end);
    expect(tried()?.["lam"]).toEqual([1e7, 1e8, 1e9]); // one press, one power of ten
    enter("From", "50");
    // 50, 500, … do not end at 10⁹, which is still what "To" says.
    expect(to.getAttribute("aria-valuetext")).toBe(end);
    expect(tried()?.["lam"]).toHaveLength(8);
    expect(text("Factor (×)")).toBe("10");
  });

  it("shows no range while none is set", () => {
    show(LAM);
    start();
    const filled = () => document.querySelectorAll("[data-slider] .bg-primary").length;
    expect(filled()).toBe(0);
    fireEvent.keyDown(screen.getByRole("slider", { name: "From" }), { key: "ArrowRight" });
    expect(filled()).toBeGreaterThan(0);
  });

  const again = () => {
    fireEvent.click(screen.getByRole("button", { name: "Use one value" }));
    start();
  };
  it("keeps one tick, half a range and a first value when it is closed and opened again", () => {
    show({ ...MODE, control: "segmented" } as ParamSpec);
    start();
    fireEvent.click(screen.getByRole("checkbox", { name: "mirror" }));
    again();
    const mirror = screen.getByRole("checkbox", { name: "mirror" });
    expect(mirror.getAttribute("aria-checked")).toBe("true");
    cleanup();

    show(WINDOW);
    start();
    enter("From", "7");
    again();
    expect(text("From")).toBe("7");
    cleanup();

    show(ALPHA);
    start();
    fireEvent.click(screen.getByRole("button", { name: "Custom values" }));
    enter("Add a value", "3");
    expect(tried()).toBeUndefined();
    again();
    expect(screen.getByRole("button", { name: "Remove 3" })).toBeDefined();
    enter("Add a value", "4");
    expect(tried()).toEqual({ alpha: [3, 4] });
  });
});

describe("GroupSettingsEditor", () => {
  const LABELS = {
    allow_skip: "Steps may be left out",
    scaling_last: "Scaling comes last",
    allow_none: "Using none is an option",
  };
  const show = (group: ExecGroup) => {
    usePipeline.setState({ execGroups: [group] });
    usePipeline.temporal.getState().clear();
    const onChanged = vi.fn();
    render(<GroupSettingsEditor groupId="grp_1" labels={LABELS} onChanged={onChanged} />);
    return onChanged;
  };
  const checked = () =>
    screen.queryAllByRole<HTMLInputElement>("checkbox").map((box) => box.checked);

  it("shows the defaults of the file for a Best of, and changes one in one undo step", () => {
    const onChanged = show({ group_id: "grp_1", kind: "best_of", members: ["nd_1"] });
    expect(checked()).toEqual([true, true]);
    fireEvent.click(screen.getByLabelText(LABELS.scaling_last));
    expect(state().execGroups[0]).toMatchObject({ scaling_last: false, members: ["nd_1"] });
    expect(state().execGroups[0]).not.toHaveProperty("allow_none");
    expect([undoSteps(), onChanged.mock.calls.length]).toEqual([1, 1]);
  });

  it("offers only what the kind of the group has", () => {
    show({ group_id: "grp_1", kind: "one_of", members: ["nd_1"] });
    expect(checked()).toEqual([false]);
    fireEvent.click(screen.getByLabelText(LABELS.allow_none));
    expect(state().execGroups[0]).toMatchObject({ allow_none: true });
    cleanup();
    show({ group_id: "grp_1", kind: "all_of", members: ["nd_1"] });
    expect(checked()).toEqual([]);
  });
});
