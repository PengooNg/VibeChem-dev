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

import { CanvasMenu, type GroupMenu } from "./CanvasMenu";
import { renameBlock, useRenameBlock } from "./renameBlock";
import { RenameBlockDialog } from "./RenameBlockDialog";
import { addValidation, addValidationFor, canValidate, membersOf } from "./selectionActions";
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

  const all = (...members: string[]) => ({ group_id: "g", kind: "all_of" as const, members });
  const third = node("e", "preprocess.snv", 300);

  it("takes a whole group as one member beside a block, but not a part of it", () => {
    expect(membersOf("best_of", [...steps, third], [all("a", "b")])).toBe(2);
    expect(membersOf("best_of", [node("a", "preprocess.snv", 0), third], [all("a", "b")])).toBe(1);
    // Round that group alone there would be nothing to choose.
    expect(membersOf("best_of", steps, [all("a", "b")])).toBe(0);
  });

  it("takes some members of a group into a new one inside it, two levels at most", () => {
    expect(membersOf("one_of", steps, [all("a", "b", "e")])).toBe(2);
    const outer = { group_id: "h", kind: "best_of" as const, members: ["g", "f"] };
    expect(membersOf("one_of", steps, [all("a", "b", "e"), outer])).toBe(0);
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

  const testsAfter = (type: string, execGroups = usePipeline.getState().execGroups) => {
    usePipeline.setState({
      nodes: [node("s", "preprocess.snv", 0), node("t", "preprocess.snv", 100), node("m", "model.pls", 300)],
      edges: [{ id: "e", source: "s", sourceHandle: "spectra", target: "m", targetHandle: "spectra" }],
      execGroups,
    }); // prettier-ignore
    usePipeline.temporal.getState().clear();
    const model = usePipeline.getState().nodes.filter((n) => n.id === "m");
    const id = addValidationFor(model, BLOCKS, [], type);
    const { nodes, edges } = usePipeline.getState();
    expect(edges.some((e) => e.source === "m" && e.target === id)).toBe(true);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    const tests = nodes.find((n) => n.id === id)?.data.tests ?? [];
    return tests.map((test) => [test["type"], (test["inner"] as { type?: string })?.type]);
  };

  it("starts with the test dropped on a model, with folds inside when something is open", () => {
    expect(testsAfter("loo", [])).toEqual([["loo", undefined]]);
    const open = [{ group_id: "g", kind: "one_of" as const, members: ["s", "t"] }];
    expect(testsAfter("loo", open)).toEqual([["loo", "kfold"]]);
    // "All of" leaves nothing to choose.
    const unit = [{ group_id: "g", kind: "all_of" as const, members: ["s", "t"] }];
    expect(testsAfter("loo", unit)).toEqual([["loo", undefined]]);
  });

  it("nests folds in a test set, which cannot choose the latent variables of a PLS", () => {
    expect(testsAfter("test_set", [])).toEqual([["test_set", "kfold"]]);
  });

  it("puts a permutation test beside folds: alone it would measure no error", () => {
    expect(testsAfter("permutation", [])).toEqual([
      ["kfold", undefined],
      ["permutation", undefined],
    ]);
  });

  it("is not offered without a selected model", () => {
    usePipeline.setState({ nodes: [node("a", "preprocess.snv", 0)] });
    expect(canValidate(usePipeline.getState().nodes, BLOCKS)).toBe(false);
    expect(addValidation(BLOCKS, [])).toBeNull();
    expect(usePipeline.getState().nodes).toHaveLength(1);
  });
});

describe("SelectionBar group menu", () => {
  it("offers the group kinds that fit, and no plain group or frame any more", async () => {
    const onExecGroup = vi.fn();
    const onValidate = vi.fn();
    render(
      <ReactFlowProvider>
        <Tooltip.Provider>
          <SelectionBar
            bounds={{ x: 0, y: 0, width: 10, height: 10 }}
            count={2}
            canExecGroup={(kind) => kind === "one_of"}
            onExecGroup={onExecGroup}
            onValidate={onValidate}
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
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /frame/i })).toBeNull();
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
        <div className="react-flow__node" data-id="data">
          data
        </div>
        <div className="react-flow__node" data-id="snv">
          snv
        </div>
        <div className="react-flow__node" data-id="grp">
          group
        </div>
        <div className="react-flow__edge" data-id="eg_1">
          wire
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

  it("runs, folds, changes, copies and ungroups a group from its frame", async () => {
    const menu = {
      kind: "best_of" as const,
      folded: false,
      kinds: ["best_of", "one_of"] as const,
      onRun: vi.fn(),
      onFold: vi.fn(),
      onKind: vi.fn(),
      onSettings: vi.fn(),
      onDuplicate: vi.fn(),
      onUngroup: vi.fn(),
    } satisfies GroupMenu;
    show({ groupMenu: (id) => (id === "grp" ? menu : null) });
    const open = async () => {
      fireEvent.contextMenu(screen.getByText("group"));
      await screen.findByRole("menu", { name: "Group actions" });
    };
    for (const [name, spy] of [
      ["Run group", menu.onRun],
      ["Fold", menu.onFold],
      ["Group settings", menu.onSettings],
      ["Duplicate group", menu.onDuplicate],
      ["Ungroup", menu.onUngroup],
    ] as const) {
      await open();
      fireEvent.click(screen.getByRole("menuitem", { name }));
      expect(spy).toHaveBeenCalledOnce();
    }
    await open();
    const kinds = screen.getAllByRole("menuitemradio");
    expect(kinds.map((k) => [k.textContent, k.getAttribute("aria-checked")])).toEqual([
      ["Best of", "true"],
      ["One of", "false"],
      ["All of", "false"],
    ]);
    expect(kinds[2]?.getAttribute("aria-disabled")).toBe("true"); // its blocks may not stand there
    fireEvent.click(kinds[1] as HTMLElement);
    expect(menu.onKind).toHaveBeenCalledWith("one_of");
  });

  it("edits the links of a wire, or takes it away", async () => {
    const [onEditLinks, onDisconnect] = [vi.fn(), vi.fn()];
    show({ onEditLinks, onDisconnect });
    fireEvent.contextMenu(screen.getByText("wire"));
    await screen.findByRole("menu", { name: "Connection actions" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit links…" }));
    expect(onEditLinks).toHaveBeenCalledWith("eg_1");
    fireEvent.contextMenu(screen.getByText("wire"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Disconnect" }));
    expect(onDisconnect).toHaveBeenCalledWith("eg_1");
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
