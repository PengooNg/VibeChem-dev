// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportModal.test.tsx — the import window's own controls: reading as a job the
// user can cancel, reading rules, sheets, several files, ranges and saved column setups.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { EngineRequestError } from "@/api/client";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { closeImport, openImportModal, type Preview, useImport } from "./importData";
import { ImportPanel } from "./ImportPanel";

interface Call {
  method: string;
  route: string;
  body: Record<string, unknown> & { roles?: Record<string, unknown> };
}
/** The engine: answers a call, or throws. Tests replace it. */
let engine: (call: Call) => unknown = () => null;
const calls: Call[] = [];
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: async (_: unknown, method: string, route: string, options: { body?: unknown }) => {
    const call = { method, route, body: options.body ?? {} } as Call;
    calls.push(call);
    await Promise.resolve();
    return engine(call);
  },
}));

const AXIS = Array.from({ length: 401 }, (_, i) => String(900 + 2 * i));
function preview(change: Partial<Preview> = {}): Preview {
  const columns = ["Sample", "Octane", ...AXIS];
  return {
    import_id: "imp_1",
    detected_format: "csv",
    n_rows: 60,
    n_columns: columns.length,
    columns,
    preview_rows: [["S1", "85.3", ...AXIS.map(() => "0.1")]],
    suggested_roles: {
      sample_id: "Sample",
      group_id: null,
      y: ["Octane"],
      class_label: null,
      metadata: [],
      spectral_columns: { from: "900", to: "1700", count: 401, axis_unit: "nm" },
    },
    warnings: [],
    needs_interpolation: false,
    encoding: "utf-8",
    delimiter: ",",
    decimal: ".",
    orientation: "rows",
    column_stats: columns.map((name, i) => ({
      name,
      inferred_type: i === 0 ? "text" : "number",
      n_missing: 0,
      pct_missing: 0,
      n_unique: 60,
      min: null,
      max: null,
      duplicate_count: 0,
      problems: [],
    })),
    ...change,
  } as Preview;
}

const isRead = (c: Call) => c.method === "post" && c.route.endsWith("/jobs");
const isCommit = (c: Call) => c.route.endsWith("/commit");
const lastRead = () => calls.filter(isRead).at(-1)?.body;
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
/** The one filled button: it says what will be imported. */
const submit = () => button(/^Import/);
const box = (name: string) => screen.getByRole("combobox", { name });

function Host() {
  const pending = useImport((s) => s.pending);
  return pending === null ? null : (
    <ImportPanel key={pending.preview.import_id} pending={pending} />
  );
}
async function open(paths = ["C:\\data\\gasoline.csv"], targetNodeId: string | null = null) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Host />
    </QueryClientProvider>,
  );
  await act(async () => {
    await openImportModal({ projectId: "prj_1", paths, targetNodeId }).catch(() => undefined);
  });
}

beforeEach(() => {
  calls.length = 0;
  engine = (c) => (isCommit(c) ? { dataset_id: "ds_1" } : preview());
  localStorage.clear();
  useProject.setState({ project: { project_id: "prj_1" } as never });
  usePipeline.setState({ meta: null, nodes: [], edges: [], unplaced: 0, next: 1 });
});
afterEach(() => {
  act(closeImport);
  cleanup();
  delete window.vibechem;
});

describe("rows without a reference value", () => {
  it("are imported, and the window says what a model needs", async () => {
    const gaps = preview();
    const octane = gaps.column_stats?.[1];
    if (octane === undefined) throw new Error("no statistics");
    octane.n_missing = 3;
    engine = (c) => (isCommit(c) ? { dataset_id: "ds_1" } : gaps);
    await open();
    const note = await screen.findByText(/^3 of 60 rows have no Octane value\./);
    expect(note.textContent).toContain("“Remove samples without Y”");
    expect(submit().disabled).toBe(false);
    // As class or factor the empty cells are no gap in the reference values.
    fireEvent.change(box("Octane"), { target: { value: "skip" } });
    expect(screen.queryByText(/rows have no Octane value/)).toBeNull();
  });
});

