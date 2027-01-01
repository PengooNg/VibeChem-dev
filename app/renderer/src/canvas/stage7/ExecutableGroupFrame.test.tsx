// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/ExecutableGroupFrame.test.tsx — how many combinations a group makes,
// checked against writing them all out, and its frame (plan_phase7.md §6.7).
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CARD_HEIGHT, CARD_WIDTH } from "../nodeGeometry";
import { ExecutableGroupFrame } from "./ExecutableGroupFrame";
import {
  countGroupCombinations,
  type ExecutableGroup,
  type GroupKind,
  groupLayout,
  type GroupMember,
} from "./groupCombinations";

afterEach(cleanup);

const member = (id: string, more: Partial<GroupMember> = {}): GroupMember => ({
  id,
  label: id.toUpperCase(),
  ...more,
});
const group = (
  kind: GroupKind,
  members: readonly GroupMember[],
  options: Partial<ExecutableGroup> = {},
): ExecutableGroup => ({ id: kind, kind, members, ...options });
const plain = (count: number) => Array.from({ length: count }, (_, i) => member(`m${String(i)}`));

const SNV = member("snv");
const MSC = member("msc");
const SG6 = member("sg", { tries: 6 });
const SCALE = member("scale", { scaling: true });

/** Every chain of a group, written out step by step: slow, and independent of the formula. */
function chains(g: ExecutableGroup): Set<string> {
  const { allow_skip = true, scaling_last = true, allow_none = false, ties = [] } = g;
  const waysOf = (m: GroupMember): string[] =>
    m.group === undefined
      ? Array.from({ length: m.tries ?? 1 }, (_, i) => `${m.id}${String(i)} `)
      : [...chains(m.group)];
  const found = new Set<string>();
  if (g.kind === "one_of") {
    for (const m of g.members) for (const way of waysOf(m)) found.add(way);
    if (allow_none) found.add("");
    return found;
  }
  if (g.kind === "best_of" && ties.length > 0) {
    // Tied steps are one step: an "All of" in their place, a scaling one when it ends with scaling.
    const [first = "", second = ""] = ties[0] ?? [];
    const [a, b] = [first, second].map((id) => g.members.find((m) => m.id === id));
    if (a === undefined || b === undefined) throw new Error("a tie of a stranger");
    const both = member(`${first}+${second}`, {
      group: group("all_of", [a, b]),
      scaling: b.scaling === true,
    });
    const members = g.members.flatMap((m) => (m === a ? [both] : m === b ? [] : [m]));
    const rename = (id: string) => (id === first || id === second ? both.id : id);
    const left = ties.slice(1).map(([x, y]) => [rename(x), rename(y)] as const);
    if (members.length === 1) return new Set(chains(group("all_of", members)));
    return chains({ ...g, members, ties: left });
  }
  const visit = (rest: readonly GroupMember[], chain: string, scaled: boolean) => {
    if (rest.length === 0 || (g.kind === "best_of" && allow_skip)) found.add(chain);
    const next = g.kind === "all_of" ? rest.slice(0, 1) : rest;
    for (const m of next) {
      if (g.kind === "best_of" && scaling_last && scaled && m.scaling !== true) continue;
      for (const way of waysOf(m)) {
        const others = rest.filter((other) => other !== m);
        visit(others, chain + way, scaled || m.scaling === true);
      }
    }
  };
  visit(g.members, "", false);
  return found;
}

