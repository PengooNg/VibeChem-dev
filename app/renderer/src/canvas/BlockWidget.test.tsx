// SPDX-License-Identifier: GPL-3.0-or-later
// Semantic zoom of the block widget (UI_GUIDE.md §6.1): what each zoom level shows, per variant.
import "@/i18n";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BlockWidget, type BlockWidgetProps, type WidgetVariant, type Zoom } from "./BlockWidget";

const PLS: Omit<BlockWidgetProps, "zoom" | "variant"> = {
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

const VARIANTS: WidgetVariant[] = ["stripe", "tile", "chip"];

function shown(zoom: Zoom, variant: WidgetVariant) {
  const { unmount } = render(<BlockWidget {...PLS} zoom={zoom} variant={variant} />);
  const result = {
    title: screen.queryByText("PLS regression") !== null,
    summary: screen.queryByText("LV=8 · SIMPLS") !== null,
    portNames: screen.queryByText("predictions") !== null,
    state: screen.queryByRole("img", { name: "Done" }) !== null,
  };
  unmount();
  return result;
}

describe("BlockWidget semantic zoom", () => {
  it.each(VARIANTS)("%s: far = glyph + state only", (v) => {
    expect(shown("far", v)).toEqual({
      title: false,
      summary: false,
      portNames: false,
      state: true,
    });
  });
  it.each(VARIANTS)("%s: middle adds the title", (v) => {
    expect(shown("middle", v)).toEqual({
      title: true,
      summary: false,
      portNames: false,
      state: true,
    });
  });
  it.each(VARIANTS)("%s: near adds summary and port names", (v) => {
    expect(shown("near", v)).toEqual({ title: true, summary: true, portNames: true, state: true });
  });

  it("labels the fit marker and the state for assistive tech", () => {
    render(<BlockWidget {...PLS} state="stale" zoom="middle" variant="stripe" />);
    expect(screen.getByRole("img", { name: /Fitted step/ })).toBeDefined();
    expect(screen.getByRole("img", { name: "Out of date" })).toBeDefined();
  });
});
