// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/CuratedControls.test.tsx — the four curated controls: what they preview,
// what they commit, and the keyboard.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render as mount, screen } from "@testing-library/react";
import { type ComponentProps, type ReactElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CuratedField } from "./CuratedControls";
import { NumberRow, SegmentedControl } from "./NumberControls";
import {
  controlOf,
  type EnumParam,
  type NumberParam,
  numberScale,
  parseNumber,
  snapNumber,
  splitParams,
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

/** The number controls ask for the datasets of the project. */
const render = (ui: ReactElement) =>
  mount(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    ),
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

describe("parseNumber", () => {
  it.each([
    ["0,5", 0.5],
    ["1301,5", 1301.5],
    [",5", 0.5],
    ["-0,25", -0.25],
    ["\u22120,25", -0.25],
    ["1,5e3", 1500],
    ["1,3000", 1.3],
    // Three figures, but no group of thousands starts with 0 or has four figures before it.
    ["0,300", 0.3],
    ["1301,500", 1301.5],
    // As before.
    [" 1.5 ", 1.5],
    ["1.300", 1.3],
    ["1e-3", 0.001],
    ["-7", -7],
  ])("reads %s as %d", (text, value) => {
    expect(parseNumber(text)).toBe(value);
  });

  it.each(["1,300", "-12,500", "999,999", "1,300e2", "1,300.5", "1.300,5", "1,300,000"])(
    "does not guess what %s means",
    (text) => {
      expect(parseNumber(text)).toBeNull();
    },
  );

  it.each(["", " ", ",", "1,", "1, 5", "0,5,", "a,5", "1,5e", "Infinity"])(
    "takes %j for no number",
    (text) => {
      expect(parseNumber(text)).toBeNull();
    },
  );
});

describe("curation metadata", () => {
  it("ignores a hint that does not fit the type and enforces 4-choice segmented cap", () => {
    expect(controlOf(windowParam)).toBe("slider");
    // Two to four choices stand side by side whatever the hint says.
    expect(controlOf({ ...deriv, control: "slider" })).toBe("segmented");
    expect(controlOf({ ...deriv, control: null })).toBe("segmented");
    expect(controlOf({ ...deriv, choices: [1, 2, 3, 4] })).toBe("segmented");
    expect(controlOf({ ...deriv, choices: [1, 2, 3, 4, 5] })).toBeNull();
    expect(controlOf({ ...windowParam, control: null })).toBeNull();
  });

  it("puts essential settings first, else the ones that are not advanced", () => {
    const [a, b] = [windowParam, { ...deriv, advanced: true }];
    expect(splitParams([a, b])).toEqual({ main: [a], more: [b] });
    const essential = { ...b, essential: true };
    expect(splitParams([a, essential])).toEqual({ main: [essential], more: [a] });
  });
});

describe("NumberRow", () => {
  function Host(props: Partial<ComponentProps<typeof NumberRow>>) {
    const [value, setValue] = useState<unknown>(15);
    return (
      <NumberRow
        nodeId={null}
        param={windowParam}
        value={value}
        onPreview={onPreview}
        onReset={vi.fn()}
        onCommit={(next) => {
          onCommit(next);
          setValue(next);
        }}
        {...props}
      />
    );
  }
  const slider = () => screen.getByRole<HTMLInputElement>("slider");
  const field = () => screen.getByRole<HTMLInputElement>("textbox");
  const readout = () => screen.getByTitle("Click to type a value");
  const openField = () => {
    fireEvent.click(readout());
    return field();
  };
  const decrease = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: "Decrease Smoothing window" });
  const increase = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: "Increase Smoothing window" });
  const ended = () => [decrease(), increase()].map((b) => b.getAttribute("aria-disabled"));

  it("previews every value while dragging, shows it in the readout, and commits once on release", () => {
    render(<Host />);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: "21" } });
    fireEvent.change(slider(), { target: { value: "31" } });
    expect(onPreview.mock.calls).toEqual([[21], [31]]);
    expect(readout().textContent).toBe("31");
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

  it("opens the value to type, snaps it on Enter or blur, and returns to the readout", () => {
    render(<Host />);
    const input = openField();
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "20" } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit.mock.calls).toEqual([[21]]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(readout().textContent).toBe("21");
    const again = openField();
    fireEvent.change(again, { target: { value: "999" } });
    fireEvent.blur(again);
    expect(onCommit).toHaveBeenLastCalledWith(101);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(slider().value).toBe("99"); // the end of the usual values
  });

  it("bounces invalid text cleanly back on blur and cancels on Esc returning focus to readout", () => {
    render(<Host />);
    const input = openField();
    fireEvent.change(input, { target: { value: "abc" } });
    expect(field().getAttribute("aria-invalid")).toBe("true");
    // Blur with invalid text bounces cleanly back to the previous valid value and closes.
    fireEvent.blur(input);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(readout().textContent).toBe("15");
    expect(onCommit).not.toHaveBeenCalled();

    // Esc cancels edit, prevents panel close, and returns focus to the readout button.
    const again = openField();
    fireEvent.change(again, { target: { value: "99" } });
    expect(fireEvent.keyDown(again, { key: "Escape" })).toBe(false); // default prevented
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(readout().textContent).toBe("15");
    expect(document.activeElement).toBe(readout());

    // Untouched Enter or blur closes editing cleanly without committing.
    const untouched = openField();
    fireEvent.keyDown(untouched, { key: "Enter" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(readout());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("turns choices that are too long for one line of the panel into a dropdown", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(370);
    const show = (choices: (string | number)[]) =>
      render(
        <CuratedField
          nodeId={null}
          param={{ ...deriv, label_key: "x.choice", choices, default: choices[0] ?? "" }}
          value={choices[0]}
          allValues={{}}
          engineErrors={[]}
          engineWarnings={[]}
          spectrum={null}
          onPreview={onPreview}
          onCommit={onCommit}
          onReset={vi.fn()}
        />,
      );
    show([0, 1, 2]);
    expect(screen.getByRole("radiogroup")).toBeTruthy();
    cleanup();
    const long = ["Transmittance to absorbance", "Absorbance to transmittance", "Reflectance"];
    show(long);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
    expect(onCommit).toHaveBeenLastCalledWith(long[1]);
    width.mockRestore();
  });

  it.each([
    ["action", ["impute", "remove_rows", "remove_columns", "error"]],
    ["strategy", ["mean", "median", "most_frequent", "constant"]],
  ])("does not cut off the four choices of data.impute.%s", (id, choices) => {
    const param: EnumParam = {
      ...base(id, "data.impute"),
      type: "enum",
      default: choices[0] ?? "",
      choices,
      control: "segmented",
    };
    const shownIn = (room: number) => {
      const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(room);
      render(
        <CuratedField
          nodeId={null}
          param={param}
          value={choices[0]}
          allValues={{}}
          engineErrors={[]}
          engineWarnings={[]}
          spectrum={null}
          onPreview={onPreview}
          onCommit={onCommit}
          onReset={vi.fn()}
        />,
      );
      const inOneLine = screen.queryByRole("radiogroup") !== null;
      cleanup();
      width.mockRestore();
      return inOneLine;
    };
    // The names of its choices, 12 px semibold, are about 7 px a letter, and each has 24 px of padding.
    expect(shownIn(370)).toBe(false);
    expect(shownIn(600)).toBe(true);
  });

  it("renders a compact IntegerStepper for small discrete integers with click-to-type and no slider", () => {
    const polyOrder: NumberParam = {
      ...base("poly_order", "preprocess.baseline"),
      type: "int",
      default: 2,
      min: 1,
      max: 10,
      control: "segmented",
    };
    render(<Host param={polyOrder} value={2} />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByTestId("integer-stepper")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^(?!In|De).+ 2$/ })).toBeTruthy(); // its name says the value
    fireEvent.click(screen.getByRole("button", { name: /^Increase / }));
    expect(onCommit).toHaveBeenLastCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: /^Decrease / }));
    expect(onCommit).toHaveBeenLastCalledWith(2);
    // Click-to-type inside IntegerStepper
    fireEvent.click(readout());
    fireEvent.change(field(), { target: { value: "5" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith(5);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("names both controls after the setting and shows the ends of the slider", () => {
    render(<Host param={{ ...windowParam, max: null }} />);
    const label = document.querySelector("[data-param-id] label");
    expect(slider().getAttribute("aria-labelledby")).toBe(label?.id);
    expect(document.querySelector("[data-slider-ends]")?.textContent).toBe("599");
  });

  it("slides over the usual values without an upper bound, but takes a typed one beyond", () => {
    render(<Host param={{ ...windowParam, max: null }} />);
    expect([slider().min, slider().max, slider().step]).toEqual(["5", "99", "2"]);
    const input = openField();
    fireEvent.change(input, { target: { value: "151" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(151);
    expect(slider().value).toBe("99");
  });

  it("slides a smoothing weight by factors", () => {
    const lam: NumberParam = { ...base("lam"), type: "float", default: 1e6, min: 1e-8 };
    render(<Host param={lam} value={1e6} />);
    expect([slider().min, slider().max, slider().value]).toEqual(["0", "9", "6"]);
    expect(readout().textContent).toBe("1e6");
    fireEvent.change(slider(), { target: { value: "9" } });
    expect(onPreview).toHaveBeenLastCalledWith(1e9);
    expect(readout().textContent).toBe("1e9");
    fireEvent.change(slider(), { target: { value: "4.1" } });
    expect(onPreview).toHaveBeenLastCalledWith(13000);
  });

  it("steps a linear slider with the minus and plus buttons, stopping at the ends", () => {
    render(<Host />);
    expect(ended()).toEqual(["false", "false"]);
    fireEvent.click(increase());
    expect(onCommit).toHaveBeenLastCalledWith(17);
    fireEvent.click(decrease());
    expect(onCommit).toHaveBeenLastCalledWith(15);
    cleanup();
    onCommit.mockClear();
    render(<Host value={5} />);
    expect(ended()).toEqual(["true", "false"]);
    fireEvent.click(decrease());
    cleanup();
    render(<Host value={99} />);
    expect(ended()).toEqual(["false", "true"]);
    fireEvent.click(increase());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("keeps the focus on a stepper that reaches the end", () => {
    function Stepped() {
      const [value, setValue] = useState(97);
      return <Host value={value} onCommit={setValue} />;
    }
    render(<Stepped />);
    increase().focus();
    fireEvent.click(increase());
    expect(slider().value).toBe("99");
    expect(ended()).toEqual(["false", "true"]);
    expect(increase().disabled).toBe(false); // a browser takes the focus from a disabled button
    expect(document.activeElement).toBe(increase());
  });

  it("commits a drag whose release was lost", () => {
    render(<Host />);
    fireEvent.change(slider(), { target: { value: "21" } });
    fireEvent.lostPointerCapture(slider());
    fireEvent.blur(slider());
    expect(onCommit.mock.calls).toEqual([[21]]);
  });

  it("takes a decimal comma and refuses ambiguous thousands grouping by bouncing back on blur", () => {
    const float: NumberParam = { ...base("x"), type: "float", default: 2, min: 0, max: 5000 };
    render(<Host param={float} value={2} />);
    fireEvent.change(openField(), { target: { value: "1301,5" } });
    fireEvent.blur(field());
    expect(onCommit.mock.calls).toEqual([[1301.5]]);
    fireEvent.change(openField(), { target: { value: "1,300" } });
    expect(field().getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(field());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(readout().textContent).toBe("2");
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it("steps a logarithmic slider by one track step", () => {
    const lam: NumberParam = { ...base("lam"), type: "float", default: 1e6, min: 1e-8 };
    render(<Host param={lam} value={1e6} />);
    fireEvent.click(screen.getByRole("button", { name: /^Increase / }));
    expect(onCommit).toHaveBeenLastCalledWith(1_300_000);
  });

  it("has only the number field when no range is known, and shows the unit", () => {
    render(<Host param={{ ...windowParam, param_id: "offset", max: null, unit: "cm-1" }} />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.queryByTitle("Click to type a value")).toBeNull();
    expect(screen.getByText("cm⁻¹")).toBeTruthy();
  });

  it("says what the data cannot give before the run does", () => {
    const lv: NumberParam = { ...base("n_components", "model.pls"), type: "int", default: 20 };
    render(<Host param={{ ...lv, min: 1 }} value={20} facts={{ samples: 15, points: 700 }} />);
    expect(slider().max).toBe("14");
    expect(screen.getByRole("status").textContent).toBe("This data allows at most 14.");
  });

  it("shows widths in the unit of the data", () => {
    const width: NumberParam = {
      ...base("width", "preprocess.despike"),
      type: "float",
      default: 5,
      min: 0,
      unit: "axis units",
    };
    const facts = { unit: "cm-1", axis: [400, 4000], step: 4 } as const;
    render(<Host param={width} value={4} facts={facts} />);
    expect(readout().textContent).toContain("cm⁻¹");
    expect(screen.getByRole("status").textContent).toContain("4 cm⁻¹ apart");
    expect([slider().min, slider().max, slider().step]).toEqual(["5", "100", "5"]);
  });

  it("draws a seed from 0 to 100 without a slider, and still accepts a higher typed seed", () => {
    const seed: NumberParam = { ...base("seed", "split.random"), type: "int", default: 0, min: 0 };
    function SeedHost() {
      const [value, setValue] = useState<unknown>(0);
      return (
        <NumberRow
          nodeId={null}
          param={seed}
          value={value}
          onReset={vi.fn()}
          onCommit={(next) => {
            onCommit(next);
            setValue(next);
          }}
        />
      );
    }
    render(<SeedHost />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    vi.spyOn(crypto, "getRandomValues").mockReturnValue(new Uint32Array([4_000_123]) as never);
    fireEvent.click(screen.getByRole("button", { name: "New random numbers" }));
    expect(onCommit.mock.calls).toEqual([[18]]);
    vi.spyOn(crypto, "getRandomValues").mockReturnValue(new Uint32Array([100]) as never);
    fireEvent.click(screen.getByRole("button", { name: "New random numbers" }));
    expect(onCommit).toHaveBeenLastCalledWith(100);
    fireEvent.change(field(), { target: { value: "2026" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith(2026);
    expect(field().value).toBe("2026");
  });

  it("drops what was typed when the value changes from outside", () => {
    const { rerender } = render(<Host value={15} />);
    openField();
    fireEvent.change(field(), { target: { value: "ab" } });
    rerender(<Host value={9} />);
    expect(field().value).toBe("9");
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

  it("offers S3 single-row segments with fading dividers adjacent to the active choice", () => {
    const order: NumberParam = { ...base("polyorder"), type: "int", default: 2, min: 0 };
    expect(controlOf({ ...order, control: "segmented" })).toBe("stepper");
    expect(controlOf({ ...order, param_id: "other", control: "segmented" })).toBeNull();
    const derivInt: NumberParam = { ...base("deriv"), type: "int", default: 0, min: 0 };
    expect(controlOf({ ...derivInt, control: "segmented" })).toBe("segmented");
    render(<SegmentedControl labelId="l" param={derivInt} value={0} onCommit={onCommit} />);
    const group = screen.getByRole("radiogroup");
    expect(group.dataset["segmented"]).toBe("s3");
    expect(group.className).toContain("flex-nowrap");
    expect(radios().map((r) => r.textContent)).toEqual(["0", "1", "2"]);
    expect(chosen()).toBe(0);
    // Divider 0 (between 0 and 1) is hidden because 0 is active; divider 1 (between 1 and 2) is visible.
    const dividers = [...group.querySelectorAll<HTMLElement>("[data-segment-divider]")];
    expect(dividers.map((d) => d.dataset["hidden"])).toEqual(["true", "false"]);
    fireEvent.click(radios()[2] as HTMLElement);
    expect(onCommit.mock.calls).toEqual([[2]]);
    cleanup();
    // Active middle segment hides BOTH adjacent dividers.
    render(<SegmentedControl labelId="l" param={derivInt} value={1} onCommit={onCommit} />);
    const midDividers = [
      ...screen.getByRole("radiogroup").querySelectorAll<HTMLElement>("[data-segment-divider]"),
    ];
    expect(midDividers.map((d) => d.dataset["hidden"])).toEqual(["true", "true"]);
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

describe("CuratedField", () => {
  it("names the control, says what is wrong once, and has no per-field reset", () => {
    const onReset = vi.fn();
    render(
      <CuratedField
        nodeId={null}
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
        onPreview={onPreview}
        onCommit={onCommit}
        onReset={onReset}
      />,
    );
    expect(screen.getAllByRole("alert").map((e) => e.textContent)).toEqual([
      "Enter an odd number, for example 11.",
    ]);
    const slider = screen.getByRole("slider");
    const name = slider.getAttribute("aria-labelledby") ?? "";
    expect(document.getElementById(name)?.textContent).not.toBe("");
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
    expect(onReset).not.toHaveBeenCalled();
  });

  it("shows in a tip what a setting does, its default, bounds and rules", () => {
    const show = (value: number) => (
      <CuratedField
        nodeId={null}
        param={{ ...windowParam, unit: "points" }}
        value={value}
        allValues={{ window: value }}
        engineErrors={[]}
        engineWarnings={[]}
        spectrum={null}
        onPreview={onPreview}
        onCommit={onCommit}
        onReset={vi.fn()}
      />
    );
    render(show(15));
    const help = screen.getByRole("button", { name: "About Smoothing window" });
    expect(help.getAttribute("aria-expanded")).toBe("false");
    expect(help.hasAttribute("aria-controls")).toBe(false);
    expect(help.className.split(" ")).toContain("size-8"); // 32 px to hit (C1)
    expect(help.previousElementSibling?.tagName).toBe("LABEL");
    expect(help.querySelector("svg")?.getAttribute("width")).toBe("14");
    expect(screen.queryByText(/remove more noise/)).toBeNull();
    fireEvent.click(help);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    const body = document.getElementById(help.getAttribute("aria-controls") ?? "");
    expect(body?.textContent).toMatch(/remove more noise/);
    // Over the page, not in the row: nothing below the name moves.
    expect(body?.getAttribute("role")).toBe("tooltip");
    expect(help.closest("[data-param-id]")?.contains(body)).toBe(false);
    expect(document.getElementById(help.getAttribute("aria-describedby") ?? "")).toBe(
      body?.firstElementChild,
    );
    const facts = [...(body?.querySelectorAll("[data-fact]") ?? [])].map((f) => f.textContent);
    expect(facts).toEqual([
      "Default:15\u2009points",
      "Allowed:5 \u2013 101",
      "Unit:points",
      "Rule:Odd numbers only.",
    ]);
    // Esc is for the hint first, then for the panel.
    expect(fireEvent.keyDown(help, { key: "Escape" })).toBe(false);
    expect(help.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/remove more noise/)).toBeNull();
    expect(fireEvent.keyDown(help, { key: "Escape" })).toBe(true);
    fireEvent.click(help);
    fireEvent.click(help);
    expect(screen.queryByText(/remove more noise/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
  });
});
