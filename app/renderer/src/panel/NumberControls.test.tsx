// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/NumberControls.test.tsx — the white pill of a segmented control stands under the
// chosen segment.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SegmentedControl } from "./NumberControls";
import type { EnumParam } from "./paramUi";

const param: EnumParam = {
  param_id: "strategy",
  label_key: "blocks.data.impute.params.strategy",
  tooltip_key: "blocks.data.impute.params.strategy.tip",
  advanced: false,
  type: "enum",
  default: "mean",
  choices: ["mean", "median", "most_frequent", "constant"],
  control: "segmented",
};

function Host() {
  const [value, setValue] = useState<unknown>("mean");
  return <SegmentedControl labelId="l" param={param} value={value} onCommit={setValue} />;
}

/** Each segment is 60 px wide, and wider after a resize. */
let width = 60;
let resized: () => void = () => undefined;

/** The layout jsdom does not do: segments side by side, after the 2 px padding of the track. */
function leftInTrack(el: HTMLElement): number {
  return 2 + screen.getAllByRole("radio").indexOf(el) * width;
}
const positioned = (el: Element) => /(^|\s)(relative|absolute)(\s|$)/.test(el.className);

beforeEach(() => {
  width = 60;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
  // As in the browser: from the nearest positioned parent, which has to be the track.
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    let parent = this.parentElement;
    while (parent !== null && !positioned(parent)) parent = parent.parentElement;
    return parent?.getAttribute("role") === "radiogroup" ? leftInTrack(this) : 0;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pillAt = () => screen.getByTestId("segmented-pill").style.transform;
const radios = () => screen.getAllByRole("radio");

describe("the pill of a SegmentedControl", () => {
  it("moves to every segment that is clicked", () => {
    render(<Host />);
    expect(pillAt()).toBe("translateX(0px)");
    for (const index of [1, 2, 3, 0]) {
      fireEvent.click(radios()[index] as HTMLElement);
      expect(pillAt()).toBe(`translateX(${String(index * 60)}px)`);
    }
  });

  it("moves with the keys and with the size of the segments", () => {
    render(<Host />);
    fireEvent.keyDown(radios()[0] as HTMLElement, { key: "ArrowRight" });
    expect(pillAt()).toBe("translateX(60px)");
    fireEvent.keyDown(radios()[1] as HTMLElement, { key: "End" });
    expect(pillAt()).toBe("translateX(180px)");
    width = 75;
    act(() => {
      resized();
    });
    expect(pillAt()).toBe("translateX(225px)");
    expect(screen.getByTestId("segmented-pill").style.width).toBe("75px");
  });
});