describe("reading", () => {
  it("reads as a background job with the elapsed time, never a percentage", async () => {
    let polls = 0;
    engine = (c) => {
      const job = { import_id: "job_1", status: "reading", done: 0, total: 1, elapsed_s: 0 };
      if (c.method === "post") return job;
      polls += 1;
      return polls < 3 ? job : { ...job, status: "done", preview: preview() };
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Host />
      </QueryClientProvider>,
    );
    act(() => {
      void openImportModal({ projectId: "prj_1", paths: ["a.csv"] });
    });
    await screen.findByText("Reading…");
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
    expect(await screen.findByText(/^0\.[1-9] s$/)).toBeTruthy();
    expect(submit().disabled).toBe(true);
    expect(
      await screen.findByText(
        "60 samples, 401 variables from 900 to 1700 nm. Target (Y): Octane. 0 missing",
      ),
    ).toBeTruthy();
    expect(screen.getByText("csv")).toBeTruthy();
    expect(screen.getByText(/^Read in \d+\.\d+ s$/)).toBeTruthy();
    expect(submit().textContent).toBe("Import 60 samples");
    expect(screen.queryByText("Reading…")).toBeNull();
    expect(submit().disabled).toBe(false);
  });

  it("cancels the job, says so, and reads again on Retry", async () => {
    engine = (c) =>
      c.method === "delete" ? undefined : { import_id: "job_1", status: "reading", done: 0 };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Host />
      </QueryClientProvider>,
    );
    act(() => {
      void openImportModal({ projectId: "prj_1", paths: ["a.csv"] });
    });
    await waitFor(() => {
      expect(calls.length).toBeGreaterThan(0);
    });
    fireEvent.click(button("Cancel reading"));
    expect(screen.getByText("The file was not read.")).toBeTruthy();
    await waitFor(() => {
      expect(calls.at(-1)).toMatchObject({
        method: "delete",
        route: "/api/v1/projects/{project_id}/imports/jobs/{import_id}",
      });
    });
    engine = () => preview();
    fireEvent.click(button("Try again"));
    expect(await screen.findByText(/^60 samples,/)).toBeTruthy();
  });

  it("reads in one request when the engine has no job route", async () => {
    engine = (c) => {
      if (c.route.endsWith("/jobs")) throw new EngineRequestError(404);
      return preview();
    };
    await open();
    expect(calls.map((c) => c.route)).toEqual([
      "/api/v1/projects/{project_id}/imports/jobs",
      "/api/v1/projects/{project_id}/imports",
    ]);
    expect(screen.getByText(/^60 samples,/)).toBeTruthy();
  });

  it("shows why a file cannot be read, and a removed file empties the window", async () => {
    engine = () => {
      throw new EngineRequestError(422, {
        code: "IMPORT_FILE_INVALID",
        message_key: "x",
        params: { reason: "corrupt" },
      } as never);
    };
    await open();
    expect(screen.getByRole("alert").textContent).toBe(
      "The file is damaged and cannot be read. Use another copy, or export it again from the instrument software.",
    );
    expect(submit().disabled).toBe(true);
    // The rules show even though nothing was read: another one may help.
    expect(box("Text encoding")).toBeTruthy();
    fireEvent.click(button("Remove gasoline.csv"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("or drop files here")).toBeTruthy();
  });

  it("adds dropped files, and says when their place is not known", async () => {
    await open([]);
    const file = new File(["x"], "b.csv");
    fireEvent.drop(screen.getByTestId("import-drop"), { dataTransfer: { files: [file] } });
    expect(screen.getByRole("alert").textContent).toContain("Add files…");
    window.vibechem = { pathForFile: () => "C:\\b.csv" } as never;
    fireEvent.drop(screen.getByTestId("import-drop"), { dataTransfer: { files: [file] } });
    expect(await screen.findByText(/^60 samples,/)).toBeTruthy();
    expect(lastRead()).toEqual({ paths: ["C:\\b.csv"], format_hint: "auto" });
  });
});

