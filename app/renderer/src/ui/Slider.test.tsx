// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Slider.test.tsx — the two looks of a slider, how its thumb moves, the two thumbs of
// a range, and − and +.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RangeSlider, Slider, StepperRow } from "./Slider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete document.documentElement.dataset["motion"];
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
  Reflect.deleteProperty(window, "matchMedia");
});

const noop = () => undefined;
const boxOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-slider]") as HTMLElement;
const drawn = (container: HTMLElement, name = "--at") =>
  Number(boxOf(container).style.getPropertyValue(name));

describe("Slider", () => {
  const input = () => screen.getByRole<HTMLInputElement>("slider");
  const slider = (value: number, more: Partial<ComponentProps<typeof Slider>> = {}) => (
    <Slider min={0} max={100} value={value} onChange={noop} aria-label="Width" {...more} />
  );

  it("is a native range that knows how far it is filled, within its ends", () => {
    const at = (value: number) => {
      cleanup();
      return drawn(render(slider(value, { min: 10, max: 20 })).container);
    };
    expect([at(10), at(15), at(20), at(99)]).toEqual([0, 0.5, 1, 1]);
    expect(input().type).toBe("range");
  });

  it("is a capsule by default, and a diamond over a scale as a ruler", () => {
    const { container, rerender } = render(slider(50));
    const thumb = () => container.querySelector("[data-variant]");
    expect(thumb()?.getAttribute("data-variant")).toBe("capsule");
    expect(thumb()?.className).toContain("h-4 w-1.5"); // 6 × 16 px
    expect(thumb()?.className).toContain("shadow-(--thumb-shadow)");
    expect(thumb()?.className).not.toContain("shadow-[0_0_0_2px_var(--surface)]");
    expect(screen.queryByTestId("slider-scale")).toBeNull();
    rerender(slider(50, { variant: "ruler" }));
    expect(thumb()?.getAttribute("data-variant")).toBe("ruler");
    expect(thumb()?.className).toContain("size-2.5 rotate-45");
    expect(screen.getByTestId("slider-scale")).toBeTruthy();
    expect(input().className).toContain("[&::-webkit-slider-thumb]:h-8"); // 32 px to hit
  });

  // The browser ignores a press on the native thumb, which jsdom has none of: what is checked is that
  // the thumb hides nothing beside the drawn one, and that its way ends where the drawn line does.
  it("leaves the track beside the thumb free, so a press at the right end is the highest value", () => {
    const { container } = render(slider(98));
    const classes = input().className;
    const px = (pattern: RegExp) => Number(pattern.exec(classes)?.[1]);
    const thumb = px(/slider-thumb\]:w-([\d.]+)/) * 4;
    const padding = px(/(?:^| )px-\[(\d+)px\]/);
    expect(thumb).toBe(6); // the drawn capsule
    expect(padding + thumb / 2).toBe(16);
    expect(container.querySelector(".inset-x-4")).not.toBeNull(); // the 16 px of the drawn line
    expect(classes).toContain("size-full"); // and the 16 px outside it are still the slider
  });

  it("gives the highest value for a drag to the right end", () => {
    const onChange = vi.fn();
    render(slider(98, { onChange: (event) => onChange(Number(event.target.value)) }));
    fireEvent.pointerDown(input(), { buttons: 1 });
    fireEvent.pointerMove(input(), { buttons: 1 });
    fireEvent.change(input(), { target: { value: "120" } }); // past the end
    expect(onChange).toHaveBeenLastCalledWith(100);
  });

  it("draws falling values from the right, and lets the browser turn ← and → with them", () => {
    const { container } = render(slider(25, { descending: true }));
    expect(input().dir).toBe("rtl");
    const thumb = container.querySelector("[data-variant]")?.parentElement;
    expect(thumb?.style.left).toBe("calc((1 - var(--at)) * 100%)");
  });

  it("glides to a value it is given, without passing it", async () => {
    const { container, rerender } = render(slider(0));
    const style = vi.spyOn(boxOf(container).style, "setProperty");
    rerender(slider(80));
    expect(drawn(container)).toBe(0);
    await waitFor(() => {
      expect(drawn(container)).toBe(0.8);
    });
    // The first is React's own, which the glide takes back before anything is painted.
    const way = style.mock.calls.map(([, value]) => Number(value)).slice(1);
    expect(way.length).toBeGreaterThan(3);
    expect(Math.max(...way)).toBeLessThanOrEqual(0.8);
    expect(way).toEqual([...way].sort((a, b) => a - b));
  });

  it("pulses its thumb on a glide only", () => {
    const pulse = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, "animate", { value: pulse, configurable: true });
    const { rerender } = render(slider(0));
    fireEvent.keyDown(input(), { key: "ArrowRight" });
    rerender(slider(10));
    fireEvent.keyUp(input(), { key: "ArrowRight" });
    expect(pulse).not.toHaveBeenCalled();
    rerender(slider(20));
    expect(pulse).toHaveBeenCalledOnce();
  });

  it("is under the pointer during a drag, while the press before it may glide", () => {
    const { container, rerender } = render(slider(0));
    fireEvent.pointerDown(input(), { buttons: 1 });
    rerender(slider(50));
    expect(drawn(container)).toBe(0);
    fireEvent.pointerMove(input(), { buttons: 1 });
    rerender(slider(60));
    expect(drawn(container)).toBe(0.6);
    // After a lost release a new value glides again.
    fireEvent.lostPointerCapture(input());
    rerender(slider(10));
    expect(drawn(container)).toBe(0.6);
  });

  it("leaves a glide on the way for a drag, and stays where that puts it", async () => {
    const { container, rerender } = render(slider(0));
    rerender(slider(100));
    await waitFor(() => {
      expect(drawn(container)).toBeGreaterThan(0.1);
    });
    expect(drawn(container)).toBeLessThan(1);
    await new Promise((done) => setTimeout(done, 5)); // between two frames
    fireEvent.pointerMove(input(), { buttons: 1 });
    rerender(slider(30));
    expect(drawn(container)).toBe(0.3);
  });

  it("does not move by animation on a key", () => {
    const { container, rerender } = render(slider(0));
    fireEvent.keyDown(input(), { key: "End" });
    rerender(slider(100));
    expect(drawn(container)).toBe(1);
  });

  it("does not move by animation with reduced motion, of the app or of the system", () => {
    const { container, rerender } = render(slider(0));
    document.documentElement.dataset["motion"] = "reduced";
    rerender(slider(50));
    expect(drawn(container)).toBe(0.5);
    delete document.documentElement.dataset["motion"];
    Object.defineProperty(window, "matchMedia", {
      value: (query: string) => ({ matches: query.includes("reduced-motion: reduce") }),
      configurable: true,
    });
    rerender(slider(90));
    expect(drawn(container)).toBe(0.9);
  });
});