describe("countGroupCombinations", () => {
  it.each([
    ["SNV, Savitzky–Golay × 6, scaling: any order", 71, [SNV, SG6, SCALE], { scaling_last: false }],
    ["the same with scaling last", 40, [SNV, SG6, SCALE], {}],
    ["the same without scaling", 20, [SNV, SG6], {}],
    ["two kinds of scaling, last", 60, [SNV, SG6, { ...SCALE, tries: 2 }], {}],
  ])("Best of %s: %i", (_name, expected, members, options) => {
    const best = group("best_of", members, options);
    expect(countGroupCombinations(best)).toBe(expected);
    expect(chains(best).size).toBe(expected);
  });

  it.each<[string, number, [string, string][], Partial<ExecutableGroup>]>([
    ["SNV → Savitzky–Golay, scaling free", 20, [["snv", "sg"]], { scaling_last: false }],
    ["the same with scaling last", 14, [["snv", "sg"]], {}],
    ["all tied, which is All of", 6, [["snv", "sg"], ["sg", "scale"]], {}],
    ["Savitzky–Golay → scaling", 14, [["sg", "scale"]], {}],
    ["nothing left out", 6, [["snv", "sg"]], { allow_skip: false }],
  ])("Best of with ties, %s: %i", (_name, expected, ties, options) => {
    const best = group("best_of", [SNV, SG6, SCALE], { ties, ...options });
    expect(countGroupCombinations(best)).toBe(expected);
    expect(chains(best).size).toBe(expected);
  }); // prettier-ignore

  it("leaves out a tie that cannot hold beside those before it, as the engine does", () => {
    const count = (ties: [string, string][]) =>
      countGroupCombinations(group("best_of", [SNV, SG6, MSC], { ties }));
    const one = count([["snv", "sg"]]);
    expect(count([["snv", "sg"], ["sg", "snv"]])).toBe(one); // prettier-ignore
    expect(count([["snv", "sg"], ["snv", "msc"]])).toBe(one); // prettier-ignore
    expect(count([["snv", "sg"], ["msc", "sg"]])).toBe(one); // prettier-ignore
  });

  it("keeps a group that ends with scaling behind the others", () => {
    const scaled = member("scaled", { group: group("all_of", [SNV, SCALE]) });
    // Each alone, both in the one order, none.
    expect(countGroupCombinations(group("best_of", [scaled, member("sg")]))).toBe(4);
  });

  it("All of SNV, Savitzky–Golay × 6, scaling: 6", () => {
    expect(countGroupCombinations(group("all_of", [SNV, SG6, SCALE]))).toBe(6);
  });

  it.each([
    [3, 16],
    [4, 65],
    [5, 326],
    [6, 1957],
  ])("Best of %i plain steps in any order: %i", (steps, expected) => {
    const best = group("best_of", plain(steps));
    expect(countGroupCombinations(best)).toBe(expected);
    expect(chains(best).size).toBe(expected);
  });

  it('"SNV with Savitzky–Golay, or MSC": 2', () => {
    const together = member("both", { group: group("all_of", [SNV, member("sg")]) });
    expect(countGroupCombinations(group("one_of", [together, MSC]))).toBe(2);
  });

  it.each<[string, ExecutableGroup]>([
    ["no skipping", group("best_of", [SNV, SG6, SCALE], { allow_skip: false })],
    ["One of with none", group("one_of", [SNV, SG6], { allow_none: true })],
    [
      "an optional choice inside Best of",
      group("best_of", [
        member("pick", { group: group("one_of", [SNV, MSC], { allow_none: true }) }),
        member("sg", { tries: 3 }),
        SCALE,
      ]),
    ],
    [
      "an optional choice where nothing may be skipped",
      group(
        "best_of",
        [
          member("pick", { group: group("one_of", [SNV, MSC], { allow_none: true }) }),
          member("sg", { tries: 3 }),
        ],
        { allow_skip: false },
      ),
    ],
    [
      "Best of inside All of",
      group("all_of", [member("best", { group: group("best_of", [SNV, SG6]) }), SCALE]),
    ],
  ])("equals the chains written out: %s", (_name, g) => {
    expect(countGroupCombinations(g)).toBe(chains(g).size);
  });

  it("is 0 for an empty group", () => {
    expect(countGroupCombinations(group("best_of", []))).toBe(0);
  });
});

describe("groupLayout", () => {
  const card = { width: CARD_WIDTH, height: CARD_HEIGHT };
  it("makes an empty frame as high as one with a card, to drop one into", () => {
    expect(groupLayout("best_of", []).height).toBe(groupLayout("best_of", [card]).height);
  });
  it.each<GroupKind>(["best_of", "one_of", "all_of"])("keeps %s members inside, apart", (kind) => {
    const { width, height, members } = groupLayout(kind, [card, { width: 156, height: 142 }, card]);
    for (const [i, m] of members.entries()) {
      expect(m.left).toBeGreaterThan(0);
      expect(m.top).toBeGreaterThan(30); // below the title
      expect(m.left + m.width).toBeLessThan(width);
      expect(m.top + m.height).toBeLessThan(height);
      const before = members[i - 1];
      if (before === undefined) continue;
      if (kind === "one_of") expect(m.top).toBeGreaterThan(before.top + before.height);
      else expect(m.left).toBeGreaterThan(before.left + before.width);
    }
  });
});