describe("reading rules", () => {
  it("shows the detected format of every file, not only the first extension", async () => {
    await open(["a.csv", "b.tsv"]);
    expect(await screen.findByText("csv")).toBeTruthy();
    expect(await screen.findByText("tsv")).toBeTruthy();
  });

  it("accepts dropped files anywhere on the window with a visible drop zone", async () => {
    await open([]);
    const dialog = screen.getByRole("dialog");
    fireEvent.dragOver(dialog, { dataTransfer: { types: ["Files"], dropEffect: "none" } });
    expect(screen.getByText("Drop files to import")).toBeTruthy();
    const file = new File(["x"], "b.csv");
    window.vibechem = { pathForFile: () => "C:\\b.csv" } as never;
    fireEvent.drop(dialog, { dataTransfer: { files: [file] } });
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ paths: ["C:\\b.csv"] });
    });
    expect(screen.queryByText("Drop files to import")).toBeNull();
  });

  it("reads again with another orientation, without picking the file again", async () => {
    engine = () =>
      preview({ orientation_reason: "strictly_monotonic_first_column", title_rows: ["a", "b"] });
    await open();
    const reason = "The first column looks like the variable axis.";
    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.getByText("Skipped 2 title rows above the table.")).toBeTruthy();
    fireEvent.click(button("Samples in columns"));
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ orientation: "columns" });
    });
    await waitFor(() => {
      expect(submit().disabled).toBe(false);
    });
    expect(button("Samples in columns").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(reason)).toBeNull();
  });

  it("counts the missing values in the summary", async () => {
    const table = preview();
    const octane = table.column_stats?.[1];
    const axis = table.column_stats?.[2];
    if (octane === undefined || axis === undefined) throw new Error("no statistics");
    octane.n_missing = 5;
    axis.n_missing = 2;
    engine = () => table;
    await open();
    expect(screen.getByTestId("import-summary").textContent).toContain("7 missing");
  });

  it("chooses the header row, a custom row, or no header", async () => {
    await open();
    fireEvent.click(button("Reading options"));
    const header = box("Header row");
    fireEvent.change(header, { target: { value: "1" } });
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ header_row: 1 });
    });
    fireEvent.change(box("Header row"), { target: { value: "custom" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Header row number" }), {
      target: { value: "3" },
    });
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ header_row: 3 });
    });
    fireEvent.change(box("Header row"), { target: { value: "none" } });
    await waitFor(() => {
      expect(lastRead()).not.toHaveProperty("header_row");
    });
  });

  it("keeps intermediate header-row typing without snapping back, and reverts cleanly on Escape or invalid blur", async () => {
    await open();
    fireEvent.click(button("Reading options"));
    fireEvent.change(box("Header row"), { target: { value: "custom" } });
    const num = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Header row number" });
    expect(num.value).toBe("2");
    // Clearing or typing "1" mid-way to "15" must NOT snap back immediately.
    fireEvent.change(num, { target: { value: "1" } });
    expect(num.value).toBe("1");
    // Escape reverts to 2 without closing the modal.
    fireEvent.keyDown(num, { key: "Escape" });
    expect(num.value).toBe("2");
    expect(screen.getByRole("dialog", { name: "Import data" })).toBeTruthy();
    // Invalid blur reverts cleanly to last valid value.
    fireEvent.change(num, { target: { value: "15" } });
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ header_row: 15 });
    });
    fireEvent.change(num, { target: { value: "" } });
    expect(num.value).toBe("");
    fireEvent.blur(num);
    expect(num.value).toBe("15");
  });

  it("shows what was detected, and keeps the user's roles when the columns are the same", async () => {
    await open();
    fireEvent.click(button("Reading options"));
    expect(within(box("Text encoding")).getByText("Auto: UTF-8")).toBeTruthy();
    fireEvent.change(box("Octane"), { target: { value: "info" } });
    fireEvent.change(box("Decimal sign"), { target: { value: "," } });
    await waitFor(() => {
      expect(submit().disabled).toBe(false);
    });
    expect(lastRead()).toMatchObject({ decimal: "," });
    expect((box("Octane") as HTMLSelectElement).value).toBe("info");
  });

  it("does not import what an older, slower read answers", async () => {
    await open();
    fireEvent.click(button("Reading options"));
    const late: ((p: Preview) => void)[] = [];
    // The table that is replaced is also dropped (`delete`): that is not a read.
    engine = (c) => (isRead(c) ? new Promise((resolve) => late.push(resolve)) : null);
    fireEvent.change(box("Decimal sign"), { target: { value: "," } });
    await waitFor(() => {
      expect(late).toHaveLength(1);
    });
    fireEvent.change(box("Decimal sign"), { target: { value: "." } });
    await waitFor(() => {
      expect(late).toHaveLength(2);
    });
    await act(async () => {
      late[1]?.(preview({ n_rows: 7 }));
      late[0]?.(preview({ n_rows: 99 }));
      await Promise.resolve();
    });
    expect(await screen.findByText(/^7 samples,/)).toBeTruthy();
    expect(screen.queryByText(/^99 samples,/)).toBeNull();
  });
});

