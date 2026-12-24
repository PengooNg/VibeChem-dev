// SPDX-License-Identifier: GPL-3.0-or-later
// "Try several" and the settings of an executable group, on the real pipeline store.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import type { ParamSpec } from "@/inspector/schema";
import { type ExecGroup, usePipeline } from "@/state/pipeline";

import { GroupSettingsEditor } from "./GroupSettingsEditor";
import { canTry, formatTry, parseTry } from "./tryValues";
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
const tried = () => state().nodes[0]?.data.tryParams;
const undoSteps = () => usePipeline.temporal.getState().pastStates.length;

beforeEach(() => {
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
afterEach(cleanup);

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
    ["9..5", "constraint"],
    ["5..9 step 0", "constraint"],
    ["5", "constraint"], // one value compares nothing
  ])("refuses %s (%s)", (text, reason) => {
    expect(parseTry(text, WINDOW, VALUES)).toMatchObject({ error: { reason } });
  });

  it("refuses millions of values without writing them out", () => {
    const started = performance.now();
    expect(parseTry("0..10 step 1e-12", ALPHA, VALUES)).toMatchObject({
      error: { reason: "constraint" },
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

  it("is for numbers and choices only", () => {
    expect([WINDOW, ALPHA, MODE].every(canTry)).toBe(true);
    expect(canTry(spec({ type: "string" }))).toBe(false);
    expect(canTry(spec({ type: "wavelength_ranges" }))).toBe(false);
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
  const type = (text: string) => {
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: text } });
    fireEvent.blur(field);
    return field;
  };

  it("stores the values in one undo step, and empty text stops trying", () => {
    const onChanged = show(WINDOW);
    type("5..15 step 2");
    expect(tried()).toEqual({ window: { from: 5, to: 15, step: 2 } });
    expect(undoSteps()).toBe(1);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(screen.getByText("6 options")).toBeDefined();
    type("5..15 step 2"); // the same again is no change
    expect(undoSteps()).toBe(1);
    type("");
    expect(tried()).toBeUndefined();
    expect(undoSteps()).toBe(2);
  });

  it("keeps wrong text on screen, says why, and stores nothing", () => {
    show(WINDOW);
    const field = type("5, 6");
    expect(screen.getByRole("alert").textContent).toBe("Value must be an odd integer.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect((field as HTMLInputElement).value).toBe("5, 6");
    expect(tried()).toBeUndefined();
    fireEvent.keyDown(field, { key: "Escape" });
    expect((field as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stores ticked choices once there are two", () => {
    show(MODE);
    const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
    tick("mirror");
    expect(tried()).toBeUndefined();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "mirror" }).checked).toBe(true);
    tick("interp");
    expect(tried()).toEqual({ mode: ["interp", "mirror"] });
    tick("mirror");
    expect(tried()).toBeUndefined();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "interp" }).checked).toBe(true);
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
