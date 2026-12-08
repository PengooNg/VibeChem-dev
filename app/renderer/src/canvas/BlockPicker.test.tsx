// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/BlockPicker.test.tsx — the block picker of quick insert and the palette.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";

import { BlockPicker } from "./BlockPicker";

const block = (blockId: string, blockClass: string): BlockSummary => ({
  block_id: blockId,
  block_class: blockClass,
  title_key: `blocks.${blockId}.title`,
  tooltip_key: `blocks.${blockId}.tip`,
  search_key: `blocks.${blockId}.search`,
  icon: "glyph",
  fitted: false,
  cost: "light",
  tier: "P0",
  version: "1.0.0",
  inputs: [],
  outputs: [],
});
const BLOCKS = [block("model.pls", "model"), block("preprocess.snv", "preprocess")];

// jsdom lacks what cmdk measures and scrolls with.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
Element.prototype.scrollIntoView = () => undefined;

afterEach(cleanup);

function renderPicker(commands: { id: string; label: string; run: () => void }[] = []) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(
    <BlockPicker
      label="Add block"
      blocks={BLOCKS}
      commands={commands}
      onPick={onPick}
      onClose={onClose}
      style={{}}
    />,
  );
  return { onPick, onClose, input: screen.getByRole("combobox") };
}

describe("BlockPicker", () => {
  it("searches like the library and adds the block chosen with Enter", () => {
    const { onPick, onClose, input } = renderPicker();
    expect(document.activeElement).toBe(input);
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(input, { target: { value: "pls" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["PLS regression"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("model.pls");
    expect(onClose).toHaveBeenCalled();
  });

  it("runs a command and closes on Esc or a press outside", () => {
    const run = vi.fn();
    const { onClose, input } = renderPicker([{ id: "fit", label: "Fit all blocks", run }]);
    fireEvent.change(input, { target: { value: "fit" } });
    fireEvent.click(screen.getByRole("option", { name: "Fit all blocks" }));
    expect(run).toHaveBeenCalledOnce();
    onClose.mockClear();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
