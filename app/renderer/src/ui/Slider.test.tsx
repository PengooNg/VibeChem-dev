// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Slider.test.tsx — the filled share of a slider, and the two thumbs of a range.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RangeSlider, Slider } from "./Slider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const noop = () => undefined;

describe("Slider", () => {
  it("is a native range that knows how far it is filled, within its ends", () => {
    const at = (value: number) => {
      cleanup();
      render(<Slider min={10} max={20} value={value} onChange={noop} aria-label="Width" />);
      return screen.getByRole<HTMLInputElement>("slider").style.getPropertyValue("--at");
    };
    expect([at(10), at(15), at(20), at(99)]).toEqual(["0", "0.5", "1", "1"]);
    expect(screen.getByRole<HTMLInputElement>("slider").type).toBe("range");
  });
});

describe("RangeSlider", () => {
  const onMove = vi.fn();
  function Host({ start }: { start: { from: number; to: number } }) {
    const [ends, setEnds] = useState(start);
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
      />
    );
  }
  const thumb = (name: string) => screen.getByRole("slider", { name });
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
});