describe("StepperRow", () => {
  const onStep = vi.fn();
  const row = (more: Partial<ComponentProps<typeof StepperRow>> = {}) => (
    <StepperRow ends={["400", "4000"]} atMin={false} atMax={false} onStep={onStep} {...more}>
      <span />
    </StepperRow>
  );
  const names = () => screen.getAllByRole("button").map((b) => b.ariaLabel);
  beforeEach(() => {
    onStep.mockReset();
  });

  it("names what it changes", () => {
    const { rerender } = render(row({ label: "Width" }));
    expect(names()).toEqual(["Decrease Width", "Increase Width"]);
    rerender(row());
    expect(names()).toEqual(["Decrease", "Increase"]);
  });

  it("does nothing at an end, but keeps the button and the focus on it", () => {
    const { rerender } = render(row());
    const [less, more] = screen.getAllByRole<HTMLButtonElement>("button");
    more?.focus();
    rerender(row({ atMax: true }));
    expect(document.activeElement).toBe(more);
    expect([more?.disabled, more?.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    fireEvent.click(more as HTMLElement);
    expect(onStep).not.toHaveBeenCalled();
    fireEvent.click(less as HTMLElement);
    expect(onStep.mock.calls).toEqual([[-1]]);
  });

  it("has + on the left for falling values: each button is at the end it goes to", () => {
    const { container } = render(row({ label: "Position", descending: true, atMin: true }));
    expect(names()).toEqual(["Increase Position", "Decrease Position"]);
    expect(container.querySelector("[data-slider-ends]")?.textContent).toBe("4000400");
    const [left, right] = screen.getAllByRole("button");
    expect(right?.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(left as HTMLElement);
    expect(onStep.mock.calls).toEqual([[1]]);
  });

  it("repeats continuously while held, stops at bounds, and calls onStepEnd once", () => {
    vi.useFakeTimers();
    try {
      const onStepEnd = vi.fn();
      const { rerender } = render(row({ onStepEnd }));
      const [, more] = screen.getAllByRole("button");

      fireEvent.pointerDown(more as HTMLElement, { button: 0 });
      expect(onStep.mock.calls).toEqual([[1]]);
      act(() => {
        vi.advanceTimersByTime(380 + 110);
      });
      expect(onStep).toHaveBeenCalledTimes(3);
      expect(onStepEnd).not.toHaveBeenCalled();

      // Reaching max stops the hold immediately and commits once.
      rerender(row({ atMax: true, onStepEnd }));
      expect(onStepEnd).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(onStep).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("RangeSlider", () => {
  const onMove = vi.fn();
  let set: (ends: { from: number; to: number }) => void = noop;
  function Host({
    start,
    ...more
  }: { start: { from: number; to: number } } & Partial<ComponentProps<typeof RangeSlider>>) {
    const [ends, setEnds] = useState(start);
    set = setEnds;
    return (
      <RangeSlider
        min={0}
        max={100}
        {...ends}
        labels={{ from: "From", to: "To" }}
        valueText={String}
        onMove={(end, value) => {
          onMove(end, value);
          setEnds((now) => ({ ...now, [end]: value }));
        }}
        {...more}
      />
    );
  }
  const thumb = (name: string) => screen.getByRole("slider", { name });
  const track = () => thumb("From").parentElement as HTMLElement;
  const now = () => ["From", "To"].map((name) => Number(thumb(name).getAttribute("aria-valuenow")));

  beforeEach(() => {
    onMove.mockReset();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 100, 32),
    );
  });

  it("does not jump when a thumb is taken beside its middle, and gives it the focus", () => {
    render(<Host start={{ from: 20, to: 80 }} />);
    fireEvent.pointerDown(thumb("From"), { clientX: 24, button: 0 });
    expect(onMove).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(thumb("From"));
    fireEvent.pointerMove(thumb("From"), { clientX: 34 });
    expect(now()).toEqual([30, 80]);
    fireEvent.pointerUp(thumb("From"));
    fireEvent.pointerMove(thumb("From"), { clientX: 60 });
    expect(now()).toEqual([30, 80]);
  });

  it.each(["capsule", "ruler"] as const)(
    "reaches the highest value on a press right of the thumb, at or past the end (%s)",
    (variant) => {
      // 5 px right of its drawn thumb, inside its 32 px; at the end; in the room beside the track.
      for (const [to, x, moved] of [
        [80, 92, 92],
        [80, 100, 100],
        [97, 100, 100],
        [97, 112, 100],
      ] as const) {
        cleanup();
        const { container } = render(<Host start={{ from: 20, to }} variant={variant} />);
        const target = x > 100 ? boxOf(container) : thumb("To");
        fireEvent.pointerDown(target, { clientX: x, button: 0 });
        expect(now()).toEqual([20, moved]);
      }
      cleanup();
      const { container } = render(<Host start={{ from: 3, to: 80 }} variant={variant} />);
      fireEvent.pointerDown(boxOf(container), { clientX: -12, button: 0 });
      expect(now()).toEqual([0, 80]);
    },
  );

  it("reaches both ends by a drag, wherever the thumb was taken", () => {
    for (const grip of [-3, 0, 5]) {
      cleanup();
      render(<Host start={{ from: 20, to: 80 }} />);
      fireEvent.pointerDown(thumb("To"), { clientX: 83 + grip, button: 0 });
      expect(now()).toEqual([20, 80]); // taken where it is
      fireEvent.pointerMove(thumb("To"), { clientX: 110 });
      expect(now()).toEqual([20, 100]);
      fireEvent.pointerUp(thumb("To"));
      fireEvent.pointerDown(thumb("From"), { clientX: 17 + grip, button: 0 });
      fireEvent.pointerMove(thumb("From"), { clientX: -10 });
      expect(now()).toEqual([0, 100]);
      fireEvent.pointerUp(thumb("From"));
    }
  });

  it("takes the thumb in the direction of the pull when both lie in one place", () => {
    for (const [x, moved] of [
      [70, [70, 100]],
      [100, [100, 100]],
    ] as const) {
      cleanup();
      render(<Host start={{ from: 100, to: 100 }} />);
      fireEvent.pointerDown(thumb("To"), { clientX: 100, button: 0 });
      fireEvent.pointerMove(thumb("To"), { clientX: x });
      expect(now()).toEqual(moved);
    }
    cleanup();
    render(<Host start={{ from: 0, to: 0 }} />);
    fireEvent.pointerDown(thumb("From"), { clientX: 0, button: 0 });
    fireEvent.pointerMove(thumb("From"), { clientX: 40 });
    expect(now()).toEqual([0, 40]);
  });

  it("answers a press exactly midway with the thumb used last", () => {
    render(<Host start={{ from: 20, to: 80 }} />);
    fireEvent.pointerDown(track(), { clientX: 50, button: 0 });
    expect(now()).toEqual([50, 80]);
    fireEvent.pointerMove(track(), { clientX: 55 }); // and it is held
    expect(now()).toEqual([55, 80]);
    fireEvent.pointerUp(track());
    act(() => {
      set({ from: 20, to: 80 });
    });
    fireEvent.keyDown(thumb("To"), { key: "ArrowRight" });
    fireEvent.keyDown(thumb("To"), { key: "ArrowLeft" });
    fireEvent.pointerDown(track(), { clientX: 50, button: 0 });
    expect(now()).toEqual([20, 50]);
  });

  it("lets go of a thumb when the pointer is lost without a release", () => {
    render(<Host start={{ from: 20, to: 80 }} />);
    fireEvent.pointerDown(thumb("From"), { clientX: 20, button: 0 });
    expect(thumb("From").dataset["dragging"]).toBe("");
    fireEvent.lostPointerCapture(track());
    expect(thumb("From").dataset["dragging"]).toBeUndefined();
    fireEvent.pointerMove(track(), { clientX: 60 });
    expect(now()).toEqual([20, 80]);
  });

  it("moves with the arrow, page and end keys, and never crosses", () => {
    render(<Host start={{ from: 20, to: 50 }} />);
    fireEvent.keyDown(thumb("From"), { key: "ArrowUp" });
    fireEvent.keyDown(thumb("From"), { key: "PageUp" });
    expect(now()).toEqual([31, 50]);
    fireEvent.keyDown(thumb("From"), { key: "End" });
    expect(now()).toEqual([50, 50]);
    fireEvent.keyDown(thumb("To"), { key: "Home" });
    expect(now()).toEqual([50, 50]);
  });

  it("goes with the picture on ← and →, and with falling values on ↑ and ↓", () => {
    // Place 0 is 4000 cm⁻¹, place 100 is 0.
    const valueText = (at: number) => `${String(4000 - 40 * at)} cm⁻¹`;
    render(<Host start={{ from: 20, to: 60 }} descending valueText={valueText} />);
    const text = () => thumb("From").getAttribute("aria-valuetext");
    fireEvent.keyDown(thumb("From"), { key: "ArrowRight" });
    expect([now()[0], text()]).toEqual([21, "3160 cm⁻¹"]);
    fireEvent.keyDown(thumb("From"), { key: "ArrowUp" });
    expect([now()[0], text()]).toEqual([20, "3200 cm⁻¹"]);
    fireEvent.keyDown(thumb("From"), { key: "PageDown" });
    expect(text()).toBe("2800 cm⁻¹");
    fireEvent.keyDown(thumb("From"), { key: "Home" });
    expect(text()).toBe("4000 cm⁻¹");
  });

  it("brackets the range with its capsules, and centres its diamonds on the ends", () => {
    const { container, rerender } = render(<Host start={{ from: 50, to: 50 }} />);
    const classes = () => ["From", "To"].map((name) => thumb(name).className.split(" "));
    const [from, to] = classes();
    expect(from).toEqual(expect.arrayContaining(["-translate-x-full", "justify-end", "size-8"]));
    expect(to).toEqual(expect.arrayContaining(["justify-start", "size-8"]));
    expect(to?.some((name) => name.startsWith("-translate-x"))).toBe(false);
    rerender(<Host start={{ from: 50, to: 50 }} variant="ruler" />);
    expect(boxOf(container).dataset["slider"]).toBe("ruler");
    for (const names of classes()) expect(names).toContain("-translate-x-1/2");
  });

  it("glides after a press on the track, and follows a drag and a key at once", async () => {
    const { container } = render(<Host start={{ from: 20, to: 80 }} />);
    fireEvent.pointerDown(track(), { clientX: 40, button: 0 });
    expect(now()).toEqual([40, 80]);
    expect(drawn(container, "--from")).toBe(0.2);
    await waitFor(() => {
      expect(drawn(container, "--from")).toBe(0.4);
    });
    fireEvent.pointerMove(track(), { clientX: 10 });
    expect(drawn(container, "--from")).toBe(0.1);
    fireEvent.pointerUp(track());
    fireEvent.keyDown(thumb("To"), { key: "End" });
    expect(drawn(container, "--to")).toBe(1);
  });
});
