// SPDX-License-Identifier: GPL-3.0-or-later
// Selection bar and block menu actions: group kinds, Validation for models, Rename block, and the
// middle truncation of long names.
import "@/i18n";

import * as Tooltip from "@radix-ui/react-tooltip";
import { ReactFlowProvider } from "@xyflow/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";
import { usePipeline, type PipelineNode } from "@/state/pipeline";

import { CanvasMenu } from "./CanvasMenu";
import { renameBlock, useRenameBlock } from "./renameBlock";
import { RenameBlockDialog } from "./RenameBlockDialog";
import { addValidation, canValidate, membersOf } from "./selectionActions";
import { SelectionBar } from "./SelectionBar";
import { truncateMiddle } from "./truncateMiddle";

const BLOCKS = vi.hoisted(() => {
  const port = (port_id: string, port_type: string, multiple = false) => ({
    port_id,
    port_type,
    required: true,
    multiple,
  });
  const block = (block_id: string, inputs: unknown[], outputs: unknown[]) => ({
    block_id,
    block_class: block_id.split(".")[0],
    title_key: `blocks.${block_id}.title`,
    inputs,
    outputs,
  });
  return [
    block("preprocess.snv", [port("spectra", "Spectra")], [port("spectra", "Spectra")]),
    block(
      "model.pls",
      [{ ...port("spectra", "Spectra"), requires: ["y"] }],
      [port("model", "Model")],
    ),
    block("validate.validation", [port("model", "Model", true)], [port("results", "Results")]),
  ];
}) as unknown as BlockSummary[];

vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: BLOCKS }) }));

const node = (id: string, blockId: string, x: number, selected = true): PipelineNode => ({
  id,
  type: "library",
  position: { x, y: 0 },
  data: { blockId },
  selected,
});

beforeEach(() => {
  usePipeline.setState({ nodes: [], edges: [], execGroups: [], next: 10 });
  usePipeline.temporal.getState().clear();
  useRenameBlock.setState({ id: null });
});
afterEach(cleanup);

describe("membersOf", () => {
  const steps = [node("a", "preprocess.snv", 0), node("b", "preprocess.snv", 200)];
  const models = [node("c", "model.pls", 400), node("d", "model.pls", 600)];

  it("counts the blocks a new group of each kind would take", () => {
    expect(membersOf("best_of", steps, [])).toBe(2);
    expect(membersOf("best_of", models, [])).toBe(0);
    expect(membersOf("one_of", models, [])).toBe(2);
    expect(membersOf("all_of", [...steps, ...models], [])).toBe(2);
  });

  it("leaves out blocks that already stand in a group", () => {
    const groups = [{ group_id: "g", kind: "all_of" as const, members: ["a"] }];
    expect(membersOf("best_of", steps, groups)).toBe(1);
  });
});

describe("addValidation", () => {
  it("wires every selected model into one new Validation block, as one undo entry", () => {
    usePipeline.setState({
      nodes: [node("a", "model.pls", 0), node("b", "model.pls", 300)],
    });
    usePipeline.temporal.getState().clear();
    const id = addValidation(BLOCKS, [{ source: "Model", target: "Model" }] as never);
    const { nodes, edges } = usePipeline.getState();
    expect(nodes.find((n) => n.id === id)?.data.blockId).toBe("validate.validation");
    expect(edges.map((e) => [e.source, e.target, e.targetHandle])).toEqual([
      ["a", id, "model"],
      ["b", id, "model"],
    ]);
    expect(nodes.filter((n) => n.selected === true).map((n) => n.id)).toEqual([id]);
    usePipeline.temporal.getState().undo();
    expect(usePipeline.getState().nodes).toHaveLength(2);
    expect(usePipeline.getState().edges).toEqual([]);
  });

  it("is not offered without a selected model", () => {
    usePipeline.setState({ nodes: [node("a", "preprocess.snv", 0)] });
    expect(canValidate(usePipeline.getState().nodes, BLOCKS)).toBe(false);
    expect(addValidation(BLOCKS, [])).toBeNull();
    expect(usePipeline.getState().nodes).toHaveLength(1);
  });
});

describe("SelectionBar group menu", () => {
  it("offers the group kinds that fit, and the plain group", async () => {
    const onExecGroup = vi.fn();
    const onValidate = vi.fn();
    render(
      <ReactFlowProvider>
        <Tooltip.Provider>
          <SelectionBar
            bounds={{ x: 0, y: 0, width: 10, height: 10 }}
            count={2}
            canGroup
            onGroup={vi.fn()}
            canExecGroup={(kind) => kind === "one_of"}
            onExecGroup={onExecGroup}
            onValidate={onValidate}
            onFrame={vi.fn()}
            onArrange={vi.fn()}
            onDuplicate={vi.fn()}
            onDelete={vi.fn()}
          />
        </Tooltip.Provider>
      </ReactFlowProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Validation" }));
    expect(onValidate).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole("button", { name: "Groups" }), { key: "Enter" });
    await screen.findByRole("menu");
    const item = (name: string | RegExp) => screen.getByRole("menuitem", { name });
    expect(item("Best of").getAttribute("aria-disabled")).toBe("true");
    expect(item("All of").getAttribute("aria-disabled")).toBe("true");
    expect(item(/^Plain group/)).toBeDefined();
    fireEvent.click(item("One of"));
    expect(onExecGroup).toHaveBeenCalledWith("one_of");
  });
});

