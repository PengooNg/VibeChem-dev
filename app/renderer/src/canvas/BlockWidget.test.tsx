// SPDX-License-Identifier: GPL-3.0-or-later
// Block card (plan_phase7.md §6.2, §6.4): size, arcs, dots, pale blocks, the four states and their
// priority; the wire and the port picker drawn with it.
import "@/i18n";

import { type EdgeProps, ReactFlow, ReactFlowProvider, useStoreApi } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ArcEdge, type WireData } from "./ArcEdge";
import { BlockWidget, type BlockWidgetProps, type PortPlace, type RunState } from "./BlockWidget";
import { zoomTier } from "./cardLook";
import type { PortPair } from "./connection";
import { PortPickerPopover } from "./PortPickerPopover";

const DATASETS = vi.hoisted(() => [
  {
    dataset_id: "ds_ranges",
    outputs: [
      { port_id: "nir", name: "NIR", n_variables: 5, axis: { min: 900, max: 1700 } },
      { port_id: "ch", name: "C–H", n_variables: 5, axis: { min: 1300, max: 1700 } },
    ],
  },
]);
vi.mock("@/drawer/useDatasets", () => ({ useDatasets: () => ({ data: DATASETS }) }));

const PLS: BlockWidgetProps = {
  glyph: "model.pls",
  titleKey: "blocks.model.pls.title",
  state: "done",
  inputs: [{ name: "spectra", type: "Spectra" }],
  outputs: [
    { name: "predictions", type: "Table" },
    { name: "model", type: "Model" },
  ],
};
const wired = { ...PLS, inputs: [{ name: "spectra", type: "Spectra" as const, connected: true }] };

afterEach(cleanup);

const arc = (side: "left" | "right") => document.querySelector(`[data-arc="${side}"]`);
const dots = (side: "in" | "out") => [...document.querySelectorAll(`[data-port="${side}"]`)];
/** Where a dot stands: on its group, so that it can glide. */
const placeOf = (dot: Element | undefined) => (dot?.parentElement as HTMLElement).style.transform;
const opacity = () => screen.getByTestId("node-glyph").style.opacity;
const badge = () => document.querySelector<HTMLElement>("[data-badge]")?.dataset.badge ?? null;
const progress = () => document.querySelector("[data-run-outline]");

