// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/ValidationFoldMap.test.tsx — the fold map, the note about a large calculation, the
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
  return render(<ValidationFoldMap map={MAP} {...more} />).container;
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
    expect(legend).toBe("Each row is one fold, each column one sample.TrainingValidationTest");
  });

  it("shows one row for a test set without folds", () => {
    const container = show({ map: { ...MAP, folds: [] } });
    expect(cells(container, "train")).toEqual([[0, 0, 8]]);
    expect(pathOf(container, "validation")).toBeNull();
  });

  it("counts the folds it does not draw, and thins out many samples", () => {
    const rows = range(0, 2500);
    const folds = rows.map((r) => ({
      fold: r,
      repeat: 0,
      train: rows.slice(0, 5),
      validation: [r],
    }));
    const container = show({ map: { rows, test: [], folds } });
    expect(screen.getByText("2,480 more folds")).toBeDefined();
    expect(container.querySelector("figure svg")?.getAttribute("viewBox")).toBe("0 0 834 20");
  });
});

it("says what to do only when a large calculation waits", () => {
  show({ waits: true });
  expect(screen.getByText(/Press Run to start it/)).toBeDefined();
  cleanup();
  const container = show({ map: null });
  expect(container.textContent).toBe("");
});

describe("before a run", () => {
  const plan = () => screen.getByTestId("fold-plan");

  it("says how many folds and what share of the samples will run, over a sketch", () => {
    const container = show({ map: null, plan: { folds: 4, testShare: 0.25 } });
    expect(plan().textContent).toMatch(
      /^4 folds will run\. 25 % of the samples are held out as the test set\./,
    );
    expect(screen.getByRole("img", { name: /^Sketch/ })).toBeDefined();
    expect(cells(container, "test")).toHaveLength(8); // two bands in each of four rows
    expect(cells(container, "test")[0]).toEqual([30, 0, 10]);
    expect(cells(container, "validation")).toHaveLength(4);
  });

  it("does not make up what the data decide", () => {
    show({ map: null, plan: { folds: null, testShare: null } });
    expect(plan().textContent).toMatch(
      /^The number of folds depends on the data\. A column says which samples are the test set\./,
    );
    cleanup();
    show({ map: null, plan: { folds: 0, testShare: 0.4 } });
    expect(plan().textContent).toMatch(/^40 % of the samples/);
  });

  it("gives way to the folds of the run", () => {
    show({ plan: { folds: 2, testShare: 0 } });
    expect(screen.queryByTestId("fold-plan")).toBeNull();
    expect(screen.getByRole("img", { name: /2 folds down/ })).toBeDefined();
  });
});

it("says on one line how much there is to calculate, also before a run", () => {
  show({ map: null, job: { fits: 6, values: 252_000, rounds: 999 } });
  expect(screen.getByTestId("job-size").textContent).toBe(
    "6 fits in total252,000 values to calculateRuns by itself up to 999 rounds with this data",
  );
  cleanup();
  show({ map: null, job: { fits: 1, values: 42_000, rounds: null } });
  expect(screen.getByTestId("job-size").textContent).toBe(
    "1 fit in total42,000 values to calculate",
  );
});

describe("results", () => {
  const RESULTS = [
    { id: "c1", label: "MSC", lv: 4, innerError: 0.20544, outerError: 0.23, winner: true },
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
    ).toEqual(["4", "0.205", "0.230", "Use this"]);
    expect(within(second).getByRole("rowheader").textContent).toBe("No preprocessing");
    expect(within(second).getAllByRole("cell")[2]?.textContent).toBe("–");
    fireEvent.click(screen.getByRole("button", { name: "Use this: No preprocessing" }));
    expect(onUse).toHaveBeenCalledWith("c2");
  });

  it("warns when the folds did not all choose the same", () => {
    const container = show({ results: RESULTS, agreement: { chosen: 4, folds: 5 } });
    expect(screen.getByText("Chosen in 4 of 5 folds").dataset["agreement"]).toBe("split");
    expect(container.querySelector("[data-agreement] svg")).not.toBeNull();
    cleanup();
    show({ results: RESULTS, agreement: { chosen: 5, folds: 5 } });
    expect(screen.getByText("Chosen in 5 of 5 folds").dataset["agreement"]).toBe("full");
  });

  it("offers inner folds when the same folds choose and judge", () => {
    const onAddInner = vi.fn();
    show({ onAddInner });
    expect(
      screen.getByText(
        "The same folds choose the best combination and judge it, so the error looks slightly too good. Add folds inside.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Add 5 folds inside" }));
    expect(onAddInner).toHaveBeenCalledTimes(1);
    cleanup();
    show({ onAddInner, testSetChooses: true });
    expect(screen.getByText("Test set cannot choose — add folds inside.")).toBeDefined();
    expect(screen.queryByText(/The same folds choose/)).toBeNull();
    cleanup();
    show();
    expect(screen.queryByText(/The same folds choose/)).toBeNull();
  });
});
