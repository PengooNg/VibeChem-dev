// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/ValidationFoldMap.test.tsx — the fold map, the settings, the limit note, the
// results and the warning about folds that both choose and judge (plan_phase7.md §6.3, §6.7).
import "@/i18n";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type FoldMapData, ValidationFoldMap } from "./ValidationFoldMap";

afterEach(cleanup);

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** 10 samples whose `row_index` starts at 100; the last two are the test set, two folds. */
const MAP: FoldMapData = {
  rows: range(100, 110),
  test: [108, 109],
  folds: [
    { fold: 0, repeat: 0, train: range(104, 108), validation: range(100, 104) },
    { fold: 1, repeat: 0, train: range(100, 104), validation: range(104, 108) },
  ],
};

function show(more: Partial<ComponentProps<typeof ValidationFoldMap>> = {}) {
  return render(<ValidationFoldMap map={MAP} fits={11} {...more} />).container;
}
const pathOf = (container: HTMLElement, role: string) =>
  container.querySelector(`path[data-role="${role}"]`)?.getAttribute("d") ?? null;
/** The [first sample, row, count] of each rectangle of a role. */
const cells = (container: HTMLElement, role: string) =>
  [...(pathOf(container, role) ?? "").matchAll(/M(\d+) ([\d.]+)h(\d+)/g)].map((m) => [
    Number(m[1]),
    Math.floor(Number(m[2])),
    Number(m[3]),
  ]);

describe("fold map", () => {
  it("draws samples across and folds down, by row_index", () => {
    const container = show();
    expect(cells(container, "validation")).toEqual([
      [0, 0, 4],
      [4, 1, 4],
    ]);
    expect(cells(container, "train")).toEqual([
      [4, 0, 4],
      [0, 1, 4],
    ]);
    // Two bands a row, so the test set can be told without colour.
    expect(cells(container, "test")).toEqual([
      [8, 0, 2],
      [8, 0, 2],
      [8, 1, 2],
      [8, 1, 2],
    ]);
    expect(
      screen.getByRole("img", { name: /2 folds down, 10 samples across, 2 of them/ }),
    ).toBeDefined();
    const legend = container.querySelector("figcaption")?.textContent;
    expect(legend).toBe("TrainValidationTest10 samples across");
  });

  it("shows one row for a test set without folds", () => {
    const container = show({ map: { ...MAP, folds: [] } });
    expect(cells(container, "train")).toEqual([[0, 0, 8]]);
    expect(pathOf(container, "validation")).toBeNull();
  });

  it("counts the folds and samples it does not draw", () => {
    const rows = range(0, 2500);
    const folds = rows.map((r) => ({
      fold: r,
      repeat: 0,
      train: rows.slice(0, 5),
      validation: [r],
    }));
    const container = show({ map: { rows, test: [], folds } });
    expect(screen.getByText("2,480 more folds")).toBeDefined();
    expect(screen.getByText("1 in 3 drawn")).toBeDefined();
    expect(container.querySelector("figure svg")?.getAttribute("viewBox")).toBe("0 0 834 20");
  });

  it("asks for data when there is none", () => {
    show({ map: null });
    expect(screen.getByText("Connect data to see the folds.")).toBeDefined();
  });
});

describe("fits and limit", () => {
  it("says how many fits there are and whether they run by themselves", () => {
    show({ autoRun: { limit: 399, waits: false } });
    expect(screen.getByText("11 fits in total")).toBeDefined();
    expect(screen.getByText("Runs by itself up to 399 rounds with this data.")).toBeDefined();
    cleanup();
    show({ fits: 12600, autoRun: { limit: 399, waits: true } });
    expect(screen.getByText("12,600 fits in total")).toBeDefined();
    expect(screen.getByText("Will wait for Run.")).toBeDefined();
  });
});