describe("BlockWidget card", () => {
  it("is 136 × 68 px at every zoom, so that wires stay where they are", () => {
    for (const zoom of ["far", "middle", "near", undefined] as const) {
      render(<BlockWidget {...PLS} zoom={zoom} />);
      const { width, height } = screen.getByTestId("block-widget").style;
      expect([width, height]).toEqual(["136px", "68px"]);
      cleanup();
    }
  });

  it("shows glyph and badge far out, full wrapped title and external summary below at middle/near", () => {
    const glyph = () => document.querySelector("[data-glyph]")?.getAttribute("width");
    const show = (props: Partial<BlockWidgetProps>) => {
      cleanup();
      render(<BlockWidget {...PLS} summary="4 LV" warning {...props} />);
    };
    show({ zoom: "far" });
    expect(glyph()).toBe("28");
    expect(screen.getByText("PLS regression").className).toBe("sr-only");
    expect(screen.getByTestId("block-widget").title).toContain("PLS regression");
    expect(document.querySelector("[data-badge]")?.className).toContain("bg-state-warning");
    expect(screen.queryByText("4 LV")).toBeNull();
    show({ zoom: "middle" });
    expect(glyph()).toBe("24");
    expect(screen.getByText("PLS regression").className).not.toContain("truncate");
    expect(screen.getByText("PLS regression").className).not.toContain("line-clamp");
    expect(document.querySelector("[data-badge]")?.className).not.toContain("bg-state-warning");
    expect(screen.getByTestId("node-summary").textContent).toBe("4 LV");
    expect(screen.getByTestId("node-summary").dataset["summaryPosition"]).toBe("below");
    show({ zoom: "near" });
    expect(glyph()).toBe("24");
    expect(screen.getByText("PLS regression").className).not.toContain("truncate");
    expect(screen.getByTestId("node-summary").textContent).toBe("4 LV");
    expect(screen.getByTestId("node-summary").dataset["summaryPosition"]).toBe("below");
    show({ zoom: "near", summary: "" });
    expect(screen.queryByTestId("node-summary")).toBeNull();
  });

  it.each([
    [0.25, "far"],
    [0.54, "far"],
    [0.55, "middle"],
    [1, "middle"],
    [1.15, "middle"],
    [1.16, "near"],
  ])("at scale %s is drawn %s", (scale, tier) => {
    expect(zoomTier(scale)).toBe(tier);
  });

  it("draws a thin border, a stronger one when selected, and no ring around the icon", () => {
    const border = () => document.querySelector("[data-card-border]")?.getAttribute("stroke-width");
    render(<BlockWidget {...PLS} />);
    expect(border()).toBe("1.2");
    expect(document.querySelector("[data-state] circle:not([data-glyph] *)")).toBeNull();
    cleanup();
    render(<BlockWidget {...PLS} selected />);
    expect(border()).toBe("2");
  });

  it("carries the state's name, outside any control (R107 (c))", () => {
    const LABELS: Record<RunState, string> = {
      idle: "Not run yet",
      queued: "Queued",
      running: "Running",
      done: "Done",
      stale: "Out of date",
      error: "Failed",
    };
    for (const [state, label] of Object.entries(LABELS)) {
      render(<BlockWidget {...PLS} state={state as RunState} />);
      const mark = screen.getByRole("img", { name: label });
      expect(mark.parentElement?.dataset.state).toBe(state);
      expect(mark.children).toHaveLength(0);
      cleanup();
    }
  });

  it("shows a custom rename, else a short title when defined, keeping the full name in its tooltip", () => {
    render(<BlockWidget {...PLS} shortTitleKey="blocks.preprocess.snv.title" />);
    expect(screen.getByText("SNV")).toBeDefined();
    expect(screen.getByTestId("block-widget").title).toContain("PLS regression");
    cleanup();

    render(<BlockWidget {...PLS} shortTitleKey="blocks.model.pls.short_title" />);
    expect(screen.getByText("PLSR")).toBeDefined();
    expect(screen.getByTestId("block-widget").title).toContain("PLS regression");
    cleanup();

    render(<BlockWidget {...PLS} shortTitleKey="blocks.model.nonexistent.short_title" />);
    expect(screen.getByText("PLS regression")).toBeDefined();
    cleanup();

    render(<BlockWidget {...PLS} label="Octane PLS" shortTitleKey="blocks.preprocess.snv.title" />);
    expect(screen.getByText("Octane PLS")).toBeDefined();
    expect(screen.queryByText("SNV")).toBeNull();
    const card = screen.getByTestId("block-widget");
    expect(card.title).toContain("PLS regression");
    expect(card.title).not.toContain("Octane PLS"); // the card says it
  });
});

