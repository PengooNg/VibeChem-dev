// SPDX-License-Identifier: GPL-3.0-or-later
// Block widget (UI_GUIDE.md §2.3, §6.1): what each zoom level shows and the state ring.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BlockWidget, type BlockWidgetProps, type RunState, type Zoom } from "./BlockWidget";

const PLS: Omit<BlockWidgetProps, "zoom"> = {
  glyph: "model.pls",
  titleKey: "blocks.model.pls.title",
  summary: "LV=8 · SIMPLS",
  state: "done",
  fitted: true,
  inputs: [{ name: "spectra", type: "Spectra" }],
  outputs: [
    { name: "predictions", type: "Table" },
    { name: "model", type: "Model" },
  ],
  sparkline: [1, 3, 2, 5],
};

function shown(zoom: Zoom) {
  const { unmount } = render(<BlockWidget {...PLS} zoom={zoom} />);
  const result = {
    title: screen.queryByText("PLS regression") !== null,
    summary: screen.queryByText("LV=8 · SIMPLS") !== null,
    portNames: screen.queryByText("predictions") !== null,
    state: screen.queryByRole("img", { name: "Done" }) !== null,
    ports: document.querySelectorAll("[data-port]").length,
  };
  unmount();
  return result;
}

describe("BlockWidget semantic zoom", () => {
  it("far (Chip circle) = glyph + state ring", () => {
    expect(shown("far")).toEqual({
      title: false,
      summary: false,
      portNames: false,
      state: true,
      ports: 3,
    });
  });
  it("middle (Chip pill) adds the title", () => {
    expect(shown("middle")).toEqual({
      title: true,
      summary: false,
      portNames: false,
      state: true,
      ports: 3,
    });
  });
  it("near (Stripe) adds summary and port names", () => {
    expect(shown("near")).toEqual({
      title: true,
      summary: true,
      portNames: true,
      state: true,
      ports: 3,
    });
  });
});