describe("several files and sheets", () => {
  it("joins files by an ID column", async () => {
    await open(["a.csv", "b.csv"]);
    fireEvent.click(button("The same samples"));
    fireEvent.change(await screen.findByRole("combobox", { name: "Match by" }), {
      target: { value: "Sample" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Treat 01 and 1 as the same" }));
    await waitFor(() => {
      expect(lastRead()).toEqual({
        paths: ["a.csv", "b.csv"],
        format_hint: "auto",
        combine: "join",
        join_column: "Sample",
        normalize_numeric_ids: true,
      });
    });
  });

  const workbook = (c: Call) => {
    const sheet = (c.body["sheet"] as string | undefined) ?? "Cal";
    return preview({ import_id: `imp_${sheet}`, sheets: ["Cal", "Val", "Notes"], sheet });
  };

  it("imports each ticked sheet as a Dataset block of its own, in one column", async () => {
    let made = 0;
    engine = (c) => (isCommit(c) ? { dataset_id: `ds_${String((made += 1))}` } : workbook(c));
    await open(["C:\\oil.xlsx"]);
    expect(button("Apply to matching sheets")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cal (60 × 403)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Import sheet Val" }));
    await waitFor(() => {
      expect(button("Import 2 sheets").disabled).toBe(false);
    });
    // Ticking a sheet keeps the sheet being configured in front.
    expect(
      screen.getByRole("button", { name: "Cal (60 × 403)" }).getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.change(box("Octane"), { target: { value: "skip" } });
    fireEvent.click(button("Apply to matching sheets"));
    expect(screen.getByText("1 other sheet now has these columns.")).toBeTruthy();

    fireEvent.click(button("Import 2 sheets"));
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    const commits = calls.filter(isCommit).map((c) => c.body);
    expect(commits.map((b) => b["name"])).toEqual(["oil – Cal", "oil – Val"]);
    expect(commits.map((b) => b.roles?.["y"])).toEqual([[], []]);
    const { nodes } = usePipeline.getState();
    expect(nodes.map((n) => n.data.params?.["dataset_id"])).toEqual(["ds_1", "ds_2"]);
    expect(nodes[0]?.position.x).toBe(nodes[1]?.position.x);
    expect(nodes[1]?.position.y).toBeGreaterThan((nodes[0]?.position.y ?? 0) + 112);
  });

  it("does not import a sheet twice when a later one is refused", async () => {
    engine = (c) => {
      if (!isCommit(c)) return workbook(c);
      if (String(c.body["name"]).endsWith("Val")) throw new EngineRequestError(500);
      return { dataset_id: "ds_cal" };
    };
    await open(["C:\\oil.xlsx"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Import sheet Val" }));
    await waitFor(() => {
      expect(button("Import 2 sheets").disabled).toBe(false);
    });
    fireEvent.click(button("Import 2 sheets"));
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    expect(usePipeline.getState().nodes).toHaveLength(1);
    expect(useImport.getState().pending?.ticked).toEqual(["Val"]);
  });
});

describe("ranges", () => {
  it("picks the first and last column with a dual-thumb slider, and sends overlapping ranges with their ports", async () => {
    engine = (c) =>
      isCommit(c)
        ? { dataset_id: "ds_1", outputs: [{ port_id: "nir_low" }, { port_id: "series_2" }] }
        : preview();
    await open();
    const name = () => screen.queryAllByRole<HTMLInputElement>("textbox", { name: "Range name" });
    expect(name()).toHaveLength(0); // one range is one output: it needs no name
    const from = () => screen.getByRole("slider", { name: "From" });
    const to = () => screen.getByRole("slider", { name: "To" });
    expect(from().getAttribute("aria-valuemin")).toBe("2");
    expect(from().getAttribute("aria-valuemax")).toBe("402");
    expect(from().getAttribute("aria-valuenow")).toBe("2");
    expect(to().getAttribute("aria-valuenow")).toBe("402");
    expect(to().getAttribute("aria-valuetext")).toBe("1700");
    // One track with two thumbs, and editable values with steppers for both ends.
    expect(screen.getAllByRole("slider")).toHaveLength(2);
    const fromInput = () => screen.getByRole<HTMLInputElement>("textbox", { name: "From" });
    const toInput = () => screen.getByRole<HTMLInputElement>("textbox", { name: "To" });
    expect(fromInput().value).toBe("900");
    expect(toInput().value).toBe("1700");
    // No thousands of options: the range is one dual-thumb slider, not selects.
    expect(screen.queryByRole("combobox", { name: "To" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "From" })).toBeNull();
    fireEvent.change(toInput(), { target: { value: "1500" } });
    fireEvent.keyDown(toInput(), { key: "Enter" });
    expect(to().getAttribute("aria-valuetext")).toBe("1500");
    expect(screen.getByText(/^60 samples, 301 variables from 900 to 1500 nm\./)).toBeTruthy();
    expect(fromInput().value).toBe("900");
    expect(toInput().value).toBe("1500");
    fireEvent.click(button("Add range"));
    // The fields stay empty and show the automatic names.
    const fields = () => name().map((n) => [n.value, n.placeholder]);
    expect(fields()).toEqual([
      ["", "Series 1"],
      ["", "Series 2"],
    ]);
    expect(document.querySelector("[data-primary-range]")?.textContent).toBe("Series 1");
    expect(document.querySelector("[data-range-preview]")?.textContent).toContain("Series 2");
    // As wide as its value: a fixed width cut "2000–1000".
    expect(name()[0]?.className).toContain("field-sizing-content");
    fireEvent.change(name()[0] as HTMLInputElement, { target: { value: "NIR low" } });
    expect(name().map((n) => n.value)).toEqual(["NIR low", ""]);
    // An emptied field goes back to the automatic name when it is left.
    fireEvent.change(name()[0] as HTMLInputElement, { target: { value: "" } });
    fireEvent.blur(name()[0] as HTMLInputElement);
    expect(fields()).toEqual([
      ["", "Series 1"],
      ["", "Series 2"],
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(name()[0] as HTMLInputElement, { target: { value: "NIR low" } });
    // Columns in both ranges count once.
    expect(screen.getByText(/^60 samples, 401 variables in 2 ranges\./)).toBeTruthy();

    fireEvent.click(submit());
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    expect(calls.find(isCommit)?.body.roles).toMatchObject({
      spectral_columns: { from: "900", to: "1500" },
      ranges: [
        { name: "NIR low", from: "900", to: "1500", role: "features" },
        { name: "Series 2", from: "1300", to: "1700", role: "features" },
      ],
    });
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({
      dataset_id: "ds_1",
      output_ports: "nir_low,series_2",
    });
  });

  it("refuses two ranges with one name", async () => {
    await open();
    fireEvent.click(button("Add range"));
    for (const field of screen.getAllByRole("textbox", { name: "Range name" })) {
      fireEvent.change(field, { target: { value: "NIR" } });
    }
    expect(screen.getByRole("alert").textContent).toContain("same name");
    expect(submit().disabled).toBe(true);
  });

  it("moves the thumbs with keys, Shift steps 10, and never crosses", async () => {
    await open();
    const from = () => screen.getByRole("slider", { name: "From" });
    const to = () => screen.getByRole("slider", { name: "To" });
    fireEvent.keyDown(from(), { key: "ArrowRight" });
    expect(from().getAttribute("aria-valuenow")).toBe("3");
    fireEvent.keyDown(from(), { key: "ArrowRight", shiftKey: true });
    expect(from().getAttribute("aria-valuenow")).toBe("13");
    fireEvent.keyDown(to(), { key: "ArrowLeft", shiftKey: true });
    expect(to().getAttribute("aria-valuenow")).toBe("392");
    fireEvent.keyDown(to(), { key: "Home" });
    expect(to().getAttribute("aria-valuenow")).toBe("13");
    expect(to().getAttribute("aria-valuetext")).toBe("922");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "To" }).value).toBe("922");
    fireEvent.keyDown(from(), { key: "End" });
    expect(from().getAttribute("aria-valuenow")).toBe("13");
    fireEvent.keyDown(from(), { key: "Home" });
    expect(from().getAttribute("aria-valuenow")).toBe("2");
    fireEvent.keyDown(to(), { key: "End" });
    expect(to().getAttribute("aria-valuenow")).toBe("402");
  });

  it("nudges both ends with -/+ buttons and disables them at bounds or crossing", async () => {
    await open();
    const btn = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
    expect(btn("Decrease From").disabled).toBe(true);
    expect(btn("Increase To").disabled).toBe(true);
    fireEvent.click(btn("Increase From"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "From" }).value).toBe("902");
    expect(screen.getByRole("slider", { name: "From" }).getAttribute("aria-valuenow")).toBe("3");
    fireEvent.click(btn("Decrease From"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "From" }).value).toBe("900");
    fireEvent.click(btn("Decrease To"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "To" }).value).toBe("1698");
    expect(screen.getByRole("slider", { name: "To" }).getAttribute("aria-valuenow")).toBe("401");
    const fromInput = screen.getByRole<HTMLInputElement>("textbox", { name: "From" });
    fireEvent.change(fromInput, { target: { value: "1698" } });
    fireEvent.keyDown(fromInput, { key: "Enter" });
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "From" }).value).toBe("1698");
    expect(btn("Increase From").disabled).toBe(true);
    expect(btn("Decrease To").disabled).toBe(true);
  });

  it("keeps the focus on a stepper while it is pressed again and again", async () => {
    await open();
    const more = screen.getByRole("button", { name: "Increase From" });
    more.focus();
    fireEvent.click(more);
    fireEvent.click(more);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "From" }).value).toBe("904");
    expect(document.activeElement).toBe(more);
  });

  it("repeats range steps continuously while holding the +/- stepper button", async () => {
    await open();
    vi.useFakeTimers();
    try {
      const more = screen.getByRole("button", { name: "Increase From" });
      fireEvent.pointerDown(more, { button: 0 });
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "From" }).value).toBe("902");
      act(() => {
        vi.advanceTimersByTime(600);
      });
      fireEvent.pointerUp(more);
      expect(
        Number(screen.getByRole<HTMLInputElement>("textbox", { name: "From" }).value),
      ).toBeGreaterThan(904);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a typed value on Esc and leaves the window open", async () => {
    await open();
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "From" });
    fireEvent.change(input, { target: { value: "1200" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);
    expect(input.value).toBe("900");
    expect(screen.getByRole("dialog", { name: "Import data" })).toBeTruthy();
  });

  it("snaps a typed value to the closest column on Enter or blur, clamped inside the range", async () => {
    await open();
    const fromInput = () => screen.getByRole<HTMLInputElement>("textbox", { name: "From" });
    const toInput = () => screen.getByRole<HTMLInputElement>("textbox", { name: "To" });
    fireEvent.change(toInput(), { target: { value: "1504" } });
    fireEvent.blur(toInput());
    expect(toInput().value).toBe("1504");
    expect(screen.getByRole("slider", { name: "To" }).getAttribute("aria-valuenow")).toBe("304");
    fireEvent.change(toInput(), { target: { value: "1301.5" } });
    fireEvent.keyDown(toInput(), { key: "Enter" });
    expect(toInput().value).toBe("1302");
    expect(screen.getByRole("slider", { name: "To" }).getAttribute("aria-valuenow")).toBe("203");
    fireEvent.change(toInput(), { target: { value: "9999" } });
    fireEvent.blur(toInput());
    expect(toInput().value).toBe("1700");
    fireEvent.change(fromInput(), { target: { value: "1700" } });
    fireEvent.keyDown(fromInput(), { key: "Enter" });
    expect(fromInput().value).toBe("1700");
    expect(screen.getByRole("slider", { name: "From" }).getAttribute("aria-valuenow")).toBe("402");
    fireEvent.change(fromInput(), { target: { value: "not a header" } });
    fireEvent.blur(fromInput());
    expect(fromInput().value).toBe("1700");
  });

  it("snaps a decimal comma in a comma-decimal file", async () => {
    engine = (c) => (isCommit(c) ? { dataset_id: "ds_1" } : preview({ decimal: "," }));
    await open();
    const toInput = screen.getByRole<HTMLInputElement>("textbox", { name: "To" });
    fireEvent.change(toInput, { target: { value: "1.301,5" } });
    fireEvent.keyDown(toInput, { key: "Enter" });
    expect(toInput.value).toBe("1302");
    expect(screen.getByRole("slider", { name: "To" }).getAttribute("aria-valuenow")).toBe("203");
  });

  it("moves the nearest thumb on a track click and drags a thumb", async () => {
    await open();
    const fromThumb = () => screen.getByRole("slider", { name: "From" });
    const toThumb = () => screen.getByRole("slider", { name: "To" });
    const track = fromThumb().parentElement as HTMLElement;
    const box = vi
      .spyOn(track, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 400, 32));
    fireEvent.pointerDown(track, { clientX: 40, button: 0 });
    expect(fromThumb().getAttribute("aria-valuenow")).toBe("42");
    expect(fromThumb().getAttribute("aria-valuetext")).toBe("980");
    fireEvent.pointerDown(toThumb(), { clientX: 400, button: 0 });
    fireEvent.pointerMove(toThumb(), { clientX: 200 });
    fireEvent.pointerUp(toThumb());
    expect(toThumb().getAttribute("aria-valuenow")).toBe("202");
    expect(toThumb().getAttribute("aria-valuetext")).toBe("1300");
    box.mockRestore();
  });
});

