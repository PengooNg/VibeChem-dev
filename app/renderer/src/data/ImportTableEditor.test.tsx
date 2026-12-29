// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportTableEditor.test.tsx — roles set in the table itself, column facts and
// the folded spectral columns.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { create } from "zustand";

import "@/i18n";

import {
  addRange,
  renameRange,
  type ColumnStat,
  type Draft,
  type Preview,
  suggestDraft,
} from "./importData";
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
  it("gives every role its colour and icon, and says the type of the column", () => {
    render(<Host />);
    const expected = [
      ["Sample", "sample_id", "var(--block-data)"],
      ["Octane", "y", "var(--block-model)"],
      ["Farm", "factor", "var(--block-select)"],
      ["Note", "info", "var(--block-deploy)"],
    ] as const;
    for (const [name, roleName, colour] of expected) {
      const select = role(name);
      expect(select.value).toBe(roleName);
      expect(select.parentElement?.style.getPropertyValue("--role")).toBe(colour);
      const header = screen.getByTitle(name);
      expect(header.className).toContain("border-t-2");
      expect(header.style.borderTopColor).toBe(colour);
      // An icon in the field, not a dot beside it.
      const icon = header.querySelector<SVGElement>("[data-role-icon]");
      expect(icon?.style.color).toBe(colour);
      expect(header.querySelector(".rounded-full")).toBeNull();
    }
    // Class and reference value columns have different colours.
    choose("Farm", "class_label");
    expect(role("Farm").parentElement?.style.getPropertyValue("--role")).toBe(
      "var(--block-explore)",
    );
    expect(screen.getByTitle("Farm").style.borderTopColor).toBe("var(--block-explore)");
    // Every data type has its own icon and colour, beside its word.
    const type = (name: string) =>
      screen.getByTitle(name).querySelector<HTMLElement>("[data-type-badge]");
    const typeColour = (name: string) => type(name)?.querySelector("svg")?.style.color;
    expect(typeColour("Octane")).toBe("var(--block-data)");
    expect(typeColour("Farm")).toBe("var(--block-explore)");
    expect(typeColour("Note")).toBe("var(--block-deploy)");
    expect(type("Octane")?.textContent).toBe("number");
  });

  it("shows added ranges as folded preview columns on the right, and says nothing twice", () => {
    store.setState({ draft: addRange(suggestDraft(PREVIEW)) });
    render(<Host />);
    expect(store.getState().draft.ranges.map((r) => r.name)).toEqual(["900–1700", "1300–1700"]);
    // An automatic name repeats the heading, so only a name of the user's own is added to it.
    expect(document.querySelector("[data-primary-range]")).toBeNull();
    const extraHeader = document.querySelector<HTMLElement>("[data-range-preview]");
    if (extraHeader === null) throw new Error("no extra range column");
    expect(extraHeader.style.borderTopColor).toBe("var(--block-preprocess)");
    expect(extraHeader.className).toContain("border-t-2");
    expect(within(extraHeader).getByText("1300–1700")).toBeTruthy();
    expect(within(extraHeader).getByText(/\(X\)$/)).toBeTruthy();
    expect(within(extraHeader).queryByText("1300 … 1700")).toBeNull();
    expect(within(extraHeader).queryByText("201 variables")).toBeNull();
    const images = screen.getAllByRole("img");
    expect(images).toHaveLength(4);
    const extraLines = images.filter((img) =>
      img.getAttribute("aria-label")?.includes("1300–1700"),
    );
    expect(extraLines).toHaveLength(2);
    expect(extraLines[0]?.querySelector("rect")?.getAttribute("width")).toBe("120.0");
    fireEvent.click(within(extraHeader).getByRole("button", { name: "Remove range 1300–1700" }));
    expect(store.getState().draft.ranges.map((r) => r.name)).toEqual(["900–1700"]);
    expect(document.querySelector("[data-range-preview]")).toBeNull();
    expect(document.querySelector("[data-primary-range]")).toBeNull();
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("adds the names the user gives to ranges, with the ends of an added one", () => {
    let draft = addRange(suggestDraft(PREVIEW));
    draft.ranges.forEach(({ id }, i) => {
      draft = renameRange(draft, id, `Part ${String(i + 1)}`);
    });
    store.setState({ draft });
    render(<Host />);
    expect(document.querySelector("[data-primary-range]")?.textContent).toBe("Part 1");
    const extraHeader = document.querySelector<HTMLElement>("[data-range-preview]");
    expect(extraHeader?.textContent).toContain("Part 2");
    expect(extraHeader?.textContent).toContain("1300 … 1700");
  });

  it("shows the role and what each column holds, and only real gaps", () => {
    render(<Host />);
    expect(["Sample", "Octane", "Farm", "Note"].map((name) => role(name).value)).toEqual([
      "sample_id",
      "y",
      "factor",
      "info",
    ]);
    const header = (name: string) => within(screen.getByTitle(name));
    expect(header("Octane").getByText("83.4 – 89.6")).toBeTruthy();
    expect(header("Octane").getByText("number")).toBeTruthy();
    expect(header("Octane").getByText("10% missing")).toBeTruthy();
    expect(header("Farm").queryByText(/% missing/)).toBeNull();
    expect(header("Farm").getByText("category")).toBeTruthy();
    expect(header("Note").getByText("text")).toBeTruthy();
    expect(header("Farm").getByText("3 different values")).toBeTruthy();
    // Each type carries its own icon beside the word.
    expect(screen.getByTitle("Octane").querySelector("svg")).toBeTruthy();
    expect(screen.getByTitle("Farm").querySelector("svg")).toBeTruthy();
    expect(screen.queryByText(/empty/)).toBeNull(); // gaps in Y are said above the table
    choose("Octane", "info");
    expect(header("Octane").getByText("6 empty cells")).toBeTruthy();
    expect(role("Octane").title).toMatch(/^Kept with the samples/);
  });

  it("names boolean and date columns in words", () => {
    const stats = [stat("Flag", "boolean"), stat("Day", "date"), ...PREVIEW.column_stats.slice(2)];
    const preview = {
      ...PREVIEW,
      columns: ["Flag", "Day", ...PREVIEW.columns.slice(2)],
      column_stats: stats,
    };
    store.setState({ draft: suggestDraft(preview) });
    render(<Host />);
    expect(within(screen.getByTitle("Flag")).getByText("yes/no")).toBeTruthy();
    expect(within(screen.getByTitle("Day")).getByText("date")).toBeTruthy();
  });

  it("names a column with one value only", () => {
    const stats = STATS.map((s) => (s.name === "Note" ? { ...s, problems: ["constant"] } : s));
    const preview = { ...PREVIEW, column_stats: [...stats, ...PREVIEW.column_stats.slice(4)] };
    store.setState({ draft: suggestDraft(preview) });
    render(<Host />);
    expect(within(screen.getByTitle("Note")).getByText("The same value in every row")).toBeTruthy();
  });

  it("offers a reference value only for numbers, and has one class column", () => {
    render(<Host />);
    const y = (name: string) =>
      within(role(name)).getByRole<HTMLOptionElement>("option", { name: "Reference value (Y)" });
    expect(y("Octane").disabled).toBe(false);
    expect(y("Farm").disabled).toBe(true);
    choose("Farm", "class_label");
    expect(store.getState().draft.columns[2]?.role).toBe("class_label");
    choose("Octane", "class_label");
    expect(store.getState().draft.columns[1]?.role).toBe("class_label");
    expect(store.getState().draft.columns[2]?.role).toBe("factor"); // Farm gives it up
  });

  it("shows axis values without the zeros of the file", () => {
    const names = ["2000.000", "1998.500", "1997.000"];
    store.setState({
      draft: suggestDraft({
        ...PREVIEW,
        columns: names,
        n_columns: 3,
        preview_rows: [["1", "2", "3"]],
        suggested_roles: {
          ...PREVIEW.suggested_roles,
          sample_id: null,
          y: [],
          metadata: [],
          spectral_columns: { from: "2000.000", to: "1997.000", count: 3, axis_unit: "cm-1" },
        },
        column_stats: names.map((name) => stat(name, "number")),
      } as Preview),
    });
    render(<Host />);
    expect(role("2000 … 1997").value).toBe("features");
    expect(ranges()).toEqual(["2000–1997"]);
  });

  it("folds the spectral columns into one, with a line per row, and unfolds them in parts", () => {
    render(<Host />);
    const folded = within(screen.getByTitle("900 … 1700"));
    expect(folded.getByText("401 columns")).toBeTruthy();
    const lines = screen.getAllByRole("img");
    expect(lines).toHaveLength(2);
    // The values rise from the first column to the last: from the bottom left to the top right.
    expect(lines[0]?.querySelector("path")?.getAttribute("d")).toMatch(
      /^M0\.0 18\.0L.*L120\.0 2\.0$/,
    );

    fireEvent.click(folded.getByRole("button", { name: "Show columns" }));
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(role("998").value).toBe("features");
    expect(screen.queryByRole("combobox", { name: "1000" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more (351 hidden)" }));
    expect(role("1000").value).toBe("features");
    fireEvent.click(screen.getByRole("button", { name: "Hide columns" }));
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("cuts a range where a column leaves the features, and heals it when it comes back", () => {
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Show columns" }));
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
    const batch = screen.getByRole("combobox", { name: "Set 3 columns to …" });
    const option = (name: string) => within(batch).getByRole<HTMLOptionElement>("option", { name });
    expect(option("Sample ID").disabled).toBe(true); // one column only
    fireEvent.change(batch, { target: { value: "skip" } });
    expect(
      store
        .getState()
        .draft.columns.slice(0, 4)
        .map((c) => c.role),
    ).toEqual(["sample_id", "skip", "skip", "skip"]);
    expect(screen.queryByRole("combobox", { name: /columns to/ })).toBeNull();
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