describe("BlockWidget arcs and dots", () => {
  it("draws an arc only on a side with ports", () => {
    render(<BlockWidget {...PLS} inputs={[]} />);
    expect(arc("left")).toBeNull();
    expect(arc("right")).not.toBeNull();
  });

  it("draws a free arc dashed and a wired one solid", () => {
    render(<BlockWidget {...wired} />);
    const look = (side: "left" | "right") =>
      ["stroke-width", "stroke-dasharray", "opacity"].map((a) => arc(side)?.getAttribute(a));
    expect(look("left")).toEqual(["2", null, "1"]);
    expect(look("right")).toEqual(["1.4", "4 5", "0.6"]);
  });

  it("highlights the arc a wire may end on and fades the one it may not", () => {
    render(
      <BlockWidget
        {...PLS}
        inputs={[{ name: "spectra", type: "Spectra", accepts: true }]}
        outputs={[{ name: "model", type: "Model", accepts: false }]}
      />,
    );
    expect(arc("left")?.getAttribute("stroke-width")).toBe("3.2");
    expect(arc("left")?.getAttribute("stroke")).toBe("var(--focus)");
    expect(arc("right")?.getAttribute("opacity")).toBe("0.25");
  });

  it("puts the 7.8 px dot of one wire at the exact centre; free ports show none until hover", () => {
    render(<BlockWidget {...wired} />);
    const [input] = dots("in");
    expect(placeOf(input)).toBe("translate(-6px, 34px)");
    expect(input?.getAttribute("r")).toBe("3.9");
    expect(input?.classList.contains("free-dot")).toBe(false);
    expect(dots("out").every((d) => d.classList.contains("free-dot"))).toBe(true);
  });

  it("moves the dot of a port, not another one, when the order of the ports changes", () => {
    const port = (name: string) => ({ name, type: "Table" as const, connected: true });
    const { rerender } = render(<BlockWidget {...PLS} outputs={[port("a"), port("b")]} />);
    const [a, b] = dots("out");
    const before = [a, b].map(placeOf);
    rerender(<BlockWidget {...PLS} outputs={[port("b"), port("a")]} />);
    expect(dots("out")).toEqual([a, b]); // the same elements, in the same order
    expect([a, b].map(placeOf)).toEqual(before.reverse());
    expect(a?.parentElement?.getAttribute("class")).toContain("transition-transform");
  });

  it("gives every port its own place and shares the whole arc between them", () => {
    const places = new Map<string, PortPlace>();
    render(
      <BlockWidget
        {...PLS}
        scale={0.5}
        portSlot={(port, side, place) => {
          places.set(`${side}:${port.name}`, place);
          return null;
        }}
      />,
    );
    expect([...places.keys()]).toEqual(["in:spectra", "out:predictions", "out:model"]);
    const [first, second] = [places.get("out:predictions"), places.get("out:model")];
    expect(first?.hit?.width).toBe(38); // not 48: that would reach the next block's zone
    // At least 16 px on screen each (R149 (e)): the two meet in the middle of the 68 px card.
    expect([first?.hit?.height, second?.hit?.height]).toEqual([34, 34]);
    expect((first?.hit?.top ?? 0) + 34).toBe(second?.hit?.top);
    expect(first?.y).toBeLessThan(second?.y ?? 0);
  });

  it("lets a wire drop anywhere: on the card for one matching port, on the arc for more", () => {
    const hits = (accepts: boolean[]) => {
      const found: (PortPlace["hit"] | undefined)[] = [];
      render(
        <BlockWidget
          {...PLS}
          inputs={accepts.map((a, i) => ({ name: String(i), type: "Spectra", accepts: a }))}
          outputs={[]}
          portSlot={(_port, _side, place) => {
            found.push(place.hit);
            return null;
          }}
        />,
      );
      cleanup();
      return found;
    };
    expect(hits([false, true])).toEqual([null, { left: -18, top: 0, width: 154, height: 68 }]);
    const [a, b, c] = hits([true, false, true]);
    expect(b).toBeNull();
    expect((a?.height ?? 0) + (c?.height ?? 0)).toBe(68);
    expect(a?.width).toBe(24);
  });
});

describe("BlockWidget glyph strength (F-08)", () => {
  it("is pale until the block has a result, dim while it waits, else full", () => {
    const shown = (props: Partial<BlockWidgetProps>) => {
      render(<BlockWidget {...PLS} {...props} />);
      const value = opacity();
      cleanup();
      return value;
    };
    expect(shown({ state: "idle" })).toBe("0.68");
    expect(shown({ state: "done" })).toBe("1");
    expect(shown({ state: "stale", hasResult: false })).toBe("0.68");
    expect(shown({ state: "stale", hasResult: true })).toBe("1");
    expect(shown({ state: "idle", hasResult: true })).toBe("1"); // a dataset block with its data
    expect(shown({ state: "running", lane: "auto" })).toBe("0.72");
    expect(shown({ state: "idle", waitingFor: "Waiting for Dataset" })).toBe("0.72");
  });
});

describe("BlockWidget running", () => {
  const bar = () => document.querySelector("[data-run-progress]");

  it("fills the outline clockwise with the known share of the work", () => {
    render(<BlockWidget {...PLS} state="running" progress={0.25} />);
    expect(bar()?.getAttribute("d")).toMatch(/^M 68 0 H/);
    expect(bar()?.getAttribute("stroke-width")).toBe("3");
    expect(bar()?.getAttribute("stroke-dasharray")).toBe("100 100");
    expect(bar()?.getAttribute("stroke-dashoffset")).toBe("75");
  });

  it("sweeps without a known share, and shows only the track while queued", () => {
    render(<BlockWidget {...PLS} state="running" />);
    expect(bar()?.classList.contains("run-sweep")).toBe(true);
    cleanup();
    render(<BlockWidget {...PLS} state="queued" />);
    expect(progress()).not.toBeNull();
    expect(bar()).toBeNull();
  });

  it("draws no outline for an auto-run or a block at rest", () => {
    for (const props of [
      { state: "running", lane: "auto", progress: 0.5 },
      { state: "queued", lane: "auto" },
      { state: "done" },
    ] as const) {
      render(<BlockWidget {...PLS} {...props} />);
      expect(progress()).toBeNull();
      cleanup();
    }
  });
});

