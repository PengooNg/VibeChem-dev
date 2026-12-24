// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportTableEditor.test.tsx — roles set in the table itself, column facts and
// the folded spectral columns.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { create } from "zustand";

import "@/i18n";

import { type ColumnStat, type Draft, type Preview, suggestDraft } from "./importData";
import { ImportTableEditor } from "./ImportTableEditor";

const AXIS = Array.from({ length: 401 }, (_, i) => String(900 + 2 * i));
const stat = (
  name: string,
  type: ColumnStat["inferred_type"],
  change: Partial<ColumnStat> = {},
): ColumnStat => ({
  name,
  inferred_type: type,
  n_missing: 0,
  pct_missing: 0,
  n_unique: 60,
  min: null,
  max: null,
  duplicate_count: 0,
  problems: [],
  ...change,
});
const STATS = [
  stat("Sample", "text", { duplicate_count: 3, problems: ["duplicate_ids"] }),
  stat("Octane", "number", { min: 83.4, max: 89.6, n_missing: 6 }),
  stat("Farm", "category", { n_unique: 3 }),
  stat("Note", "text"),
];
const PREVIEW = {
  import_id: "imp_1",
  detected_format: "csv",
  n_rows: 60,
  n_columns: 405,
  columns: [...STATS.map((s) => s.name), ...AXIS],
  preview_rows: ["S1", "S2"].map((id) => [
    id,
    "85.3",
    "North",
    "ok",
    ...AXIS.map((_, i) => String(i)),
  ]),
  suggested_roles: {
    sample_id: "Sample",
    group_id: null,
    y: ["Octane"],
    class_label: null,
    metadata: ["Farm", "Note"],
    spectral_columns: { from: "900", to: "1700", count: 401, axis_unit: "nm" },
  },
  warnings: [],
  needs_interpolation: false,
  column_stats: [...STATS, ...AXIS.map((name) => stat(name, "number"))],
} as unknown as Preview;

const store = create<{ draft: Draft }>()(() => ({ draft: suggestDraft(PREVIEW) }));
function Host() {
  const draft = store((s) => s.draft);
  return (
    <ImportTableEditor
      draft={draft}
      onChange={(change) => {
        store.setState((s) => ({ draft: change(s.draft) }));
      }}
    />
  );
}
const role = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
const choose = (name: string | RegExp, value: string) => {
  fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
};
const tick = (name: string, shiftKey = false) => {
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }), { shiftKey });
};
const ranges = () => store.getState().draft.ranges.map((r) => r.name);

beforeEach(() => {
  store.setState({ draft: suggestDraft(PREVIEW) });
});
afterEach(cleanup);

