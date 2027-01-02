// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PreviewView.test.tsx — each kind of live preview (DATA_MODEL.md §2.8) in the
// shared result viewers.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pickRows } from "./previewPayloads";
import { PreviewView } from "./PreviewView";
import { keepsSamples, type LivePreviewResponse } from "./useLivePreview";

const RESPONSE: LivePreviewResponse = {
  kind: "spectra_before_after",
  axis: [1000, 1100, 1200],
  axis_unit: "nm",
  before: [[0.1, 0.5, 0.3]],
  after: [[0.2, 0.4, 0.3]],
  after_axis: null,
  n_shown_rows: 1,
  n_total_rows: 1,
  sample_ids: ["s1"],
  warnings: [],
  elapsed_ms: 12.4,
};
const view = (data: Partial<LivePreviewResponse>, sameSamples?: boolean) =>
  render(<PreviewView preview={{ ...RESPONSE, ...data }} sameSamples={sameSamples} />);
const path = (series: string) =>
  document.querySelector(`path[data-series="${series}"]`)?.getAttribute("d") ?? "";
/** The x positions of a drawn line, of the 1000 units the plot is wide. */
const across = (series: string) =>
  [...path(series).matchAll(/[ML]([\d.]+) /g)].map((m) => Number(m[1]));

afterEach(cleanup);

