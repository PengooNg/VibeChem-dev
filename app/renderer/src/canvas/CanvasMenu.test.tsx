// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasMenu.test.tsx — the canvas context menu shares the command registry
// with the keyboard shortcuts and the menu bar, and keeps its per-block callback for a block that
// is not selected.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerCommandHandler } from "@/state/commands";
import { type PipelineNode, usePipeline } from "@/state/pipeline";

import { CanvasMenu } from "./CanvasMenu";

const node = (id: string, selected: boolean): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId: "preprocess.snv" },
  selected,
});

const stops: (() => void)[] = [];

function show(selected: boolean, more: Partial<ComponentProps<typeof CanvasMenu>> = {}) {
  usePipeline.setState({
    nodes: [node("snv", selected)],
    edges: [],
    execGroups: [],
    groups: [],
    frames: [],
    annotations: [],
  });
  render(
    <CanvasMenu
      isDrawn={(id) => id === "snv"}
      groupMenu={() => null}
      onEditLinks={vi.fn()}
      onDisconnect={vi.fn()}
      autoRunFor={() => null}
      onSetAutoRun={vi.fn()}
      onRename={vi.fn()}
      onSettings={vi.fn()}
      onDuplicate={vi.fn()}
      onDelete={vi.fn()}
      onAddBlock={vi.fn()}
      onFit={vi.fn()}
      onAutoLayout={vi.fn()}
      isEmpty={false}
      {...more}
    >
      <div className="react-flow__node" data-id="snv">
        snv
      </div>
      <div className="react-flow__pane">pane</div>
    </CanvasMenu>,
  );
}

beforeEach(() => {
  usePipeline.setState({
    nodes: [],
    edges: [],
    execGroups: [],
    groups: [],
    frames: [],
    annotations: [],
  });
});

afterEach(() => {
  cleanup();
  for (const stop of stops.splice(0)) stop();
});

describe("CanvasMenu through the command registry", () => {
  it("uses the canonical Rename block command for a selected block", () => {
    const canonical = vi.fn();
    const fallback = vi.fn();
    stops.push(registerCommandHandler("block.rename", canonical));
    show(true, { onRename: fallback });
    fireEvent.contextMenu(screen.getByText("snv"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename block" }));
    expect(canonical).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("falls back to the target callback when the block is not selected", () => {
    const canonical = vi.fn();
    const fallback = vi.fn();
    stops.push(registerCommandHandler("block.rename", canonical));
    show(false, { onRename: fallback });
    fireEvent.contextMenu(screen.getByText("snv"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename block" }));
    expect(canonical).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledWith("snv");
  });

  it("routes Duplicate, Delete and Fit through their commands when available", () => {
    const duplicate = vi.fn();
    const remove = vi.fn();
    const fit = vi.fn();
    stops.push(
      registerCommandHandler("edit.duplicate", duplicate),
      registerCommandHandler("edit.delete", remove),
      registerCommandHandler("view.fit", fit),
    );
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();
    const onFit = vi.fn();
    show(true, { onDuplicate, onDelete, onFit });

    fireEvent.contextMenu(screen.getByText("snv"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(duplicate).toHaveBeenCalledOnce();
    expect(onDuplicate).not.toHaveBeenCalled();

    fireEvent.contextMenu(screen.getByText("snv"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(remove).toHaveBeenCalledOnce();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.contextMenu(screen.getByText("pane"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Fit all blocks in view" }));
    expect(fit).toHaveBeenCalledOnce();
    expect(onFit).not.toHaveBeenCalled();
  });

  it("keeps the canvas callback when no command can run now", () => {
    const onFit = vi.fn();
    show(true, { onFit });
    fireEvent.contextMenu(screen.getByText("pane"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Fit all blocks in view" }));
    expect(onFit).toHaveBeenCalledOnce();
  });
});