describe("import table", () => {
  it("shows role, type and facts of each column", () => {
    render(<Host />);
    expect(["Sample", "Octane", "Farm", "Note"].map((name) => role(name).value)).toEqual([
      "sample_id",
      "y",
      "factor",
      "info",
    ]);
    const header = (name: string) => within(screen.getByTitle(name));
    expect(header("Sample").getByText("3 duplicate IDs")).toBeTruthy();
    expect(header("Octane").getByText("83.4 – 89.6")).toBeTruthy();
    expect(header("Octane").getByText("10% missing")).toBeTruthy();
    expect(header("Farm").getByText("category")).toBeTruthy();
    expect(header("Farm").getByText("3 values")).toBeTruthy();
    choose("Sample", "info"); // repeated values are a problem of an ID only
    expect(screen.queryByText("3 duplicate IDs")).toBeNull();
  });

  it("names a yes/no column and the problems of a column", () => {
    const stats = STATS.map((s) => {
      if (s.name === "Farm") return { ...s, inferred_type: "boolean" as const };
      return s.name === "Note" ? { ...s, problems: ["all_missing", "constant"] } : s;
    });
    const preview = { ...PREVIEW, column_stats: [...stats, ...PREVIEW.column_stats.slice(4)] };
    store.setState({ draft: suggestDraft(preview) });
    render(<Host />);
    expect(role("Farm").value).toBe("factor");
    expect(within(screen.getByTitle("Farm")).getByText("yes/no")).toBeTruthy();
    const note = within(screen.getByTitle("Note"));
    expect(note.getByText("No values")).toBeTruthy();
    expect(note.getByText("Same value in every row")).toBeTruthy();
  });

  it("makes a target a number or a class by what it holds, and lets the user switch", () => {
    render(<Host />);
    choose("Farm", "y");
    expect(store.getState().draft.columns[2]?.role).toBe("class_label");
    expect(role("Farm").selectedOptions[0]?.textContent).toBe("Target (Y)");
    fireEvent.click(screen.getByRole("button", { name: "Use as class" })); // Octane
    expect(store.getState().draft.columns[1]?.role).toBe("class_label");
    expect(store.getState().draft.columns[2]?.role).toBe("factor"); // one class column: Farm gives it up
  });

  it("folds the spectral columns into one, with a line per row, and unfolds them in parts", () => {
    render(<Host />);
    const folded = within(screen.getByTitle("900 … 1700"));
    expect(folded.getByText("number × 401")).toBeTruthy();
    expect(folded.getByText("∿ 900 … 1700")).toBeTruthy();
    const lines = screen.getAllByRole("img");
    expect(lines).toHaveLength(2);
    // The values rise from the first column to the last: from the bottom left to the top right.
    expect(lines[0]?.querySelector("path")?.getAttribute("d")).toMatch(
      /^M0\.0 18\.0L.*L120\.0 2\.0$/,
    );

    fireEvent.click(folded.getByRole("button", { name: "Expand" }));
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(role("998").value).toBe("features");
    expect(screen.queryByRole("combobox", { name: "1000" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more (351 hidden)" }));
    expect(role("1000").value).toBe("features");
    fireEvent.click(screen.getByRole("button", { name: "Fold" }));
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("cuts a range where a column leaves the features, and heals it when it comes back", () => {
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    choose("902", "skip");
    expect(ranges()).toEqual(["900–900", "904–1700"]);
    choose("902", "features");
    expect(ranges()).toEqual(["900–1700"]);
  });

  it("leaves out the whole run and takes it back, folded all the while", () => {
    render(<Host />);
    choose("900 … 1700", "skip");
    expect(ranges()).toEqual([]);
    expect(role("900 … 1700").value).toBe("skip");
    choose("900 … 1700", "features");
    expect(ranges()).toEqual(["900–1700"]);
  });

  it("sets the role of several ticked columns at once", () => {
    render(<Host />);
    tick("Octane");
    tick("Note", true); // Shift: Farm between them too
    const batch = screen.getByRole("combobox", { name: "Set 3 selected to …" });
    const option = (name: string) => within(batch).getByRole<HTMLOptionElement>("option", { name });
    expect(option("ID").disabled).toBe(true); // one column only
    fireEvent.change(batch, { target: { value: "skip" } });
    expect(
      store
        .getState()
        .draft.columns.slice(0, 4)
        .map((c) => c.role),
    ).toEqual(["sample_id", "skip", "skip", "skip"]);
    expect(screen.queryByRole("combobox", { name: /selected to/ })).toBeNull();
  });
});

describe("a very wide table", () => {
  it("shows its columns a page at a time", () => {
    const names = Array.from({ length: 450 }, (_, i) => `m${String(i)}`);
    store.setState({
      draft: suggestDraft({
        ...PREVIEW,
        columns: names,
        n_columns: names.length,
        preview_rows: [names.map(() => "1")],
        suggested_roles: {
          ...PREVIEW.suggested_roles,
          sample_id: null,
          y: [],
          metadata: names,
          spectral_columns: null,
        },
        column_stats: names.map((name) => stat(name, "number")),
      }),
    });
    render(<Host />);
    const shown = () => screen.getAllByRole("checkbox").length;
    expect(shown()).toBe(200);
    fireEvent.click(screen.getByRole("button", { name: "Show more (250 hidden)" }));
    expect(shown()).toBe(400);
    fireEvent.click(screen.getByRole("button", { name: "Show more (50 hidden)" }));
    expect(shown()).toBe(450);
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  }, 30_000); // role queries over 450 columns: over the 5 s default on a loaded machine
});