describe("saved column setup", () => {
  it("starts with the roles and ranges of the last import of the same columns", async () => {
    await open();
    expect(screen.queryByRole("button", { name: "Use the suggested setup" })).toBeNull();
    fireEvent.change(box("Octane"), { target: { value: "info" } });
    const toInput = screen.getByRole<HTMLInputElement>("textbox", { name: "To" });
    fireEvent.change(toInput, { target: { value: "1500" } });
    fireEvent.blur(toInput);
    fireEvent.click(submit());
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });

    await act(async () => {
      await openImportModal({ projectId: "prj_1", paths: ["next.csv"] });
    });
    expect((box("Octane") as HTMLSelectElement).value).toBe("info");
    expect(screen.getByText(/from 900 to 1500 nm/)).toBeTruthy();
    fireEvent.click(button("Use the suggested setup"));
    expect((box("Octane") as HTMLSelectElement).value).toBe("y");
    expect(screen.getByText(/from 900 to 1700 nm/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use the suggested setup" })).toBeNull();
  });

  it("remembers a data type, and reads the class role of an older version as a factor", async () => {
    await open();
    fireEvent.change(box("Data type of Octane"), { target: { value: "categorical" } });
    expect((box("Octane") as HTMLSelectElement).value).toBe("factor");
    fireEvent.click(submit());
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    // A factor of numbers is the class: the engine writes its labels.
    expect(calls.find(isCommit)?.body.roles).toMatchObject({ class_label: "Octane", y: [] });
    expect(calls.find(isCommit)?.body.column_types).toEqual({ Octane: "categorical" });
    const key = "vibechem-import-presets";
    const saved = localStorage.getItem(key) ?? "";
    expect(saved).toContain('"types":{"Octane":"categorical"}');
    localStorage.setItem(key, saved.replace('"Octane":"factor"', '"Octane":"class_label"'));
    await act(async () => {
      await openImportModal({ projectId: "prj_1", paths: ["next.csv"] });
    });
    expect((box("Data type of Octane") as HTMLSelectElement).value).toBe("categorical");
    expect((box("Octane") as HTMLSelectElement).value).toBe("factor");
  });

  it("is not used when a reference value column now holds text", async () => {
    await open();
    fireEvent.click(submit());
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    const text = preview();
    const octane = text.column_stats?.[1];
    if (octane === undefined) throw new Error("no statistics");
    octane.inferred_type = "text";
    text.suggested_roles = { ...text.suggested_roles, y: [], metadata: ["Octane"] };
    engine = () => text;
    await act(async () => {
      await openImportModal({ projectId: "prj_1", paths: ["next.csv"] });
    });
    expect((box("Octane") as HTMLSelectElement).value).toBe("info");
  });
});

