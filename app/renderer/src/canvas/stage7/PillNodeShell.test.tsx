// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/PillNodeShell.test.tsx — folding and opening with the pointer and
// the keyboard, the outline and its motion, and the states (plan_phase7.md §6.3, §6.4).
import "@/i18n";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INSTANT_TRANSITION, SPRING_MORPH } from "@/ui/motion";

import { CARD_HEIGHT, CARD_WIDTH } from "../nodeGeometry";
import { AddKnob } from "./AddMenu";
import type { NodeStatus } from "./nodeStatus";
import { OPEN_WIDTH } from "./pillLayout";
import { PillNodeShell, type PillView, type ShellPill } from "./PillNodeShell";
import { shellOutline, shellWidth } from "./pillShape";

// jsdom draws no frames worth waiting for: record what is animated, and put it at its end.
const spy = vi.hoisted(() => ({ reduced: false, animate: vi.fn(), stop: vi.fn() }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useReducedMotion: () => spy.reduced,
  animate: (value: { set: (v: number) => void }, target: number, transition: unknown) => {
    spy.animate(target, transition);
    value.set(target);
    return { stop: spy.stop };
  },
}));

const TESTS: readonly ShellPill[] = [
  {
    id: "outer",
    type: "kfold",
    label: "5-fold",
    value: "RMSECV",
    inner: { id: "inner", type: "kfold", label: "Inner 5-fold", value: "LV" },
  },
  { id: "second", type: "venetian", label: "Venetian", value: "RMSECV" },
  { id: "perm", type: "permutation", label: "Permutation", value: "p-value" },
];
const WARNING: NodeStatus = { kind: "warning", text: "Check this result" };
const LOCKED: NodeStatus = { kind: "locked", text: "Choose a column" };
const WAIT: NodeStatus = { kind: "wait", text: "Waits for Run", onTrigger: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  spy.reduced = false;
  spy.animate.mockClear();
  spy.stop.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show({
  view: first = "auto",
  pills: start = TESTS,
  ...more
}: Partial<ComponentProps<typeof PillNodeShell>> = {}) {
  const spies = { onOpenPanel: vi.fn(), onOpenChange: vi.fn(), views: vi.fn(), edits: vi.fn() };
  function Harness() {
    const [view, setView] = useState<PillView>(first);
    const [pills, setPills] = useState(start);
    return (
      <PillNodeShell
        title="Validation"
        glyph="validate.kfold"
        pills={pills}
        view={view}
        onViewChange={(next) => {
          spies.views(next);
          setView(next);
        }}
        onPillsChange={(next) => {
          spies.edits(next);
          setPills(next);
        }}
        onOpenPanel={spies.onOpenPanel}
        onOpenChange={spies.onOpenChange}
        {...more}
      />
    );
  }
  render(<Harness />);
  return spies;
}
const shell = () => screen.getByTestId("pill-node");
const isOpen = () => shell().dataset["open"] === "true";
const card = () => screen.getByRole("button", { name: /^Validation/ });
const pill = (id: string) => {
  const found = shell().querySelector<HTMLElement>(`[data-pill="${id}"]`);
  if (found === null) throw new Error(`no pill ${id}`);
  return found;
};
const drawnPills = () =>
  [...shell().querySelectorAll<HTMLElement>("[data-pill]")].map((el) => el.dataset["pill"]);
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
/** A click of the mouse (`detail` counts them); a key sends `detail` 0. */
const click = (detail = 1) => {
  fireEvent.click(card(), { detail });
};

describe("folding and opening", () => {
  it("opens 150 ms after the pointer comes and folds 150 ms after it leaves", () => {
    const { onOpenChange } = show();
    fireEvent.pointerEnter(shell());
    wait(149);
    expect(isOpen()).toBe(false);
    wait(1);
    expect(isOpen()).toBe(true);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.pointerLeave(shell());
    wait(149);
    expect(isOpen()).toBe(true);
    wait(1);
    expect(isOpen()).toBe(false);
  });

  it("does not open for a pointer that only passes", () => {
    show();
    fireEvent.pointerEnter(shell());
    wait(80);
    fireEvent.pointerLeave(shell());
    wait(400);
    expect(isOpen()).toBe(false);
  });

  it("folds with the first click, pins open with the next, and then ignores the pointer", () => {
    const { views } = show();
    fireEvent.pointerEnter(shell());
    wait(150);
    click();
    wait(220);
    expect(views).toHaveBeenLastCalledWith("folded");
    expect(isOpen()).toBe(false);
    click();
    wait(220);
    expect(views).toHaveBeenLastCalledWith("open");
    fireEvent.pointerLeave(shell());
    wait(400);
    expect(isOpen()).toBe(true);
  });

  it("opens the panel on a double click and leaves the pills open", () => {
    const { views, onOpenPanel } = show({ view: "folded" });
    click(1);
    click(2);
    fireEvent.doubleClick(card());
    wait(500);
    expect(views.mock.calls).toEqual([["open"]]);
    expect(onOpenPanel).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(true);
  });

  it("does nothing after a drag", () => {
    const { views } = show();
    fireEvent.pointerDown(card(), { clientX: 10, clientY: 10 });
    fireEvent.click(card(), { detail: 1, clientX: 30, clientY: 10 });
    wait(500);
    expect(views).not.toHaveBeenCalled();
  });

  it("is a plain card without pills: no fold, the panel on a double click or Enter", () => {
    const { views, onOpenPanel } = show({ pills: [] });
    expect(card().hasAttribute("aria-expanded")).toBe(false);
    fireEvent.pointerEnter(shell());
    click();
    wait(500);
    expect(isOpen()).toBe(false);
    fireEvent.doubleClick(card());
    click(0);
    expect(onOpenPanel).toHaveBeenCalledTimes(2);
    expect(views).not.toHaveBeenCalled();
  });
});

describe("outline and motion", () => {
  const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

  it("is one closed path: a card, a card with 6 px peeks, or open width with 28 px pills", () => {
    for (const [rows, t] of [
      [0, 0],
      [3, 0],
      [3, 0.4],
      [3, 1],
      [5, 1],
    ] as const) {
      const d = shellOutline(rows, t);
      expect(d.match(/M/g)).toHaveLength(1);
      expect(d.endsWith("Z")).toBe(true);
      expect(d).not.toContain("NaN");
      const height = CARD_HEIGHT + rows * (6 + 22 * t);
      const widest = Math.max(CARD_WIDTH + (OPEN_WIDTH - CARD_WIDTH) * t, height);
      expect(Math.max(...numbers(d))).toBeCloseTo(widest, 1);
    }
    expect([shellWidth(0), shellWidth(1)]).toEqual([CARD_WIDTH, OPEN_WIDTH]);
  });

  it("places compact summary above the card when pills are present and below when there are none", () => {
    show({ pills: TESTS, summary: "w=11, p=2, d1" });
    const above = screen.getByTestId("node-summary");
    expect(above.textContent).toBe("w=11, p=2, d1");
    expect(above.dataset["summaryPosition"]).toBe("above");
    expect(above.className).toContain("bottom-full");
    cleanup();

    show({ pills: [], summary: "w=11, p=2, d1" });
    const below = screen.getByTestId("node-summary");
    expect(below.textContent).toBe("w=11, p=2, d1");
    expect(below.dataset["summaryPosition"]).toBe("below");
    expect(below.className).toContain("top-full");
  });

  it("morphs with one spring, and turns round half-way", () => {
    show();
    fireEvent.pointerEnter(shell());
    wait(150);
    expect(spy.animate).toHaveBeenLastCalledWith(1, SPRING_MORPH);
    fireEvent.pointerLeave(shell());
    wait(150);
    expect(spy.stop).toHaveBeenCalled();
    expect(spy.animate).toHaveBeenLastCalledWith(0, SPRING_MORPH);
  });

  it("uses a spring that is there after 250 ms and never overshoots", () => {
    const { stiffness, damping, mass } = SPRING_MORPH as Record<string, number>;
    expect(stiffness).toBe(420);
    // Step response of the damped spring, integrated in 0.1 ms steps.
    let [x, v, peak, at250] = [0, 0, 0, 0];
    for (let i = 1; i <= 10_000; i += 1) {
      v += (((stiffness ?? 0) * (1 - x) - (damping ?? 0) * v) / (mass ?? 1)) * 1e-4;
      x += v * 1e-4;
      peak = Math.max(peak, x);
      if (i === 2500) at250 = x;
    }
    expect(peak).toBeLessThanOrEqual(1.0001);
    expect(at250).toBeGreaterThan(0.95);
    expect(INSTANT_TRANSITION).toEqual({ duration: 0 });
  });

  it("does not move under reduced motion, or for a key", () => {
    spy.reduced = true;
    show();
    fireEvent.pointerEnter(shell());
    wait(150);
    expect(isOpen()).toBe(true);
    expect(spy.animate).not.toHaveBeenCalled();
    cleanup();
    spy.reduced = false;
    show({ view: "folded" });
    spy.animate.mockClear();
    click(0);
    expect(isOpen()).toBe(true); // at once: no wait for a second click either
    expect(spy.animate).not.toHaveBeenCalled();
  });
});

describe("pills", () => {
  it("indents the inner pill with its own branch, at the same width", () => {
    show({ view: "open" });
    expect(drawnPills()).toEqual(["outer", "inner", "second", "perm"]);
    expect(pill("inner").dataset["level"]).toBe("1");
    const [outer, inner] = [pill("outer"), pill("inner")];
    expect(inner.className).toBe(outer.className);
    expect(parseFloat(inner.style.paddingLeft)).toBeGreaterThan(
      parseFloat(outer.style.paddingLeft),
    );
    const trees = [...shell().querySelectorAll<SVGElement>("[data-tree]")];
    expect(trees.map((el) => el.dataset["tree"])).toEqual(["branch", "branch", "branch", "last"]);
  });

  it("keeps folded pills out of reach", () => {
    show({ view: "folded" });
    expect(shell().querySelector("ul")?.hasAttribute("inert")).toBe(true);
    expect(card().getAttribute("aria-expanded")).toBe("false");
  });

  it('shows four pills and "+N" for the rest, which opens the panel', () => {
    const many = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, type: "value", label: id }));
    const { onOpenPanel } = show({ view: "open", pills: many });
    expect(drawnPills()).toEqual(["a", "b", "c", "d"]);
    const more = screen.getByRole("button", { name: "2 more" });
    expect(more.textContent).toBe("+2");
    fireEvent.click(more);
    expect(onOpenPanel).toHaveBeenCalledWith(undefined);
  });

  it("opens the panel at a pill by click, Enter or Space", () => {
    const { onOpenPanel } = show({ view: "open" });
    fireEvent.click(pill("second"));
    fireEvent.keyDown(pill("inner"), { key: "Enter" });
    fireEvent.keyDown(pill("perm"), { key: " " });
    expect(onOpenPanel.mock.calls).toEqual([["second"], ["inner"], ["perm"]]);
  });

  it("offers inner folds only where they fit", () => {
    const onAddInner = vi.fn();
    show({ view: "open", onAddInner });
    const knobs = screen.getAllByRole("button", { name: /^Add inner/ });
    expect(knobs.map((k) => k.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/^Add inner( folds to|:) Venetian$/),
    ]);
    knobs.forEach((k) => fireEvent.click(k));
    expect(onAddInner.mock.calls).toEqual([["second"]]);
  });

  it("draws the + it is given, and stays open while its menu is", () => {
    show({ knob: <AddKnob label="Add to Validation" items={[]} onAdd={vi.fn()} />, held: true });
    expect(screen.getByRole("button", { name: "Add to Validation" })).toBeDefined();
    expect(isOpen()).toBe(true);
    cleanup();
    show();
    expect(screen.queryByRole("button", { name: "Add to Validation" })).toBeNull();
    expect(isOpen()).toBe(false);
  });

  it("picks a pill with a click, without the panel, and opens the panel with a double click", () => {
    const onPickPill = vi.fn();
    const { onOpenPanel, views } = show({ view: "auto", onPickPill, picked: "second" });
    fireEvent.click(pill("second"), { detail: 1 });
    expect(onPickPill).toHaveBeenCalledWith("second");
    expect(onOpenPanel).not.toHaveBeenCalled();
    expect(views).toHaveBeenLastCalledWith("open"); // the pill stays in reach
    expect(pill("second").getAttribute("aria-current")).toBe("true");
    expect(pill("outer").hasAttribute("aria-current")).toBe(false);
    fireEvent.doubleClick(pill("second"));
    expect(onOpenPanel.mock.calls).toEqual([["second"]]);
  });

  it("tells which pill the pointer or the focus is on", () => {
    const onHoverPill = vi.fn();
    show({ view: "open", onHoverPill });
    const row = pill("inner").closest("li") as HTMLElement;
    fireEvent.pointerEnter(row);
    fireEvent.pointerLeave(row);
    fireEvent.focus(pill("outer"));
    fireEvent.blur(pill("outer"));
    expect(
      onHoverPill.mock.calls.map(([flat, over]) => [
        (flat as { pill: ShellPill }).pill.id,
        (flat as { level: number }).level,
        over as boolean,
      ]),
    ).toEqual([
      ["inner", 1, true],
      ["inner", 1, false],
      ["outer", 0, true],
      ["outer", 0, false],
    ]);
  });

  it("copies a pill with Ctrl or Cmd + D and moves the focus to the copy", () => {
    const onDuplicatePill = vi.fn();
    const onKeyDown = vi.fn();
    document.addEventListener("keydown", onKeyDown);
    show({ view: "open", onDuplicatePill });
    fireEvent.keyDown(pill("second"), { key: "d", ctrlKey: true });
    fireEvent.keyDown(pill("perm"), { key: "D", metaKey: true });
    fireEvent.keyDown(pill("inner"), { key: "d", ctrlKey: true }); // only a test of its own
    expect(onDuplicatePill.mock.calls).toEqual([["second"], ["perm"]]);
    expect(onKeyDown).not.toHaveBeenCalled(); // else the canvas copies the node
    document.removeEventListener("keydown", onKeyDown);
  });

  it("has a × on each pill that can go: not on the last test", () => {
    const removable = () =>
      [...shell().querySelectorAll<HTMLElement>("[data-remove]")].map((el) => el.dataset["remove"]);
    show({ view: "open" });
    expect(removable()).toEqual(["outer", "inner", "second", "perm"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Inner 5-fold" }));
    expect(drawnPills()).toEqual(["outer", "second", "perm"]);
    cleanup();
    show({ view: "open", pills: TESTS.slice(0, 1) });
    expect(removable()).toEqual(["inner"]);
    cleanup();
    show({ view: "open", pills: [{ id: "window", type: "value", label: "Window" }] });
    expect(removable()).toEqual(["window"]);
    cleanup();
    show({ view: "open", onPillsChange: undefined }); // a folded group
    expect(removable()).toEqual([]);
  });

  it("moves, takes out and removes pills with the keyboard and keeps the focus", () => {
    show({ view: "open" });
    act(() => {
      pill("outer").focus();
    });
    fireEvent.keyDown(pill("outer"), { key: "ArrowDown", altKey: true });
    expect(drawnPills()).toEqual(["second", "outer", "inner", "perm"]);
    expect(document.activeElement).toBe(pill("outer"));
    act(() => {
      pill("inner").focus();
    });
    fireEvent.keyDown(pill("inner"), { key: "ArrowLeft", altKey: true });
    expect(pill("inner").dataset["level"]).toBe("0");
    fireEvent.keyDown(pill("inner"), { key: "ArrowRight", altKey: true });
    expect(pill("inner").dataset["level"]).toBe("1");
    fireEvent.keyDown(pill("inner"), { key: "Delete" });
    expect(drawnPills()).toEqual(["second", "outer", "perm"]);
    expect(document.activeElement).toBe(pill("perm"));
  });

  it("never lets Delete on a pill reach the canvas", () => {
    const onKeyDown = vi.fn();
    document.addEventListener("keydown", onKeyDown);
    const { edits } = show({ view: "open" });
    fireEvent.keyDown(pill("perm"), { key: "Delete" });
    expect(edits).toHaveBeenCalledTimes(1);
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(pill("second"), { key: "x" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", onKeyDown);
  });
});

describe("dragging a pill", () => {
  const drag = (id: string, dx: number, dy: number, more = {}) => {
    fireEvent.pointerDown(pill(id), { button: 0, clientX: 100, clientY: 100, ...more });
    fireEvent.pointerMove(window, { clientX: 100 + dx, clientY: 100 + dy });
  };
  const drop = () => {
    fireEvent.pointerUp(window);
  };

  it("shows the outcome on the way and counts once, when it is let go", () => {
    const { edits } = show({ view: "open" });
    drag("perm", 0, -30);
    expect(drawnPills()).toEqual(["outer", "inner", "perm", "second"]);
    expect(pill("perm").closest("li")?.hasAttribute("data-dragged")).toBe(true);
    expect(edits).not.toHaveBeenCalled();
    drop();
    expect(edits).toHaveBeenCalledTimes(1);
    expect(drawnPills()).toEqual(["outer", "inner", "perm", "second"]);
    expect(shell().querySelector("[data-dragged]")).toBeNull();
  });

  it("puts a test into the one above to the right, and takes it out to the left", () => {
    const [a, b] = [
      { id: "a", type: "kfold", label: "A" },
      { id: "b", type: "loo", label: "B" },
    ];
    show({ view: "open", pills: [a, b] });
    drag("b", 24, 0);
    drop();
    expect(pill("b").dataset["level"]).toBe("1");
    drag("b", -24, 0);
    drop();
    expect(pill("b").dataset["level"]).toBe("0");
  });

  it("is a click up to 4 px, and no click after more", () => {
    const onPickPill = vi.fn();
    const { edits } = show({ view: "open", onPickPill });
    drag("second", 4, 0);
    expect(shell().querySelector("[data-dragged]")).toBeNull();
    drop();
    fireEvent.click(pill("second"), { detail: 1 });
    expect(onPickPill).toHaveBeenCalledTimes(1);
    drag("second", 0, 30);
    drop();
    fireEvent.click(pill("second"), { detail: 1 });
    expect(onPickPill).toHaveBeenCalledTimes(1);
    expect(edits).toHaveBeenCalledTimes(1);
  });

  it("goes back on Esc, and does not start with another button", () => {
    const { edits } = show({ view: "open" });
    drag("perm", 0, -30);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(drawnPills()).toEqual(["outer", "inner", "second", "perm"]);
    drop();
    drag("perm", 0, -30, { button: 2 });
    drop();
    expect(edits).not.toHaveBeenCalled();
  });
});

describe("states", () => {
  const withStatus = (...statuses: (NodeStatus | undefined)[]): ShellPill[] =>
    statuses.map((status, i) => ({
      id: String(i),
      type: "loo",
      label: `Test ${String(i)}`,
      status,
    }));
  const badges = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>("[data-badge]")].map((el) => el.dataset["badge"]);
  /** Badges on the card itself, not on a pill. */
  const cardBadges = () =>
    badges(shell()).slice(
      badges(shell().querySelector("ul") ?? document.createElement("ul")).length,
    );

  it.each([
    ["locked", [WARNING, LOCKED, WAIT]],
    ["wait", [WARNING, WAIT, undefined]],
    ["warning", [undefined, WARNING]],
    [undefined, [undefined]],
  ] as const)("shows %s on the folded node", (expected, statuses) => {
    show({ view: "folded", pills: withStatus(...statuses) });
    expect(cardBadges()).toEqual(expected === undefined ? [] : [expected]);
  });

  it("shows each pill's own state when open, and only the node's own on the card", () => {
    show({ view: "open", pills: withStatus(WARNING, LOCKED), status: WAIT });
    const list = within(shell()).getByRole("list");
    expect(badges(list)).toEqual(["warning", "locked"]);
    expect(cardBadges()).toEqual(["wait"]);
    fireEvent.click(screen.getByRole("button", { name: "Waits for Run" }));
    expect(WAIT.onTrigger).toHaveBeenCalledTimes(1);
  });

  it('writes "3 / 5" on the running pill and fills the outline around card and pills', () => {
    show({
      view: "open",
      pills: [
        {
          id: "a",
          type: "kfold",
          label: "5-fold",
          value: "RMSECV",
          progress: { done: 3, total: 5 },
        },
        { id: "b", type: "loo", label: "LOO", status: WARNING },
      ],
    });
    expect(pill("a").textContent).toBe("5-fold3 / 5");
    const fill = shell().querySelector("[data-run-progress]");
    expect(Number(fill?.getAttribute("stroke-dashoffset"))).toBeCloseTo(40);
    expect(shell().querySelector("[data-shell-outline]")?.getAttribute("d")).toBe(
      fill?.getAttribute("d"),
    );
    expect(cardBadges()).toEqual([]);
  });
});

describe("pills that slide while one is dragged", () => {
  const slide = vi.fn();
  beforeEach(() => {
    slide.mockClear();
    (HTMLElement.prototype as { animate?: unknown }).animate = slide;
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    delete document.documentElement.dataset["motion"];
  });
  const dragUp = () => {
    fireEvent.pointerDown(pill("perm"), { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 70 });
    fireEvent.pointerUp(window);
  };

  it("slides the rows that change places from where they were", () => {
    show({ view: "open" });
    dragUp();
    expect(slide).toHaveBeenCalledTimes(2);
    const from = (slide.mock.calls as [Keyframe[]][]).map(([frames]) => frames[0]?.translate);
    expect(from.sort()).toEqual(["0 -28px", "0 28px"]);
  });

  it.each(["system", "app"])("jumps with reduced motion (%s)", (setting) => {
    if (setting === "system") spy.reduced = true;
    else document.documentElement.dataset["motion"] = "reduced";
    show({ view: "open" });
    dragUp();
    expect(drawnPills()).toEqual(["outer", "inner", "perm", "second"]);
    expect(slide).not.toHaveBeenCalled();
  });

  it("does not slide for a key", () => {
    show({ view: "open" });
    fireEvent.keyDown(pill("perm"), { key: "ArrowUp", altKey: true });
    expect(drawnPills()).toEqual(["outer", "inner", "perm", "second"]);
    expect(slide).not.toHaveBeenCalled();
  });

  it("points at the dragged pill only, not at those that pass under the pointer", () => {
    const onHoverPill = vi.fn();
    show({ view: "open", onHoverPill });
    fireEvent.pointerDown(pill("perm"), { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 70 });
    fireEvent.pointerEnter(pill("second").closest("li") as HTMLElement);
    expect(onHoverPill).not.toHaveBeenCalled();
    fireEvent.pointerEnter(pill("perm").closest("li") as HTMLElement);
    expect(onHoverPill).toHaveBeenCalledTimes(1);
  });
});

describe("a fixed set of pills", () => {
  const VALUES: readonly ShellPill[] = [
    { id: "a", type: "value", label: "SNV" },
    { id: "b", type: "value", label: "MSC" },
  ];

  it("can be moved, but none removed or copied", () => {
    const { edits } = show({ view: "open", pills: VALUES, fixedSet: true });
    expect(shell().querySelector("[data-remove]")).toBeNull();
    expect(pill("a").getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown");
    fireEvent.keyDown(pill("a"), { key: "Delete" });
    fireEvent.keyDown(pill("a"), { key: "d", ctrlKey: true });
    expect(edits).not.toHaveBeenCalled();
    fireEvent.keyDown(pill("a"), { key: "ArrowDown", altKey: true });
    expect(drawnPills()).toEqual(["b", "a"]);
  });
});
