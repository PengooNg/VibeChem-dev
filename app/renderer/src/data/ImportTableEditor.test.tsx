// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportTableEditor.test.tsx — roles set in the table itself, column facts and
// the folded spectral columns.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { create } from "zustand";

import i18n from "@/i18n";

import {
  addRange,
  moveRange,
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
const typeOf = (name: string) => role(`Data type of ${name}`);
const chooseType = (name: string, value: string) => {
  fireEvent.change(typeOf(name), { target: { value } });
};
const choose = (name: string | RegExp, value: string) => {
  fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
};
const tick = (name: string, shiftKey = false) => {
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }), { shiftKey });
};
const ranges = () => store.getState().draft.ranges.map((r) => r.name);
/** The line of a range in the first row, by the ends of the range or the name of its column. */
const curve = (range: string) =>
  screen
    .getByRole("img", { name: new RegExp(`${range}$`) })
    .querySelector("path")
    ?.getAttribute("d") ?? "";
/** Where a line starts and ends, in units of a cell that is 120 wide. */
const reach = (d: string) => {
  const x = [...d.matchAll(/[ML]([\d.]+) /g)].map((m) => Number(m[1]));
  return [x[0], x.at(-1)];
};

beforeEach(() => {
  store.setState({ draft: suggestDraft(PREVIEW) });
});
afterEach(cleanup);

