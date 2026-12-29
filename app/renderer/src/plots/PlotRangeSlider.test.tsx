// SPDX-License-Identifier: GPL-3.0-or-later
// The range slider: keyboard, pointer, reversed axis and lock (Stage 8.1).
import "@/i18n";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlotRangeSlider } from "./PlotRangeSlider";
import { fitWindow, moveEdge, panWindow } from "./rangeWindow";

const onChange = vi.fn();

function Slider(props: Partial<ComponentProps<typeof PlotRangeSlider>>) {
  const [value, setValue] = useState<readonly [number, number]>([20, 60]);
  return (
    <PlotRangeSlider
      min={0}
      max={100}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      label="Wavelength (nm)"
      {...props}
    />
  );
}
const part = (name: RegExp) => screen.getByRole("slider", { name });
const last = () => (onChange.mock.lastCall?.[0] as number[]).map((value) => Math.round(value));

beforeEach(() => {
  onChange.mockReset();
  Element.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 32),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PlotRangeSlider", () => {
  it("moves the edges and the window with the arrow keys", () => {
    render(<Slider />);
    const low = part(/^Lowest/);
    expect(low.getAttribute("aria-valuenow")).toBe("20");
    fireEvent.keyDown(low, { key: "ArrowRight" });
    expect(last()).toEqual([21, 60]);
    fireEvent.keyDown(low, { key: "ArrowLeft", shiftKey: true });
    expect(last()).toEqual([11, 60]);
    fireEvent.keyDown(part(/^Highest/), { key: "End" });
    expect(last()).toEqual([11, 100]);
    fireEvent.keyDown(part(/^Highest/), { key: "PageDown" });
    fireEvent.keyDown(part(/^Move/), { key: "Home" });
    expect(last()).toEqual([0, 79]);
    onChange.mockReset();
    fireEvent.keyDown(low, { key: "q" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("follows the pointer: an edge resizes, the window moves, the strip jumps", () => {
    render(<Slider />);
    fireEvent.pointerDown(part(/^Highest/), { clientX: 120, button: 0 });
    fireEvent.pointerMove(part(/^Highest/), { clientX: 160 });
    expect(last()).toEqual([20, 80]);
    fireEvent.pointerUp(part(/^Highest/));
    onChange.mockReset();
    fireEvent.pointerMove(part(/^Highest/), { clientX: 180 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerDown(part(/^Move/), { clientX: 100, button: 0 });
    fireEvent.pointerMove(part(/^Move/), { clientX: 400 });
    expect(last()).toEqual([40, 100]);
    fireEvent.pointerUp(part(/^Move/));
    const strip = part(/^Move/).parentElement as HTMLElement;
    fireEvent.pointerDown(strip, { clientX: 20, button: 0 });
    expect(last()).toEqual([0, 60]);
  });

  it("goes on from a press beside the window, and lets go when the pointer is lost", () => {
    render(<Slider />);
    const strip = part(/^Move/).parentElement as HTMLElement;
    fireEvent.pointerDown(strip, { clientX: 160, button: 0 });
    expect(last()).toEqual([60, 100]);
    fireEvent.pointerMove(strip, { clientX: 140 });
    expect(last()).toEqual([50, 90]);
    fireEvent.lostPointerCapture(strip);
    onChange.mockReset();
    fireEvent.pointerMove(strip, { clientX: 20 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("glides after a press beside the window, and follows a drag and the plot at once", async () => {
    render(<Slider />);
    const strip = part(/^Move/).parentElement as HTMLElement;
    const low = () => Number(strip.style.getPropertyValue("--low"));
    fireEvent.pointerDown(strip, { clientX: 160, button: 0 });
    expect(low()).toBeLessThan(0.6);
    await waitFor(() => {
      expect(low()).toBe(0.6);
    });
    fireEvent.pointerMove(strip, { clientX: 140 });
    expect(low()).toBeCloseTo(0.5);
    fireEvent.pointerUp(strip);
    fireEvent.keyDown(part(/^Move/), { key: "Home" });
    expect(low()).toBe(0);
  });

  it("moves with the picture on a reversed axis", () => {
    render(<Slider inverted />);
    fireEvent.keyDown(part(/^Lowest/), { key: "ArrowRight" });
    expect(last()).toEqual([19, 60]);
    fireEvent.pointerDown(part(/^Move/), { clientX: 100, button: 0 });
    fireEvent.pointerMove(part(/^Move/), { clientX: 120 });
    expect(last()).toEqual([9, 50]);
  });

  it("does nothing while the view is locked", () => {
    render(<Slider disabled />);
    const low = part(/^Lowest/);
    expect(low.getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(low, { key: "ArrowRight" });
    fireEvent.pointerDown(low, { clientX: 10, button: 0 });
    fireEvent.pointerMove(low, { clientX: 50 });
    fireEvent.pointerDown(low.parentElement as HTMLElement, { clientX: 150, button: 0 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("draws the overview, and nothing for an axis without a width", () => {
    const { container, rerender } = render(<Slider overview={{ x: [0, 50, 100], y: [0, 1, 0] }} />);
    expect(container.querySelector("path")?.getAttribute("d")).toBe(
      "M0.0 21.0L200.0 3.0L400.0 21.0",
    );
    rerender(<Slider min={5} max={5} />);
    expect(screen.queryByRole("slider")).toBeNull();
  });
});

describe("rangeWindow", () => {
  const track = { min: 0, max: 100, minSpan: 5 };
  it("keeps the window on the track and never narrower than allowed", () => {
    expect(fitWindow(track, [-20, 30])).toEqual([0, 50]);
    expect(fitWindow(track, [-50, 500])).toEqual([0, 100]);
    expect(moveEdge(track, [20, 60], "low", 90)).toEqual([55, 60]);
    expect(moveEdge(track, [20, 60], "high", 0)).toEqual([20, 25]);
    expect(panWindow(track, [20, 60], 90)).toEqual([60, 100]);
  });
});
