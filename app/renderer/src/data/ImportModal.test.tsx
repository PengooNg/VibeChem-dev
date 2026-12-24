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
    expect(note.textContent).toContain("turn on “Drop rows without Y”");
    expect(button("Import").disabled).toBe(false);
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
    expect(screen.getByText("Reading…")).toBeTruthy();
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
    expect(await screen.findByText(/^0\.[1-9] s$/)).toBeTruthy();
    expect(button("Import").disabled).toBe(true);
    expect(await screen.findByText("60 samples × 401 variables, 1 target, 0 missing")).toBeTruthy();
    expect(screen.queryByText("Reading…")).toBeNull();
    expect(button("Import").disabled).toBe(false);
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
    expect(screen.getByText("Reading was cancelled.")).toBeTruthy();
    await waitFor(() => {
      expect(calls.at(-1)).toMatchObject({
        method: "delete",
        route: "/api/v1/projects/{project_id}/imports/jobs/{import_id}",
      });
    });
    engine = () => preview();
    fireEvent.click(button("Retry a.csv"));
    expect(await screen.findByText(/60 samples/)).toBeTruthy();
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
    expect(screen.getByText(/60 samples/)).toBeTruthy();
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
    expect(button("Import").disabled).toBe(true);
    // The rules show even though nothing was read: another one may help.
    expect(box("Encoding")).toBeTruthy();
    fireEvent.click(button("Remove gasoline.csv"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/or drop files here/)).toBeTruthy();
  });

  it("adds dropped files, and says when their place is not known", async () => {
    await open([]);
    const file = new File(["x"], "b.csv");
    fireEvent.drop(screen.getByTestId("import-drop"), { dataTransfer: { files: [file] } });
    expect(screen.getByRole("alert").textContent).toContain("Add files…");
    window.vibechem = { pathForFile: () => "C:\\b.csv" } as never;
    fireEvent.drop(screen.getByTestId("import-drop"), { dataTransfer: { files: [file] } });
    expect(await screen.findByText(/60 samples/)).toBeTruthy();
    expect(lastRead()).toEqual({ paths: ["C:\\b.csv"], format_hint: "auto" });
  });
});

describe("reading rules", () => {
  it("reads again with another orientation, without picking the file again", async () => {
    engine = () =>
      preview({ orientation_reason: "strictly_monotonic_first_column", title_rows: ["a", "b"] });
    await open();
    const reason = "The first column looks like a spectral axis";
    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.getByText("Skipped 2 title rows above the table.")).toBeTruthy();
    fireEvent.click(button("Samples in columns"));
    await waitFor(() => {
      expect(lastRead()).toMatchObject({ orientation: "columns" });
    });
    await waitFor(() => {
      expect(button("Import").disabled).toBe(false);
    });
    expect(button("Samples in columns").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(reason)).toBeNull();
  });

  it("shows what was detected, and keeps the user's roles when the columns are the same", async () => {
    await open();
    expect(within(box("Encoding")).getByText("Auto: UTF-8")).toBeTruthy();
    fireEvent.change(box("Octane"), { target: { value: "info" } });
    fireEvent.change(box("Decimal"), { target: { value: "," } });
    await waitFor(() => {
      expect(button("Import").disabled).toBe(false);
    });
    expect(lastRead()).toMatchObject({ decimal: "," });
    expect((box("Octane") as HTMLSelectElement).value).toBe("info");
  });

  it("does not import what an older, slower read answers", async () => {
    await open();
    const late: ((p: Preview) => void)[] = [];
    // The table that is replaced is also dropped (`delete`): that is not a read.
    engine = (c) => (isRead(c) ? new Promise((resolve) => late.push(resolve)) : null);
    fireEvent.change(box("Decimal"), { target: { value: "," } });
    await waitFor(() => {
      expect(late).toHaveLength(1);
    });
    fireEvent.change(box("Decimal"), { target: { value: "." } });
    await waitFor(() => {
      expect(late).toHaveLength(2);
    });
    await act(async () => {
      late[1]?.(preview({ n_rows: 7 }));
      late[0]?.(preview({ n_rows: 99 }));
      await Promise.resolve();
    });
    expect(await screen.findByText(/^7 samples/)).toBeTruthy();
    expect(screen.queryByText(/^99 samples/)).toBeNull();
  });
});