describe("BlockWidget state ring", () => {
  afterEach(cleanup);
  const LABELS: Record<RunState, string> = {
    idle: "Not run yet",
    queued: "Queued",
    running: "Running",
    done: "Done",
    stale: "Out of date",
    error: "Error",
  };
  it.each(Object.entries(LABELS))("%s: the ring carries the state's name", (state, label) => {
    render(<BlockWidget {...PLS} state={state as RunState} progress={0.5} zoom="middle" />);
    const ring = screen.getByRole("img", { name: label });
    expect(ring.parentElement?.dataset.state).toBe(state);
    expect(ring.children).toHaveLength(0); // no control inside the img (R107 (c))
    expect(screen.getByRole("img", { name: /Fitted step/ })).toBeDefined();
  });

  // UI_GUIDE.md §2.3 (A+B, 2026-12-06): [stroke class, dashed, ring spins] of every ring circle.
  const GREY = "text-state-ring";
  it.each<[RunState, [string, boolean, boolean][]]>([
    ["idle", [[GREY, false, false]]], // the ring is drawn on every block
    ["idle", [[GREY, false, false]]],
    ["queued", [[GREY, true, true]]],
    [
      "running",
      [
        [GREY, false, false],
        ["text-primary", true, false],
      ],
    ],
    ["done", [[GREY, false, false]]],
    ["stale", [[GREY, true, false]]], // ready to run: ring with a gap
    ["error", []], // no ring: the blocked sign takes its place
  ])("%s draws its ring, never filled", (state, rings) => {
    render(<BlockWidget {...PLS} state={state} progress={0.5} zoom="middle" />);
    const circles = [...document.querySelectorAll("[data-state] > svg:not([width]) circle")];
    expect(
      circles.map((c) => [
        c.getAttribute("class"),
        c.getAttribute("style")?.includes("stroke-dasharray") === true ||
          c.hasAttribute("stroke-dasharray"),
        c.closest("svg")?.getAttribute("class")?.includes("ring-spin") === true,
      ]),
    ).toEqual(rings);
    expect(circles.every((c) => c.getAttribute("fill") === "none")).toBe(true);
  });

  it("error draws one thin red blocked sign over the symbol", () => {
    render(<BlockWidget {...PLS} state="error" zoom="middle" />);
    expect(document.querySelectorAll("[data-state] > svg[width] .text-state-error")).toHaveLength(
      2,
    );
  });

  it("colours the node border by state; a warning keeps the done border and adds a mark", () => {
    const border = (state: RunState, warning = false, selected = false) => {
      render(
        <BlockWidget {...PLS} state={state} warning={warning} selected={selected} zoom="middle" />,
      );
      const { style } = screen.getByTestId("block-widget");
      const result = [
        style.borderColor,
        style.boxShadow !== "",
        screen.queryByRole("img", { name: "Check this result" }) !== null,
      ];
      cleanup();
      return result;
    };
    expect(border("idle")).toEqual(["var(--node-border)", false, false]);
    expect(border("done")).toEqual(["var(--node-border-done)", false, false]);
    expect(border("done", true)).toEqual(["var(--node-border-done)", false, true]);
    expect(border("stale")).toEqual(["var(--node-border)", false, false]);
    expect(border("idle", false, true)).toEqual(["var(--node-border-selected)", true, false]);
    expect(border("error")).toEqual(["var(--state-error)", false, false]);
  });

  it("far zoom shows the circle border only when selected", () => {
    render(<BlockWidget {...PLS} zoom="far" />);
    expect(screen.getByTestId("block-widget").style.borderColor).toBe("transparent");
  });

  it("ports keep their centres on the border line and shrink by the square root of the zoom", () => {
    render(<BlockWidget {...PLS} zoom="far" scale={0.25} />);
    const [first] = [...document.querySelectorAll<HTMLElement>("[data-port=in]")];
    expect(first?.style.transform).toBe("scale(2)"); // 10 px * 1/√0.25 * 0.25 = 5 px on screen
    expect(first?.parentElement?.style.top).toBe("50%");
  });

  it("draws the slot on every port shape", () => {
    render(
      <BlockWidget
        {...PLS}
        zoom="near"
        portSlot={(port, side) => <i data-testid={`${side}:${port.name}`} />}
      />,
    );
    for (const id of ["in:spectra", "out:predictions", "out:model"]) {
      expect(screen.getByTestId(id).closest("[data-port]")).not.toBeNull();
    }
  });

  it("ring run control triggers on click without bubbling selection, and ignores >3 px drags", () => {
    const onTrigger = vi.fn();
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <BlockWidget
          {...PLS}
          zoom="near"
          runControl={{ action: "run", label: "Run PLS regression · ~40 s", onTrigger }}
        />
      </div>,
    );
    const btn = screen.getByRole("button", { name: "Run PLS regression · ~40 s" });

    // >3 px drag must NOT fire onTrigger
    fireEvent.pointerDown(btn, { clientX: 10, clientY: 10 });
    fireEvent.click(btn, { clientX: 20, clientY: 10 });
    expect(onTrigger).not.toHaveBeenCalled();

    // <=3 px click fires onTrigger and stops propagation (does not select node)
    onParentClick.mockClear();
    fireEvent.pointerDown(btn, { clientX: 10, clientY: 10 });
    fireEvent.click(btn, { clientX: 11, clientY: 11 });
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});

describe("BlockWidget peek sparkline (T6.10b)", () => {
  it("carries its kind's accessible name, or stays decorative without one", () => {
    render(<BlockWidget {...PLS} zoom="near" sparklineLabel="Explained variance sparkline" />);
    const spark = screen.getByRole("img", { name: "Explained variance sparkline" });
    expect(spark.tagName.toLowerCase()).toBe("svg");
    expect(spark.getAttribute("aria-label")).toBe("Explained variance sparkline");
    cleanup();
    render(<BlockWidget {...PLS} zoom="near" />);
    expect(screen.queryByRole("img", { name: /sparkline/ })).toBeNull();
    expect(document.querySelector("svg[aria-hidden='true']")).not.toBeNull();
  });
});