describe("BlockWidget corner badge", () => {
  const wait = { label: "Click to run PLS regression.", onTrigger: vi.fn() };

  it("shows one badge: Locked before Wait for Run before Warning, none while running", () => {
    const shown = (props: Partial<BlockWidgetProps>) => {
      render(<BlockWidget {...PLS} {...props} />);
      const kind = badge();
      cleanup();
      return kind;
    };
    const all = { locked: ["Connect data"], wait, warning: true };
    expect(shown({})).toBeNull();
    expect(shown(all)).toBe("locked");
    expect(shown({ ...all, locked: [] })).toBe("wait");
    expect(shown({ warning: true })).toBe("warning");
    expect(shown({ state: "error" })).toBe("locked");
    expect(shown({ ...all, state: "running" })).toBeNull();
    expect(shown({ ...all, state: "queued", lane: "auto" })).toBeNull();
  });

  it("says why and what to do, to screen readers and on keyboard focus", async () => {
    render(<BlockWidget {...PLS} locked={["Connect data"]} />);
    const lock = screen.getByRole("button", { name: "Connect data" });
    fireEvent.focus(lock);
    expect((await screen.findByRole("tooltip")).textContent).toContain("Connect data");
    cleanup();
    render(<BlockWidget {...PLS} warning={["No groups set."]} />);
    expect(screen.getByRole("button", { name: "Check this result No groups set." })).toBeDefined();
  });

  it("stays 20 px or grows when zoomed out", () => {
    render(<BlockWidget {...PLS} scale={0.25} warning />);
    const mark = document.querySelector<HTMLElement>("[data-badge]");
    expect(mark?.className).toContain("size-5");
    expect(mark?.style.transform).toBe("scale(2)");
  });

  it("runs the block from the Wait for Run badge, without selecting it", () => {
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <BlockWidget {...PLS} wait={wait} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: wait.label }));
    expect(wait.onTrigger).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});

