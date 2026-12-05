// SPDX-License-Identifier: GPL-3.0-or-later
// Block widget (UI_GUIDE.md §2.3, §6.1): what each zoom level shows and the state ring.
import "@/i18n";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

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
    expect(ring.dataset.state).toBe(state);
    expect(screen.getByRole("img", { name: /Fitted step/ })).toBeDefined();
  });

  // Quan, 2026-12-05 (UI_GUIDE.md §2.3): [stroke class, dashed, pulsing] of every drawn circle.
  const GREY = "text-state-ring";
  it.each<[RunState, boolean, [string, boolean, boolean][]]>([
    ["idle", false, []],
    ["idle", true, [[GREY, false, false]]],
    ["queued", false, [[GREY, false, true]]],
    [
      "running",
      true,
      [
        [GREY, false, false],
        ["text-focus", true, false],
      ],
    ],
    ["done", true, [[GREY, false, false]]],
    ["stale", true, [["text-state-error", true, false]]],
    ["error", true, [["text-state-error", false, false]]],
  ])("%s (linked: %s) draws its ring, never filled", (state, linked, rings) => {
    render(<BlockWidget {...PLS} state={state} linked={linked} progress={0.5} zoom="middle" />);
    const circles = [...document.querySelectorAll("[data-state] > svg circle")];
    expect(
      circles.map((c) => [
        c.getAttribute("class")?.split(" ")[0],
        c.hasAttribute("stroke-dasharray"),
        c.getAttribute("class")?.includes("animate-pulse"),
      ]),
    ).toEqual(rings);
    expect(circles.every((c) => c.getAttribute("fill") === "none")).toBe(true);
  });

  it("colours the module border by state; a warning keeps the normal one and adds a mark", () => {
    const border = (state: RunState, warning = false) => {
      render(<BlockWidget {...PLS} state={state} warning={warning} zoom="middle" />);
      const { style } = screen.getByTestId("block-widget");
      const result = [
        style.getPropertyValue("--node-border"),
        style.borderStyle,
        screen.queryByRole("img", { name: "Check this result" }) !== null,
      ];
      cleanup();
      return result;
    };
    expect(border("idle")).toEqual(["var(--border)", "solid", false]);
    expect(border("done")).toEqual(["var(--state-ring-done)", "solid", false]);
    expect(border("done", true)).toEqual(["var(--border)", "solid", true]);
    expect(border("stale")).toEqual(["var(--state-error)", "dashed", false]);
    expect(border("error")).toEqual(["var(--state-error)", "solid", false]);
  });

  it("a warning rings an idle block even when it is not linked", () => {
    render(<BlockWidget {...PLS} state="idle" warning zoom="far" />);
    expect(document.querySelectorAll("[data-state] > svg circle")).toHaveLength(1);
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
});