describe("Rename block", () => {
  const label = () => usePipeline.getState().nodes[0]?.data.label ?? null;

  it("keeps a name as one undo entry; blank brings the usual one back", () => {
    usePipeline.setState({ nodes: [node("a", "preprocess.snv", 0)] });
    usePipeline.temporal.getState().clear();
    renameBlock("a", "  Honey SNV ");
    expect(label()).toBe("Honey SNV");
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    renameBlock("a", "Honey SNV"); // unchanged: no entry
    renameBlock("gone", "x");
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    renameBlock("a", "   ");
    expect(label()).toBeNull();
    usePipeline.temporal.getState().undo();
    expect(label()).toBe("Honey SNV");
  });

  it("takes the name from its dialog", () => {
    usePipeline.setState({ nodes: [node("a", "preprocess.snv", 0)] });
    useRenameBlock.setState({ id: "a" });
    render(<RenameBlockDialog />);
    const field = screen.getByRole("textbox", { name: "Rename block" });
    fireEvent.change(field, { target: { value: "<b>mine</b>" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(label()).toBe("<b>mine</b>"); // plain text, never markup
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("CanvasMenu on a block", () => {
  const show = (more: Partial<ComponentProps<typeof CanvasMenu>> = {}) =>
    render(
      <CanvasMenu
        isDrawn={(id) => id !== "grp"}
        isGroup={(id) => id === "grp"}
        onUngroup={vi.fn()}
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
        <div className="react-flow__node" data-id="data">
          data
        </div>
        <div className="react-flow__node" data-id="snv">
          snv
        </div>
        <div className="react-flow__node" data-id="grp">
          group
        </div>
        <div className="react-flow__pane">pane</div>
      </CanvasMenu>,
    );

  it("sets when the block runs by itself, and back to automatic", async () => {
    const onSetAutoRun = vi.fn();
    const modes = async () => {
      fireEvent.contextMenu(screen.getByText("snv"));
      return screen.findAllByRole("menuitemradio");
    };
    const checked = (items: HTMLElement[]) => items.map((i) => i.getAttribute("aria-checked"));
    show({ onSetAutoRun, autoRunFor: () => false });
    const items = await modes();
    expect(items.map((i) => i.textContent)).toEqual([
      "Automatic",
      "Always run automatically",
      "Always wait for Run",
    ]);
    expect(checked(items)).toEqual(["false", "false", "true"]);
    fireEvent.click(items[0] as HTMLElement);
    expect(onSetAutoRun).toHaveBeenLastCalledWith("snv", null);
    fireEvent.click((await modes())[1] as HTMLElement);
    expect(onSetAutoRun).toHaveBeenLastCalledWith("snv", true);
    cleanup();
    show({ autoRunFor: () => undefined }); // the selected blocks differ
    expect(checked(await modes())).toEqual(["false", "false", "false"]);
  });

  it("ungroups from the frame of a group", async () => {
    const onUngroup = vi.fn();
    show({ onUngroup });
    fireEvent.contextMenu(screen.getByText("group"));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Ungroup"]);
    fireEvent.click(items[0] as HTMLElement);
    expect(onUngroup).toHaveBeenCalledWith("grp");
  });

  it("offers no Fit or Tidy up on an empty canvas", async () => {
    show({ isEmpty: true });
    fireEvent.contextMenu(screen.getByText("pane"));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.getAttribute("aria-disabled"))).toEqual([null, "true", "true"]);
  });

  it("offers Rename, Block settings and, for a Dataset block, Change data source", async () => {
    const onRename = vi.fn();
    const onChangeSource = vi.fn();
    show({ onRename, onChangeSource, hasSource: (id) => id === "data" });
    fireEvent.contextMenu(screen.getByText("snv"));
    expect(await screen.findByRole("menuitem", { name: "Block settings" })).toBeDefined();
    expect(screen.queryByRole("menuitem", { name: "Change data source…" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename block" }));
    expect(onRename).toHaveBeenCalledWith("snv");
    fireEvent.contextMenu(screen.getByText("data"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change data source…" }));
    expect(onChangeSource).toHaveBeenCalledWith("data");
  });
});

describe("truncateMiddle", () => {
  it("leaves a short name, or one without an extension, alone", () => {
    expect(truncateMiddle("honey.csv", 20)).toBe("honey.csv");
    expect(truncateMiddle("Selectivity ratio selection", 12)).toBe("Selectivity ratio selection");
  });

  it.each([
    "honey_batch_2026_autumn_replicates.csv",
    "a_very_long_project_name_of_olive_oils.vcp.json",
  ])("keeps the start and the extension of %s", (name) => {
    const short = truncateMiddle(name, 18);
    expect(Array.from(short)).toHaveLength(18);
    expect(name.startsWith(short.split("…")[0] ?? "x")).toBe(true);
    expect(name.endsWith(short.split("…")[1] ?? "x")).toBe(true);
    expect(short).toMatch(/\.(csv|vcp\.json)$/);
  });

  it("never cuts a surrogate pair in half", () => {
    expect(truncateMiddle(`${"🧪".repeat(10)}.csv`, 12)).toBe("🧪🧪🧪…🧪🧪🧪🧪.csv");
  });
});