describe("settings", () => {
  const TEST_SET = { method: "random", share: 0.25, column: "" } as const;
  const FOLDS = { scheme: "kfold", column: "" } as const;
  const values = (select: HTMLElement) =>
    within(select)
      .getAllByRole<HTMLOptionElement>("option")
      .map((o) => o.value);

  it("offers every way to draw a test set and every fold scheme", () => {
    const [onTestSetChange, onFoldsChange] = [vi.fn(), vi.fn()];
    show({ testSet: TEST_SET, onTestSetChange, folds: FOLDS, onFoldsChange });
    const method = screen.getByLabelText("Test set");
    expect(values(method)).toEqual([
      "random",
      "by_group",
      "from_column",
      "kennard_stone",
      "spxy",
      "duplex",
    ]);
    fireEvent.change(method, { target: { value: "spxy" } });
    expect(onTestSetChange).toHaveBeenCalledWith({ ...TEST_SET, method: "spxy" });
    const scheme = screen.getByLabelText("Folds");
    expect(values(scheme)).toEqual([
      "kfold",
      "venetian",
      "contiguous",
      "loo",
      "repeated_kfold",
      "group_kfold",
      "monte_carlo",
      "from_column",
    ]);
    // Names, not keys that were not found.
    expect(scheme.textContent).not.toContain("blocks.");
    expect(method.textContent).not.toContain("blocks.");
    fireEvent.change(scheme, { target: { value: "loo" } });
    expect(onFoldsChange).toHaveBeenCalledWith({ ...FOLDS, scheme: "loo" });
  });

  it("changes the share once, when the slider is let go", () => {
    const onTestSetChange = vi.fn();
    show({ testSet: TEST_SET, onTestSetChange });
    const slider = screen.getByRole("slider", { name: "Share held out" });
    fireEvent.change(slider, { target: { value: "30" } });
    fireEvent.change(slider, { target: { value: "35" } });
    expect(screen.getByRole("status").textContent).toBe("35\u2009%");
    expect(onTestSetChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    fireEvent.blur(slider);
    expect(onTestSetChange.mock.calls).toEqual([[{ ...TEST_SET, share: 0.35 }]]);
  });

  it("asks for the column instead of a share, and keeps one the data lost", () => {
    const onTestSetChange = vi.fn();
    const testSet = { method: "from_column", share: 0.25, column: "gone" } as const;
    show({ testSet, onTestSetChange, columns: ["set", "batch"] });
    expect(screen.queryByRole("slider")).toBeNull();
    const column = screen.getByLabelText<HTMLSelectElement>("Column");
    expect(column.value).toBe("gone");
    fireEvent.change(column, { target: { value: "set" } });
    expect(onTestSetChange).toHaveBeenCalledWith({ ...testSet, column: "set" });
  });
});

describe("results", () => {
  const RESULTS = [
    { id: "c1", label: "MSC", lv: 4, innerError: 0.20544, outerError: 0.2281, winner: true },
    { id: "c2", label: null, lv: 6, innerError: 0.2228, outerError: null },
  ];

  it("lists the combinations, the winner marked, with the inner error said to choose", () => {
    const onUse = vi.fn();
    show({ results: RESULTS, yUnit: "%", onUse });
    const [, first, second] = screen.getAllByRole("row");
    expect(screen.getByRole("columnheader", { name: /Inner error/ }).textContent).toBe(
      "Inner error (%)used for choosing",
    );
    if (first === undefined || second === undefined) throw new Error("two rows expected");
    expect(within(first).getByRole("img", { name: "Best" })).toBeDefined();
    expect(
      within(first)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["4", "0.205", "0.228", "Use this"]);
    expect(within(second).getByRole("rowheader").textContent).toBe("no preprocessing");
    expect(within(second).getAllByRole("cell")[2]?.textContent).toBe("–");
    fireEvent.click(screen.getByRole("button", { name: "Use this: no preprocessing" }));
    expect(onUse).toHaveBeenCalledWith("c2");
  });

  it("warns when the folds did not all choose the same", () => {
    const container = show({ results: RESULTS, agreement: { chosen: 4, folds: 5 } });
    expect(screen.getByText("chosen in 4 of 5 folds").dataset["agreement"]).toBe("split");
    expect(container.querySelector("[data-agreement] svg")).not.toBeNull();
    cleanup();
    show({ results: RESULTS, agreement: { chosen: 5, folds: 5 } });
    expect(screen.getByText("chosen in 5 of 5 folds").dataset["agreement"]).toBe("full");
  });

  it("offers inner folds when the same folds choose and judge", () => {
    const onAddInner = vi.fn();
    show({ onAddInner });
    expect(
      screen.getByText(
        "The same folds choose and judge, so the error looks slightly too good. Add folds inside.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Add inner 5-fold" }));
    expect(onAddInner).toHaveBeenCalledTimes(1);
    cleanup();
    show();
    expect(screen.queryByText(/The same folds choose/)).toBeNull();
  });
});