describe("ExecutableGroupFrame", () => {
  function show(more: Partial<ComponentProps<typeof ExecutableGroupFrame>> = {}) {
    const spies = { onFoldedChange: vi.fn(), onViewChange: vi.fn(), onUse: vi.fn() };
    const { container } = render(
      <ExecutableGroupFrame
        group={group("best_of", [SNV, SG6, { ...SCALE, tries: 2 }])}
        folded={false}
        view="auto"
        renderMember={(m) => <span>{m.label}</span>}
        {...spies}
        {...more}
      />,
    );
    return { ...spies, container };
  }
  const links = (container: HTMLElement) => container.querySelectorAll("[data-link]").length;

  it("draws Best of side by side with its combinations and no wires", () => {
    const { container } = show();
    expect(screen.getByText("60 combinations")).toBeDefined();
    expect(screen.getByText("SNV")).toBeDefined();
    expect(container.querySelector("[data-frame]")?.getAttribute("stroke-dasharray")).toBe("6 5");
    expect(links(container)).toBe(0);
  });

  it("forks One of to and from every option", () => {
    const { container } = show({ group: group("one_of", [SNV, MSC, member("sg")]) });
    expect(screen.getByText("3 options")).toBeDefined();
    expect(links(container)).toBe(6);
  });

  it("wires All of from left to right: one unit, or what is open inside it", () => {
    const { container } = show({ group: group("all_of", [SNV, SCALE]) });
    expect(container.querySelector("[data-count]")?.textContent).toBe("1 unit");
    expect(links(container)).toBe(1);
    cleanup();
    show({ group: group("all_of", [SNV, SG6, SCALE]) });
    expect(screen.getByText("6 combinations")).toBeDefined();
  });

  it("draws an arrow for each tie of a Best of, and counts them", () => {
    const { container } = show({
      group: group("best_of", [SNV, SG6, MSC], { ties: [["sg", "snv"], ["x", "snv"]] }), // prettier-ignore
    });
    const ties = [...container.querySelectorAll("[data-tie]")];
    expect(ties.map((tie) => tie.getAttribute("data-tie"))).toEqual(["sg>snv"]);
    expect(screen.getByText("20 combinations")).toBeDefined();
  });

  it("refuses more than 1,000 combinations and says what to do, also what to tie", () => {
    const { container } = show({ group: group("best_of", plain(6)) });
    expect(screen.getByText("1,957 combinations")).toBeDefined();
    const text = "1,957 combinations; the limit is 1,000. Remove a node or some values to try.";
    const badge = container.querySelector("[data-badge='locked']");
    expect(badge?.getAttribute("aria-label")).toBe(
      `${text} Tie related steps with a wire to reduce combinations.`,
    );
    cleanup();
    // Nothing is left to tie in a One of.
    show({ group: group("one_of", [member("a", { tries: 1957 }), SNV]) });
    expect(screen.queryByRole("button", { name: /Tie related/ })).toBeNull();
  });

  it.each<[GroupKind, boolean]>([
    ["best_of", true],
    ["one_of", true],
    ["all_of", false],
  ])("%s with one member asks for another: %s", (kind, locked) => {
    show({ group: group(kind, [SNV]) });
    const badge = screen.queryByRole("button", { name: "Drag two or more nodes in here." });
    expect(badge !== null).toBe(locked);
  });

  it("asks an empty frame for blocks inside it, and a One of with none as an option for one", () => {
    show({ group: group("all_of", []) });
    expect(screen.getByRole("button", { name: "Drag nodes in here." })).toBeDefined();
    expect(screen.getByText("Drag nodes in here.")).toBeDefined();
    cleanup();
    const { container } = show({ group: group("one_of", [SNV], { allow_none: true }) });
    expect(container.querySelector("[data-badge]")).toBeNull();
  });

  it("has a button for its options, and shows what is held over it", () => {
    const onSettings = vi.fn();
    const { container } = show({ onSettings, settingsOpen: true, dropTarget: "joins" });
    const button = screen.getByRole("button", { name: "Settings of Best of" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button);
    expect(onSettings).toHaveBeenCalledOnce();
    const frame = container.querySelector("[data-frame]");
    expect(frame?.getAttribute("stroke")).toBe("var(--focus)");
    expect(frame?.getAttribute("stroke-dasharray")).toBeNull();
  });

  it("says when its pills open and close while folded", () => {
    const onOpenChange = vi.fn();
    show({ folded: true, view: "open", onOpenChange });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it("keeps a member's lock visible when folded", () => {
    const status = { kind: "locked" as const, text: "Connect data" };
    const { container } = show({
      folded: true,
      group: group("best_of", [SNV, { ...MSC, status }]),
    });
    expect(container.querySelector("[data-badge]")?.getAttribute("data-badge")).toBe("locked");
  });

  it("folds from its title into a pill node, and unfolds from there", () => {
    const { onFoldedChange } = show();
    fireEvent.click(screen.getByRole("button", { name: "Best of" }));
    expect(onFoldedChange).toHaveBeenCalledWith(true);
    cleanup();
    const again = show({ folded: true, view: "open" });
    expect(screen.getByTestId("pill-node").getAttribute("data-open")).toBe("true");
    expect(screen.getByText("×6")).toBeDefined();
    // The name stays the title; the count is the line under it.
    expect(screen.getByTestId("node-summary").textContent).toBe("60 combinations");
    fireEvent.doubleClick(screen.getByRole("button", { name: "Best of, 3 items" }));
    expect(again.onFoldedChange).toHaveBeenCalledWith(false);
  });

  it("shows the winner after a run and offers to use it", () => {
    const onUse = vi.fn();
    show({ winner: { label: "MSC", onUse } });
    expect(screen.getByTitle("Best after the last run: MSC").textContent).toBe("MSC");
    const use = screen.getByRole("button", { name: "Use this: MSC" });
    expect(use.textContent).toBe("Use this");
    fireEvent.click(use);
    expect(onUse).toHaveBeenCalledTimes(1);
  });

  it("stands out when a Validation pill points at it, and steps back otherwise", () => {
    const { container } = show({ highlightedGroupIds: ["best_of"], dimmed: true });
    const frame = screen.getByTestId("exec-group");
    expect(frame.dataset["highlighted"]).toBe("true");
    expect(frame.className).not.toContain("opacity-40");
    expect(container.querySelector("[data-frame]")?.getAttribute("stroke-width")).toBe("2.4");
    cleanup();
    show({ highlightedGroupIds: ["other"], dimmed: true });
    expect(screen.getByTestId("exec-group").className).toContain("opacity-40");
  });
});

describe("the pills of a folded group", () => {
  const folded = (more: Partial<ComponentProps<typeof ExecutableGroupFrame>>) =>
    render(
      <ExecutableGroupFrame
        group={group("all_of", [SNV, MSC])}
        folded
        onFoldedChange={vi.fn()}
        view="open"
        onViewChange={vi.fn()}
        {...more}
      />,
    );
  const pill = (id: string) => document.querySelector(`[data-pill="${id}"]`) as HTMLElement;

  it("give the members in their new order, and never lose one", () => {
    const onReorder = vi.fn();
    folded({ onReorder });
    fireEvent.keyDown(pill("snv"), { key: "Delete" });
    expect(onReorder).not.toHaveBeenCalled();
    fireEvent.keyDown(pill("snv"), { key: "ArrowDown", altKey: true });
    expect(onReorder).toHaveBeenCalledWith(["msc", "snv"]);
    fireEvent.pointerDown(pill("msc"), { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: 0, clientY: -30 });
    fireEvent.pointerUp(window);
    expect(onReorder).toHaveBeenLastCalledWith(["msc", "snv"]);
  });

  it("cannot be moved where nothing takes the new order", () => {
    folded({});
    expect(pill("snv").getAttribute("aria-keyshortcuts")).toBeNull();
  });

  it("say which member is pointed at, by pointer or focus", () => {
    const onHoverMember = vi.fn();
    folded({ onHoverMember });
    fireEvent.pointerEnter(pill("msc").closest("li") as HTMLElement);
    fireEvent.pointerLeave(pill("msc").closest("li") as HTMLElement);
    fireEvent.focus(pill("snv"));
    expect(onHoverMember.mock.calls).toEqual([
      ["msc", true],
      ["msc", false],
      ["snv", true],
    ]);
  });

  it("fill the frame more when it is pointed out", () => {
    const fill = () => document.querySelector("[data-frame]")?.getAttribute("fill");
    folded({ folded: false, highlightedGroupIds: ["all_of"] });
    expect(fill()).toContain("12%");
    cleanup();
    folded({ folded: false });
    expect(fill()).toContain("6%");
  });
});