describe("problems with a button that solves them", () => {
  const withStat = (index: number, change: object, more: Partial<Preview> = {}) => {
    const table = preview(more);
    Object.assign(table.column_stats?.[index] ?? {}, change);
    engine = (c) => (isCommit(c) ? { dataset_id: "ds_1" } : table);
  };

  it("uses a column with repeated sample IDs as replicate", async () => {
    withStat(0, { duplicate_count: 20 });
    await open();
    expect(screen.getByText(/^Repeated sample IDs: 20\./)).toBeTruthy();
    fireEvent.click(button("Use the column as replicate"));
    expect((box("Sample") as HTMLSelectElement).value).toBe("group_id");
    expect(screen.queryByText(/^Repeated sample IDs/)).toBeNull();
  });

  it("says beside the choice that two files hold the same samples, and only there", async () => {
    withStat(0, { duplicate_count: 60 });
    await open(["spectra.csv", "lab.csv"]);
    expect(screen.getByText(/^The files hold the same sample IDs\./)).toBeTruthy();
    expect(screen.queryByText(/^Repeated sample IDs/)).toBeNull();
    fireEvent.click(button("The same samples"));
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ combine: "join" });
    });
  });

  it("leaves out an empty column, and one where the axis is out of order", async () => {
    withStat(
      1,
      { n_unique: 0, n_missing: 60, problems: ["all_missing"] },
      { warnings: [{ code: "IMPORT_FILE_INVALID", params: { reason: "axis", column: "Octane" } }] },
    );
    await open();
    expect(screen.getByText("Column Octane is empty.")).toBeTruthy();
    expect(screen.getByText(/out of order at Octane\./)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Skip Octane" })[0] as HTMLElement);
    expect((box("Octane") as HTMLSelectElement).value).toBe("skip");
    expect(screen.queryByRole("button", { name: "Skip Octane" })).toBeNull();
  });
});