describe("spectra", () => {
  it("draws before and after on the axis they share", () => {
    view({});
    expect(across("before")).toEqual([0, 500, 1000]);
    expect(across("after")).toEqual([0, 500, 1000]);
    expect(screen.queryByText(/samples for speed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Shuffle" })).toBeNull();
  });

  it("puts a cut spectrum where it was on the full axis", () => {
    view({ after_axis: [1100, 1200], after: [[0.5, 0.3]] });
    expect(across("before")).toEqual([0, 500, 1000]);
    expect(across("after")).toEqual([500, 1000]);
  });

  it("puts an interpolated spectrum, with more points, on its own axis", () => {
    view({ after_axis: [1000, 1050, 1100, 1150, 1200], after: [[1, 2, 3, 4, 5]] });
    expect(across("after")).toEqual([0, 250, 500, 750, 1000]);
  });

  it("breaks a line at a missing value", () => {
    view({ before: null, after: [[1, null, 2]] });
    expect(path("after")).not.toContain("L");
  });

  it("says how many of all the spectra it draws", () => {
    const rows = Array.from({ length: 200 }, () => [1, 2, 3]);
    view({ before: rows, after: rows, n_shown_rows: 200, n_total_rows: 2000 });
    expect(path("after").match(/M/g)).toHaveLength(150);
    const note = screen.getByText("Showing 150 of 2,000 samples for speed");
    expect(note.className.split(" ")).toContain("italic");
  });

  it("draws other samples on Shuffle, the same ones before and after, and keeps them", () => {
    // Every spectrum has a height of its own.
    const rows = Array.from({ length: 200 }, (_, i) => [i, i, i]);
    const response = { before: rows, after: rows, n_shown_rows: 200, n_total_rows: 2000 };
    const { rerender } = view(response);
    const first = path("after");
    fireEvent.click(screen.getByRole("button", { name: "Shuffle" }));
    const second = path("after");
    expect(second).not.toBe(first);
    expect(second.match(/M/g)).toHaveLength(150);
    expect(path("before")).toBe(second);
    rerender(<PreviewView preview={{ ...RESPONSE, ...response }} />); // another answer arrives
    expect(path("after")).toBe(second);
    fireEvent.click(screen.getByRole("button", { name: "Shuffle" }));
    expect(path("after")).not.toBe(second);
  });

  it("cannot shuffle what was not sent, as while a slider moves", () => {
    const rows = Array.from({ length: 20 }, () => [1, 2, 3]);
    view({ before: rows, after: rows, n_shown_rows: 20, n_total_rows: 2000 });
    expect(screen.getByText("Showing 20 of 2,000 samples for speed")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Shuffle" }).disabled).toBe(true);
  });

  it("picks different rows in their order, the same ones for the same seed", () => {
    const picked = pickRows(1000, 150, 1);
    expect(new Set(picked).size).toBe(150);
    expect(picked).toEqual([...picked].sort((a, b) => a - b));
    expect(Math.max(...picked)).toBeLessThan(1000);
    expect(pickRows(1000, 150, 1)).toEqual(picked);
    expect(pickRows(1000, 150, 2)).not.toEqual(picked);
    expect(pickRows(3, 150, 7)).toEqual([0, 1, 2]);
  });

  it("compares a spectrum with itself only while the samples are the same ones", () => {
    const hover = () => {
      const plot = screen.getByRole("img");
      vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 100));
      fireEvent(plot, new MouseEvent("pointermove", { bubbles: true, clientX: 100, clientY: 50 }));
    };
    view({});
    hover();
    expect(document.body.textContent).toMatch(/Before 0\.5After 0\.4/);
    cleanup();
    view({}, false); // e.g. averaged replicates
    hover();
    expect(document.body.textContent).not.toMatch(/Before 0\.5/);
    expect(keepsSamples("preprocess.snv")).toBe(true);
    expect(keepsSamples("data.average")).toBe(false);
  });
});

describe("the other kinds", () => {
  const box = (label: string, n: number) => ({
    label,
    n,
    min: 1,
    q1: 2,
    median: 3,
    q3: 4,
    max: 5,
    mean: 3,
    values: [1, 2, 3, 4, 5],
  });

  it("shows the split as a bar with counts and shares, its rule and its samples", () => {
    const { container } = view({
      kind: "split",
      split_counts: {
        n_train: 75,
        n_test: 25,
        n_total: 100,
        groups_respected: true,
        train_ids: ["a", "b"],
        test_ids: ["c"],
      },
    });
    expect(container.querySelector<HTMLElement>('[data-part="train"]')?.style.flexGrow).toBe("75");
    expect(screen.getByText("75 samples")).toBeTruthy();
    expect(screen.getByText("25%")).toBeTruthy();
    expect(screen.getByText(/always stay in the same part/)).toBeTruthy();
    expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual(["a", "c", "b", "–"]);
    expect(screen.getByText("Only the first 2 of 75 rows are loaded.")).toBeTruthy();
  });

  it("shows the finding, a box per group, the metrics and the table of a statistic", () => {
    view({
      kind: "stats",
      stats: {
        summary: "ttest_ind(octane): p = 0.01",
        metrics: { p_value: 0.01, statistic: null },
        groups: [box("a", 5), box("b", 2000)],
      },
      table: {
        columns: ["test", "group", "ci_low", "reject_h0"],
        rows: [
          ["ttest_ind", "a", "1", "True"],
          ["ttest_ind", "b", "2", "False"],
        ],
      },
    });
    expect(screen.queryByText(/ttest_ind/)).toBeNull(); // not for people
    expect(document.querySelectorAll("[data-box]")).toHaveLength(2);
    // Only 100 of the 2,000 values are sent: the box is the engine's, and no outlier is counted.
    expect(screen.getByText("2,000 values")).toBeTruthy();
    const said = screen.getByRole("img").getAttribute("aria-label") ?? "";
    expect(said).toContain("b, Median 3, Quartiles 2 to 4, Whiskers 1 to 5, Samples 2000");
    expect(said).not.toContain("utliers");
    expect(screen.getByText("p-value").nextElementSibling?.textContent).toBe("0.01000");
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Group",
      "CI, low end",
      "Significant",
    ]);
    expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      ...["a", "1", "Yes"],
      ...["b", "2", "No"],
    ]);
  });

  it("reads the boxes from a table of quartiles when the answer has no groups", () => {
    const five = (q1: string, q3: string) => ["group", "n", "min", q1, "median", q3, "max"];
    for (const columns of [five("q25", "q75"), five("q1", "q3")]) {
      view({ kind: "stats", table: { columns, rows: [["a", "5", "0", "1", "2", "3", "4"]] } });
      expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
        "a, Median 2, Quartiles 1 to 3, Whiskers 0 to 4, Samples 5",
      );
      cleanup();
    }
  });

  it("shows a table with its missing values, and the warnings", () => {
    const rows = [
      ["s1", "-1.5"],
      ["s2", ""],
    ];
    view({
      kind: "table",
      table: { columns: ["id", "v"], rows },
      warnings: [
        { code: "DATA_MISSING_VALUES_REMOVED", params: { count: 2 } },
        { code: "SOME_CODE", params: {} },
      ],
    });
    expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "s1",
      "-1.5",
      "s2",
      "–",
    ]);
    expect(screen.getByText(/left out because of missing values: 2/)).toBeTruthy();
    expect(screen.getByText("Check this result")).toBeTruthy(); // never a bare code
  });

  it("says when there is nothing to show", () => {
    view({ kind: "table" });
    expect(screen.getByText("There is nothing to show for these settings.")).toBeTruthy();
  });
});