describe("BlockWidget run control", () => {
  it("triggers on click without bubbling selection, and ignores >3 px drags", () => {
    const onTrigger = vi.fn();
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <BlockWidget
          {...PLS}
          runControl={{ action: "run", label: "Run PLS regression · ~40 s", onTrigger }}
        />
      </div>,
    );
    const btn = screen.getByRole("button", { name: "Run PLS regression · ~40 s" });
    expect(btn).toBe(screen.getByTestId("ring-run-control"));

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

describe("ArcEdge", () => {
  beforeAll(() => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });
  const props = { id: "eg_1", sourceX: 0, sourceY: 10, targetX: 200, targetY: 90 };
  let zoomTo: (scale: number) => void = () => undefined;
  function Zoom() {
    const { setState } = useStoreApi();
    zoomTo = (scale) => {
      act(() => {
        setState({ transform: [0, 0, scale] });
      });
    };
    return null;
  }
  const show = (data?: WireData) => {
    render(
      <ReactFlowProvider>
        <ReactFlow />
        <Zoom />
        <svg data-testid="wire">
          <ArcEdge {...({ ...props, data } as Parameters<typeof ArcEdge>[0] & EdgeProps)} />
        </svg>
      </ReactFlowProvider>,
    );
  };
  const paths = () => [...screen.getByTestId("wire").querySelectorAll("path")];

  it("draws one 1.6 px line and a 14 px click area that leaves the ends free", () => {
    show();
    const [line, hit] = paths();
    expect(line?.getAttribute("d")).toBe("M 0 10 C 100 10, 100 90, 200 90");
    expect(line?.getAttribute("class")).toContain("react-flow__edge-path");
    expect(hit?.getAttribute("stroke-width")).toBe("14");
    expect(hit?.getAttribute("class")).toContain("react-flow__edge-interaction");
    expect(hit?.getAttribute("d")).not.toBe(line?.getAttribute("d"));
  });

  it("keeps the click area 14 px wide on screen when zoomed out, and no narrower zoomed in", () => {
    show();
    const width = () => paths()[1]?.getAttribute("stroke-width");
    zoomTo(0.25);
    expect(width()).toBe("56");
    zoomTo(0.5);
    expect(width()).toBe("28");
    zoomTo(2);
    expect(width()).toBe("14");
  });

  it("says what it carries only while the pointer is on it, in one size at every zoom", async () => {
    show({ channels: ["Spectra and Y → Training samples", "Model → Model"] });
    const label = () => screen.queryByTestId("wire-label");
    expect(label()).toBeNull();
    const [, hit] = paths();
    fireEvent.mouseEnter(hit as Element);
    await waitFor(() => {
      expect(label()).not.toBeNull();
    });
    expect([...(label()?.children ?? [])].map((line) => line.textContent)).toEqual([
      "Spectra and Y → Training samples",
      "Model → Model",
    ]);
    expect(label()?.className).toContain("pointer-events-none");
    zoomTo(0.5);
    expect(label()?.style.transform).toContain("translate(100px, 50px) scale(2)");
    fireEvent.mouseLeave(hit as Element);
    expect(label()).toBeNull();
  });

  it("moves its ends apart from those of other wires of a group", () => {
    show({ fan: [-4, 8] });
    expect(paths()[0]?.getAttribute("d")).toBe("M 0 6 C 100 6, 100 98, 200 98");
  });

  it("shows node-specific hover details below the channel line without truncation", async () => {
    show({
      channels: ["Spectra → Spectra"],
      channelDetails: [
        "Ordered numeric variables along a shared axis (e.g., wavelength, wavenumber, time)",
      ],
    });
    const [, hit] = paths();
    fireEvent.mouseEnter(hit as Element);
    const detail = await screen.findByTestId("wire-detail");
    expect(detail.textContent).toContain("Ordered numeric variables along a shared axis");
    expect(detail.className).not.toContain("truncate");
  });
});

describe("PortPickerPopover", () => {
  const input = (port_id: string) => ({
    port_id,
    port_type: "Spectra" as const,
    required: true,
    multiple: false,
  });
  const sourcePort = { port_id: "spectra", port_type: "Spectra" as const };
  const pairs: PortPair[] = ["train", "test"].map((id) => ({ sourcePort, targetPort: input(id) }));
  const show = (current?: PortPair, of = pairs) => {
    const [onPick, onClose] = [vi.fn(), vi.fn()];
    render(
      <PortPickerPopover
        at={{ x: 5, y: 6 }}
        pairs={of}
        current={current}
        onPick={onPick}
        onClose={onClose}
      />,
    );
    return { onPick, onClose };
  };

  it("lists the pairs in the given order and returns the one picked", async () => {
    const { onPick, onClose } = show();
    const menu = await screen.findByRole("menu", { name: "Choose what to connect" });
    expect(menu).toBeDefined();
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((i) => i.textContent)).toEqual([
      "Features and targetTraining samples",
      "Features and targetTest samples",
    ]);
    fireEvent.click(items[1] as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(pairs[1]);
    expect(onClose).toHaveBeenCalled();
  });

  it("says which range of a dataset each pair takes", async () => {
    const ranges = ["nir", "ch"].map((port_id) => ({
      sourcePort: { port_id, port_type: "Spectra" as const },
      targetPort: input("spectra"),
      datasetId: "ds_ranges",
    }));
    show(undefined, ranges);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((i) => i.textContent)).toEqual([
      "NIR [900, 1700]Features and target",
      "C–H [1300, 1700]Features and target",
    ]);
  });

  it("marks the port a wire already uses, and Esc closes without a pick", async () => {
    const { onPick, onClose } = show(pairs[1]);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("shows node-specific semantic port labels and ordered-axis detail when blockIds are provided", async () => {
    render(
      <PortPickerPopover
        at={{ x: 5, y: 6 }}
        sourceBlockId="preprocess.snv"
        targetBlockId="preprocess.msc"
        pairs={[
          { sourcePort, targetPort: input("spectra") },
          { sourcePort, targetPort: input("reference") },
        ]}
        onPick={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const items = await screen.findAllByRole("menuitemradio");
    expect(items[0]?.textContent).toContain("Spectra");
    expect(items[0]?.textContent).toContain("Ordered numeric variables along a shared axis");
    expect(items[1]?.textContent).toContain("Reference");
  });
});