describe("reading options", () => {
  const toggle = () => button("Reading options");

  it("stay folded for a file that is read without doubt", async () => {
    await open();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("open when the direction of the table was guessed", async () => {
    engine = () => preview({ orientation_reason: "strictly_monotonic_first_column" });
    await open();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("are offered for a damaged workbook too: another rule may read it", async () => {
    engine = () => {
      throw new EngineRequestError(500);
    };
    await open(["C:\\broken.xlsx"]);
    expect(screen.getByRole("button", { name: "Reading options" })).toBeTruthy();
    expect(box("Text encoding")).toBeTruthy();
  });
});

describe("axis unit", () => {
  const unit = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Axis unit" });
  const committed = () => calls.findLast(isCommit)?.body.roles?.["axis_unit"];
  const general = () => {
    const table = preview();
    return preview({
      suggested_roles: {
        ...table.suggested_roles,
        spectral_columns: { from: "900", to: "1700", count: 401, axis_unit: "index" },
      },
    });
  };

  it("starts from the reader's, and the one chosen is shown and imported", async () => {
    engine = (c) => (isCommit(c) ? { dataset_id: "ds_1" } : general());
    await open();
    expect(unit().value).toBe("index");
    expect([...unit().options].map((o) => [o.value, o.textContent])).toEqual([
      ["index", "Index (general)"],
      ["cm-1", "Wavenumber (cm⁻¹, descending)"],
      ["ppm", "Chemical shift (ppm, descending)"],
      ["raman_cm-1", "Raman shift (Δcm⁻¹)"],
      ["nm", "Wavelength (nm)"],
      ["um", "Wavelength (µm)"],
      ["min", "Retention time (min)"],
      ["s", "Retention time (s)"],
      ["mz", "Mass-to-charge (m/z)"],
      ["2theta", "Diffraction angle (2θ, °)"],
      ["degC", "Temperature (°C)"],
      ["eV", "Energy (eV)"],
    ]);
    const summary = () => screen.getByTestId("import-summary").textContent;
    expect(summary()).toContain("from 900 to 1700.");
    fireEvent.change(unit(), { target: { value: "cm-1" } });
    expect(summary()).toContain("from 900 to 1700 cm⁻¹.");
    fireEvent.click(submit());
    await waitFor(() => {
      expect(committed()).toBe("cm-1");
    });
  });

  it("is remembered for the same columns, until the setup is dropped", async () => {
    engine = (c) => (isCommit(c) ? { dataset_id: "ds_1" } : general());
    await open();
    fireEvent.change(unit(), { target: { value: "um" } });
    fireEvent.click(submit());
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    cleanup();
    await open();
    expect(unit().value).toBe("um");
    fireEvent.click(button(/Use the suggested/));
    expect(unit().value).toBe("index");
  });

  it("is there again after a wrong click on Cancel", async () => {
    engine = () => general();
    await open();
    fireEvent.change(unit(), { target: { value: "um" } });
    fireEvent.click(button("Cancel"));
    expect(useImport.getState().pending).toBeNull();
    cleanup();
    await open();
    expect(unit().value).toBe("um");
  });
});