describe("several files and sheets", () => {
  it("joins files by an ID column", async () => {
    await open(["a.csv", "b.csv"]);
    fireEvent.click(button("Join by ID"));
    fireEvent.change(await screen.findByRole("combobox", { name: "ID column" }), {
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
    fireEvent.click(screen.getByRole("checkbox", { name: "Import sheet Val" }));
    await waitFor(() => {
      expect(button("Import 2 sheets").disabled).toBe(false);
    });
    fireEvent.change(box("Octane"), { target: { value: "skip" } });
    fireEvent.click(button("Apply to all sheets with the same columns"));
    expect(screen.getByText("Applied to 1 other sheet.")).toBeTruthy();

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
    expect((await screen.findByRole("alert")).textContent).toContain("HTTP 500");
    expect(usePipeline.getState().nodes).toHaveLength(1);
    expect(useImport.getState().pending?.ticked).toEqual(["Val"]);
  });
});

describe("ranges", () => {
  it("snaps to columns, follows the names, and sends overlapping ranges with their ports", async () => {
    engine = (c) =>
      isCommit(c)
        ? { dataset_id: "ds_1", outputs: [{ port_id: "nir_low" }, { port_id: "r_1300_1700" }] }
        : preview();
    await open();
    const name = () => screen.getAllByRole<HTMLInputElement>("textbox", { name: "Range name" });
    expect(name()[0]?.value).toBe("900–1700");
    // As wide as its value: a fixed width cut "2000.000–1000.000".
    expect(name()[0]?.className).toContain("field-sizing-content");
    fireEvent.change(screen.getByRole("slider", { name: /^Last column/ }), {
      target: { value: "302" },
    });
    expect(name()[0]?.value).toBe("900–1500");
    expect(screen.getByText("900 … 1500")).toBeTruthy();
    expect(screen.getByText(/^60 samples × 301 variables/)).toBeTruthy();
    fireEvent.change(name()[0] as HTMLInputElement, { target: { value: "NIR low" } });
    fireEvent.click(button("Add range"));
    expect(name().map((n) => n.value)).toEqual(["NIR low", "1300–1700"]);
    // Columns in both ranges count once.
    expect(screen.getByText(/^60 samples × 401 variables/)).toBeTruthy();

    fireEvent.click(button("Import"));
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    expect(calls.find(isCommit)?.body.roles).toMatchObject({
      spectral_columns: { from: "900", to: "1500" },
      ranges: [
        { name: "NIR low", from: "900", to: "1500", role: "features" },
        { name: "1300–1700", from: "1300", to: "1700", role: "features" },
      ],
    });
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({
      dataset_id: "ds_1",
      output_ports: "nir_low,r_1300_1700",
    });
  });

  it("refuses two ranges with one name", async () => {
    await open();
    fireEvent.click(button("Add range"));
    for (const field of screen.getAllByRole("textbox", { name: "Range name" })) {
      fireEvent.change(field, { target: { value: "NIR" } });
    }
    expect(screen.getByRole("alert").textContent).toContain("same name");
    expect(button("Import").disabled).toBe(true);
  });
});

describe("saved column setup", () => {
  it("offers the roles and ranges of an earlier import of the same columns", async () => {
    await open();
    expect(screen.queryByRole("button", { name: "Apply saved column setup" })).toBeNull();
    fireEvent.change(box("Octane"), { target: { value: "info" } });
    fireEvent.change(screen.getByRole("slider", { name: /^Last column/ }), {
      target: { value: "302" },
    });
    fireEvent.click(button("Import"));
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });

    await act(async () => {
      await openImportModal({ projectId: "prj_1", paths: ["next.csv"] });
    });
    expect((box("Octane") as HTMLSelectElement).value).toBe("y");
    fireEvent.click(button("Apply saved column setup"));
    expect((box("Octane") as HTMLSelectElement).value).toBe("info");
    expect(screen.getByText("900 … 1500")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply saved column setup" })).toBeNull();
  });
});

describe("file list", () => {
  it("names the detected type beside each file of the kind the engine read it from", async () => {
    engine = () => preview({ detected_format: "jcamp" });
    await open(["C:\\data\\a.JDX", "C:\\data\\b.jdx", "C:\\data\\c.csv"]);
    await screen.findByText(/60 samples/);
    const row = (name: string) => within(screen.getByText(name).closest("li") as HTMLElement);
    expect(row("a.JDX").getByText("jcamp")).toBeTruthy();
    expect(row("b.jdx").getByText("jcamp")).toBeTruthy();
    expect(row("c.csv").queryByText("jcamp")).toBeNull();
  });

  it("names no type while the files are not read", async () => {
    engine = () => {
      throw new EngineRequestError(500);
    };
    await open();
    expect(screen.queryByText("csv")).toBeNull();
  });
});
