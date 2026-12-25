// SPDX-License-Identifier: GPL-3.0-or-later
// Block card (plan_phase7.md §6.2, §6.4): size, arcs, dots, pale blocks, the four states and their
// priority; the wire and the port picker drawn with it.
import "@/i18n";

import type { EdgeProps } from "@xyflow/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ArcEdge } from "./ArcEdge";
import { BlockWidget, type BlockWidgetProps, type PortPlace, type RunState } from "./BlockWidget";
import type { PortPair } from "./connection";
import { PortPickerPopover } from "./PortPickerPopover";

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
const opacity = () => screen.getByTestId("node-glyph").style.opacity;
const badge = () => document.querySelector<HTMLElement>("[data-badge]")?.dataset.badge ?? null;
const progress = () => document.querySelector("[data-run-outline]");

describe("BlockWidget card", () => {
  it("is 112 × 58 px with the 24 px glyph and the title, at every zoom", () => {
    for (const zoom of ["far", "middle", "near"] as const) {
      render(<BlockWidget {...PLS} zoom={zoom} />);
      const { width, height } = screen.getByTestId("block-widget").style;
      expect([width, height]).toEqual(["112px", "58px"]);
      expect(document.querySelector("[data-glyph]")?.getAttribute("width")).toBe("24");
      expect(screen.getByText("PLS regression").className).toContain("line-clamp-2");
      cleanup();
    }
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
    expect(["cx", "cy", "r"].map((a) => input?.getAttribute(a))).toEqual(["-6", "29", "3.9"]);
    expect(input?.classList.contains("free-dot")).toBe(false);
    expect(dots("out").every((d) => d.classList.contains("free-dot"))).toBe(true);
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
    expect(first?.hit?.width).toBe(48); // 24 px on screen at 50 %
    // 16 px on screen each (R149 (e)): the two meet in the middle and reach past the card.
    expect([first?.hit?.height, second?.hit?.height]).toEqual([32, 32]);
    expect((first?.hit?.top ?? 0) + 32).toBe(second?.hit?.top);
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
    expect(hits([false, true])).toEqual([null, { left: -18, top: 0, width: 130, height: 58 }]);
    const [a, b, c] = hits([true, false, true]);
    expect(b).toBeNull();
    expect((a?.height ?? 0) + (c?.height ?? 0)).toBe(58);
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
    expect(shown({ state: "idle" })).toBe("0.38");
    expect(shown({ state: "done" })).toBe("1");
    expect(shown({ state: "stale", hasResult: false })).toBe("0.38");
    expect(shown({ state: "stale", hasResult: true })).toBe("1");
    expect(shown({ state: "idle", hasResult: true })).toBe("1"); // a dataset block with its data
    expect(shown({ state: "running", lane: "auto" })).toBe("0.45");
    expect(shown({ state: "idle", waitingFor: "Waiting for Dataset" })).toBe("0.45");
  });
});

describe("BlockWidget running", () => {
  const bar = () => document.querySelector("[data-run-progress]");

  it("fills the outline clockwise with the known share of the work", () => {
    render(<BlockWidget {...PLS} state="running" progress={0.25} />);
    expect(bar()?.getAttribute("d")).toMatch(/^M 56 0 H/);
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
  it("draws one 1.6 px line and a 14 px click area that leaves the ends free", () => {
    const props = { id: "eg_1", sourceX: 0, sourceY: 10, targetX: 200, targetY: 90 };
    render(
      <svg>
        <ArcEdge {...(props as EdgeProps)} />
      </svg>,
    );
    const [line, hit] = [...document.querySelectorAll("path")];
    expect(line?.getAttribute("d")).toBe("M 0 10 C 100 10, 100 90, 200 90");
    expect(line?.getAttribute("class")).toContain("react-flow__edge-path");
    expect(hit?.getAttribute("stroke-width")).toBe("14");
    expect(hit?.getAttribute("class")).toContain("react-flow__edge-interaction");
    expect(hit?.getAttribute("d")).not.toBe(line?.getAttribute("d"));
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
  const show = (current?: PortPair) => {
    const [onPick, onClose] = [vi.fn(), vi.fn()];
    render(
      <PortPickerPopover
        at={{ x: 5, y: 6 }}
        pairs={pairs}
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
      "Spectra and YTraining samples",
      "Spectra and YTest samples",
    ]);
    fireEvent.click(items[1] as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(pairs[1]);
    expect(onClose).toHaveBeenCalled();
  });

  it("marks the port a wire already uses, and Esc closes without a pick", async () => {
    const { onPick, onClose } = show(pairs[1]);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });
});