describe("import table", () => {
  it("gives only X, Y and the factor a hue: a thin line over the column and a chip", () => {
    render(<Host />);
    choose("Note", "group_id");
    choose("900 … 1700", "features");
    const expected = [
      ["Sample", "sample_id", "ID", "var(--role-id)"],
      ["Octane", "y", "Y", "var(--role-y)"],
      ["Farm", "factor", "", "var(--role-factor)"],
      ["Note", "group_id", "×n", "var(--role-replicate)"],
      ["900 … 1700", "features", "X", "var(--role-features)"],
    ] as const;
    for (const [name, roleName, mark, colour] of expected) {
      expect(role(name).value).toBe(roleName);
      const header = screen.getByTitle(name);
      expect(header.className).toContain("border-t-2");
      expect(header.style.borderTopColor).toBe(colour);
      const chip = header.querySelector<HTMLElement>("[data-role-chip]");
      expect(chip?.textContent).toBe(mark);
      expect(chip?.style.background).toBe(colour);
    }
    // The factor is a drawing: a grid of two by two.
    expect(screen.getByTitle("Farm").querySelectorAll("[data-role-chip] rect")).toHaveLength(4);
  });

  it("puts the data type, without a colour, above the role", () => {
    render(<Host />);
    const boxes = within(screen.getByTitle("Farm")).getAllByRole("combobox");
    expect(boxes).toEqual([typeOf("Farm"), role("Farm")]);
    const glyph = (name: string) => screen.getByTitle(name).querySelector("[data-type-glyph]");
    expect(
      ["Sample", "Octane", "Farm"].map((n) => glyph(n)?.getAttribute("data-type-glyph")),
    ).toEqual(["text", "numerical", "categorical"]);
    expect(glyph("Octane")?.getAttribute("style")).toBeNull();
    expect(glyph("Octane")?.classList).toContain("text-muted-foreground");
    expect(
      within(typeOf("Farm"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Numerical", "Ordinal", "Categorical", "Text", "Date / Time"]);
    expect(
      within(role("Farm"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Feature",
      "Target",
      i18n.t("import.column_role.factor"),
      "Replicate",
      "Sample ID",
      "Metadata",
      "Skip",
    ]);
    // Both marks stand in the same place, 24 px wide, and the words start after it.
    const slots = boxes.map((box) => box.closest("[data-mark-row]")?.firstElementChild?.className);
    expect(slots[0]).toContain("w-6");
    expect(slots[1]).toBe(slots[0]);
    expect(boxes[1]?.className).toBe(boxes[0]?.className);
  });

  it("says Auto only while the data type is the detected one", () => {
    render(<Host />);
    const header = () => within(screen.getByTitle("Farm"));
    expect(header().getByText("Auto")).toBeTruthy();
    chooseType("Farm", "ordinal");
    expect(header().queryByText("Auto")).toBeNull();
    expect(header().queryByText(/custom/i)).toBeNull();
    expect(store.getState().draft.columns[2]).toEqual({
      name: "Farm",
      role: "factor",
      dataType: "ordinal",
    });
    choose("Farm", "info"); // another edit keeps it
    expect(typeOf("Farm").value).toBe("ordinal");
    chooseType("Farm", "categorical");
    expect(header().getByText("Auto")).toBeTruthy();
    expect(store.getState().draft.columns[2]).toEqual({ name: "Farm", role: "info" });
  });

  it("frees a column of numbers from Y when it is told to be a category or text", () => {
    render(<Host />);
    const can = (option: string) =>
      !within(role("Octane")).getByRole<HTMLOptionElement>("option", { name: option }).disabled;
    chooseType("Octane", "ordinal");
    expect(role("Octane").value).toBe("y"); // an ordered scale is still a number
    chooseType("Octane", "categorical");
    expect(role("Octane").value).toBe("factor");
    expect([can("Target"), can("Feature"), can(i18n.t("import.column_role.factor"))]).toEqual([
      false,
      false,
      true,
    ]);
    chooseType("Octane", "text");
    choose("Octane", "sample_id");
    expect(role("Octane").value).toBe("sample_id");
    chooseType("Octane", "numerical");
    expect(can("Target")).toBe(true);
    // Words are never numbers, and a folded spectrum is never text.
    const type = (name: string, option: string) =>
      within(typeOf(name)).getByRole<HTMLOptionElement>("option", { name: option });
    expect(type("Farm", "Numerical").disabled).toBe(true);
    expect(type("900 … 1700", "Text").disabled).toBe(true);
    expect(type("900 … 1700", "Ordinal").disabled).toBe(false);
  });

  it("greys out a skipped column from its heading to its last cell", () => {
    render(<Host />);
    choose("Farm", "skip");
    const header = screen.getByTitle("Farm");
    expect(header.style.borderTopColor).toBe("var(--role-skip)");
    expect(header.hasAttribute("data-skipped")).toBe(true);
    expect(typeOf("Farm").disabled).toBe(true);
    expect(role("Farm").disabled).toBe(false);
    expect(within(header).getByText("Farm").className).toContain("opacity-60");
    const cells = screen.getAllByText("North").map((cell) => cell.closest("td"));
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      expect(cell?.getAttribute("aria-disabled")).toBe("true");
      expect(cell?.className).toContain("bg-surface-2");
      expect(cell?.firstElementChild?.className).toContain("opacity-45");
    }
    choose("900 … 1700", "skip");
    const [line] = screen.getAllByRole("img");
    expect(line?.getAttribute("class")).toContain("opacity-40");
    expect(line?.querySelector("path")?.getAttribute("stroke")).toBe("var(--text-muted)");
    expect(line?.closest("td")?.getAttribute("aria-disabled")).toBe("true");
  });

  it("shows added ranges as folded preview columns on the right, and says nothing twice", () => {
    store.setState({ draft: addRange(suggestDraft(PREVIEW)) });
    render(<Host />);
    expect(ranges()).toEqual(["Series 1", "Series 2"]);
    const primaryName = document.querySelector("[data-primary-range]");
    expect(primaryName?.textContent).toBe("Series 1");
    const primary = within(screen.getByTitle("900 … 1700"));
    expect(primary.getByText("900 … 1700")).toBeTruthy();
    expect(primary.getByText("401 columns")).toBeTruthy();
    const extraHeader = document.querySelector<HTMLElement>("[data-range-preview]");
    if (extraHeader === null) throw new Error("no extra range column");
    expect(extraHeader.style.borderTopColor).toBe("var(--role-features)");
    expect(extraHeader.className).toContain("border-t-2");
    expect(within(extraHeader).getByText("Series 2")).toBeTruthy();
    expect(extraHeader.querySelector('[data-role-chip="features"]')?.textContent).toBe("X");
    expect(extraHeader.querySelector('[data-type-glyph="numerical"]')).toBeTruthy();
    expect(within(extraHeader).getByText("1300 … 1700")).toBeTruthy();
    expect(within(extraHeader).getByText("201 columns")).toBeTruthy();
    const extraBoxes = within(extraHeader).getAllByRole<HTMLSelectElement>("combobox");
    expect(extraBoxes).toHaveLength(2);
    expect(extraBoxes[0]?.value).toBe("numerical");
    expect(extraBoxes[1]?.value).toBe("features");
    // Changing Type on Series 2 updates dataType on [range.from..range.to].
    fireEvent.change(extraBoxes[0] as HTMLElement, { target: { value: "ordinal" } });
    expect(store.getState().draft.columns[204]?.dataType).toBe("ordinal");
    expect(store.getState().draft.columns[404]?.dataType).toBe("ordinal");
    // Reset back to numerical, then verify removing by button still works cleanly.
    fireEvent.change(extraBoxes[0] as HTMLElement, { target: { value: "numerical" } });
    const images = screen.getAllByRole("img");
    expect(images).toHaveLength(4);
    const extraLines = images.filter((img) => img.getAttribute("aria-label")?.includes("Series 2"));
    expect(extraLines).toHaveLength(2);
    for (const image of images) expect(image.querySelector("rect")).toBeNull();
    fireEvent.click(within(extraHeader).getByRole("button", { name: "Remove range Series 2" }));
    expect(ranges()).toEqual(["Series 1"]);
    expect(document.querySelector("[data-range-preview]")).toBeNull();
    expect(document.querySelector("[data-primary-range]")?.textContent).toBe("Series 1");
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("gives the columns of Series 2 the role chosen there; skipping it leaves Series 1 whole", () => {
    store.setState({ draft: addRange(suggestDraft(PREVIEW)) });
    render(<Host />);
    const extraHeader = document.querySelector<HTMLElement>("[data-range-preview]");
    if (extraHeader === null) throw new Error("no extra range column");
    const roleBox = within(extraHeader).getByRole<HTMLSelectElement>("combobox", {
      name: "Series 2",
    });
    const reach = () => store.getState().draft.ranges.map((r) => [r.from, r.to]);
    fireEvent.change(roleBox, { target: { value: "y" } });
    expect(reach()).toEqual([[4, 203]]);
    expect(store.getState().draft.columns[204]?.role).toBe("y");
    expect(store.getState().draft.columns[404]?.role).toBe("y");
    expect(store.getState().draft.columns[4]?.role).toBe("features");
    // The two share their columns: without the second, the first still has them.
    act(() => {
      store.setState({ draft: addRange(suggestDraft(PREVIEW)) });
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Series 2" }), {
      target: { value: "skip" },
    });
    expect(reach()).toEqual([[4, 404]]);
    expect(document.querySelector("[data-range-preview]")).toBeNull();
  });

  it("gives every heading the same rows: name, data type, role, then what it holds", () => {
    store.setState({ draft: addRange(suggestDraft(PREVIEW)) });
    render(<Host />);
    const [lines, ...headers] = screen.getAllByRole("columnheader");
    // The first one names the lines of all the others, line for line.
    expect([...(lines?.children ?? [])].map((row) => row.textContent)).toEqual([
      "Column",
      "Data typeRole",
      "Summary",
    ]);
    expect(lines?.children[0]?.className).toContain("h-7");
    expect([...(lines?.children[1]?.children ?? [])].map((row) => row.className)).toEqual([
      expect.stringContaining("h-8"),
      expect.stringContaining("h-8"),
    ]);
    expect(headers).toHaveLength(6); // four columns, the folded run and the added range
    for (const header of headers) {
      const [name, boxes, facts] = header.children;
      expect(name?.className).toContain("h-7");
      expect(boxes?.className).toBe("flex flex-col gap-1");
      expect([...(boxes?.children ?? [])].map((box) => box.className)).toEqual([
        expect.stringContaining("h-8"),
        expect.stringContaining("h-8"),
      ]);
      expect(facts?.className).toContain("mt-1");
    }
  });

  it("names the only range in its heading, over its ends and their count", () => {
    render(<Host />);
    const header = screen.getByTitle("900 … 1700");
    expect(header.querySelector("[data-primary-range]")?.textContent).toBe("Series 1");
    act(() => {
      store.setState(({ draft }) => ({ draft: moveRange(draft, 1, "to", 4 + 100) }));
    });
    expect(within(header).getByText("900 … 1100")).toBeTruthy();
    expect(within(header).getByText("101 columns")).toBeTruthy();
    act(() => {
      store.setState(({ draft }) => ({ draft: renameRange(draft, 1, "NIR") }));
    });
    expect(header.querySelector("[data-primary-range]")?.textContent).toBe("NIR");
  });

  it("cuts each curve to its own range, on the scales of the whole spectrum", () => {
    // One row, so that a curve is found by its range alone.
    const one = { ...PREVIEW, preview_rows: PREVIEW.preview_rows.slice(0, 1) };
    let draft = suggestDraft(one);
    const show = (change: (d: Draft) => Draft) => {
      act(() => {
        draft = change(draft);
        store.setState({ draft });
      });
    };
    show((d) => d);
    render(<Host />);
    const whole = curve("900 … 1700");
    expect(reach(whole)).toEqual([0, 120]);

    // A second range has its own column, and leaves the first as it was.
    show(addRange);
    expect(curve("900 … 1700")).toBe(whole);
    expect(reach(curve("Series 2"))).toEqual([60, 120]);

    // The first range gets shorter from its right end; what is left of the curve does not move.
    const [first, second] = draft.ranges.map((r) => r.id) as [number, number];
    show((d) => moveRange(d, first, "to", 4 + 100));
    const cut = curve("900 … 1100");
    expect(reach(cut)).toEqual([0, 30]);
    expect(whole.startsWith(cut)).toBe(true);
    expect(reach(curve("Series 2"))).toEqual([60, 120]);
    // An end between two drawn points is drawn where it is.
    show((d) => moveRange(d, first, "to", 4 + 101));
    expect(reach(curve("900 … 1102"))).toEqual([0, 30.3]);

    // The second one gets longer again, and the first does not follow.
    show((d) => moveRange(d, second, "from", 4 + 40));
    expect(reach(curve("Series 2"))).toEqual([12, 120]);
    expect(reach(curve("900 … 1102"))).toEqual([0, 30.3]);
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
    expect(typeOf("Octane").value).toBe("numerical");
    expect(header("Octane").getByText("10% missing")).toBeTruthy();
    expect(header("Farm").queryByText(/% missing/)).toBeNull();
    expect(typeOf("Farm").value).toBe("categorical");
    expect(typeOf("Note").value).toBe("text");
    expect(header("Farm").getByText("3 different values")).toBeTruthy();
    expect(screen.queryByText(/empty/)).toBeNull(); // gaps in Y are said above the table
    choose("Octane", "info");
    expect(header("Octane").getByText("6 empty cells")).toBeTruthy();
    expect(role("Octane").title).toMatch(/^Kept with the samples/);
  });

  it("takes yes/no columns for categories, and tells dates", () => {
    const stats = [stat("Flag", "boolean"), stat("Day", "date"), ...PREVIEW.column_stats.slice(2)];
    const preview = {
      ...PREVIEW,
      columns: ["Flag", "Day", ...PREVIEW.columns.slice(2)],
      column_stats: stats,
    };
    store.setState({ draft: suggestDraft(preview) });
    render(<Host />);
    expect(typeOf("Flag").value).toBe("categorical");
    expect(typeOf("Day").value).toBe("datetime");
  });

  it("names a column with one value only", () => {
    const stats = STATS.map((s) => (s.name === "Note" ? { ...s, problems: ["constant"] } : s));
    const preview = { ...PREVIEW, column_stats: [...stats, ...PREVIEW.column_stats.slice(4)] };
    store.setState({ draft: suggestDraft(preview) });
    render(<Host />);
    expect(within(screen.getByTitle("Note")).getByText("The same value in every row")).toBeTruthy();
  });

  it("offers a target only for numbers, and has as many factors as the user wants", () => {
    render(<Host />);
    const y = (name: string) =>
      within(role(name)).getByRole<HTMLOptionElement>("option", { name: "Target" });
    expect(y("Octane").disabled).toBe(false);
    expect(y("Farm").disabled).toBe(true);
    choose("Octane", "factor");
    expect(
      store
        .getState()
        .draft.columns.slice(1, 3)
        .map((c) => c.role),
    ).toEqual([
      "factor",
      "factor", // Farm keeps it
    ]);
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
    expect(ranges()).toEqual(["Series 1"]);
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
    expect(ranges()).toEqual(["Feature 1", "Series 1"]);
    expect(store.getState().draft.ranges.map((r) => [r.from, r.to])).toEqual([
      [4, 4],
      [6, 404],
    ]);
    choose("902", "features");
    expect(ranges()).toEqual(["Series 1"]);
  });

  it("leaves out the whole run and takes it back, folded all the while", () => {
    render(<Host />);
    choose("900 … 1700", "skip");
    expect(ranges()).toEqual([]);
    expect(role("900 … 1700").value).toBe("skip");
    choose("900 … 1700", "features");
    expect(ranges()).toEqual(["Series 1"]);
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
