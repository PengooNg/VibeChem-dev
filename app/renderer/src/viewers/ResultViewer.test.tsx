// SPDX-License-Identifier: GPL-3.0-or-later
// The shared result viewers: each kind of payload, and a node's stored outputs from the engine.
import i18next from "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Table, tableToIPC, vectorFromArray } from "apache-arrow";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppPrefs } from "@/settings/appSettings";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";

import { formatNumber, toTsv } from "./format";
import { ResultViewer } from "./ResultViewer";
import type { PlotSeriesData, SpectraPreviewData, TableData } from "./types";

const engine = vi.hoisted(() => ({ request: vi.fn(), requestArrow: vi.fn() }));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: engine.request,
  requestArrow: engine.requestArrow,
}));

// The interactive plots draw on a canvas and have tests of their own.
vi.mock("@/plots/SpectraOutput", () => ({
  SpectraOutput: (props: { resultKey: string; xUnit: string; yLabel: string }) => (
    <p>{`spectra ${props.resultKey} ${props.xUnit} ${props.yLabel}`}</p>
  ),
}));
vi.mock("@/plots/ValidationPlots", () => ({
  ValidationPlots: (props: { resultKey: string; yUnit: string | null }) => (
    <p>{`validation ${props.resultKey} ${String(props.yUnit)}`}</p>
  ),
}));

function show(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  engine.request.mockReset();
  engine.requestArrow.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  useProject.setState({ project: null, checked: null });
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
});

describe("formatNumber", () => {
  it("keeps counts exact and rounds measured values to three significant figures", () => {
    expect(formatNumber(1557)).toBe("1,557");
    expect(formatNumber(0.27649)).toBe("0.276");
    expect(formatNumber(-0.012345)).toBe("−0.0123");
    expect(formatNumber(Number.NaN)).toBe("–");
  });
});

describe("number preferences", () => {
  afterEach(() => {
    useAppPrefs.setState({ decimal_sign: "point", sig_figs: 4 });
  });

  it("shows numbers and tables with the saved decimal sign and significant figures", () => {
    useAppPrefs.setState({ decimal_sign: "comma", sig_figs: 2 });
    const items = [
      { id: "rmsecv", label: "RMSECV", value: 0.27649 },
      { id: "n", label: "Samples", value: 1557 },
    ];
    show(<ResultViewer payload={{ kind: "numbers", data: { items } }} />);
    expect(screen.getByText("RMSECV").nextElementSibling?.textContent).toBe("0,28");
    expect(screen.getByText("Samples").nextElementSibling?.textContent).toBe("1.557");
    cleanup();

    const data: TableData = { columns: [{ id: "y", label: "y" }], rows: [[1.2345]] };
    show(<ResultViewer payload={{ kind: "table", data }} />);
    const cell = screen.getByRole("cell");
    expect(cell.textContent).toBe("1,2");
    expect(cell.getAttribute("title")).toBe("1,2345");
    expect(toTsv(data.columns, data.rows)).toBe("y\n1.2345"); // exports keep the point
  });
});

describe("numbers", () => {
  const items = [
    { id: "rmsecv", label: "RMSECV", value: 0.27649, unit: "%" },
    { id: "rpd", label: "RPD", value: null },
  ];
  const value = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

  it("shows units, and says which number cannot be computed", () => {
    show(<ResultViewer payload={{ kind: "numbers", data: { items } }} />);
    expect(value("RMSECV")).toBe("0.2765\u2009%"); // 4 significant figures, the default
    expect(value("RPD")).toBe("Cannot be calculated");
    expect(screen.queryByText(/out of date/)).toBeNull();
  });

  it("keeps the trailing zeros of measured values, and whole numbers whole (R127 (g))", () => {
    const values = [0.2, 0.2024, -1.5, 1234.5, 12345.6, 7, Number.NaN];
    const data = { items: values.map((v, i) => ({ id: String(i), label: String(i), value: v })) };
    show(<ResultViewer payload={{ kind: "numbers", data }} />);
    const shown = screen.getAllByRole("definition").map((d) => d.textContent);
    expect(shown).toEqual(["0.2000", "0.2024", "−1.500", "1235", "12350", "7", "–"]);
  });

  it("marks stale numbers and switches to the numbers of one Y column", () => {
    const variants = [{ label: "Sucrose", items: [{ id: "rmsecv", label: "RMSECV", value: 2 }] }];
    show(<ResultViewer payload={{ kind: "numbers", data: { items, stale: true, variants } }} />);
    expect(screen.getByText(/out of date/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Y column"), { target: { value: "Sucrose" } });
    expect(value("RMSECV")).toBe("2");
  });
});

describe("table", () => {
  const data: TableData = {
    columns: [
      { id: "0", label: "Sample" },
      { id: "1", label: "Brix", unit: "%" },
    ],
    rows: [
      ["S10", 17.25],
      ["S2", null],
      ["S1", -3],
    ],
  };
  const samples = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
  const sortBy = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
  };

  it("sorts by a column both ways, numbers by value and missing values last", () => {
    show(<ResultViewer payload={{ kind: "table", data }} />);
    expect(samples()).toEqual(["S10", "S2", "S1"]);
    sortBy("Brix (%)");
    expect(samples()).toEqual(["S1", "S10", "S2"]);
    expect(screen.getByRole("columnheader", { name: "Brix (%)" }).getAttribute("aria-sort")).toBe(
      "ascending",
    );
    sortBy("Brix (%)");
    expect(samples()).toEqual(["S10", "S1", "S2"]);
    sortBy("Sample");
    expect(samples()).toEqual(["S1", "S2", "S10"]);
  });

  it("filters rows and counts them", async () => {
    show(<ResultViewer payload={{ kind: "table", data }} />);
    expect(screen.queryByRole("searchbox")).toBeNull(); // three rows need no search
    cleanup();
    const rows = [...data.rows, ...Array.from({ length: 9 }, (_, i) => [`T${String(i)}`, i])];
    show(<ResultViewer payload={{ kind: "table", data: { ...data, rows } }} />);
    const search = screen.getByRole("searchbox", { name: "Search the table" });
    fireEvent.change(search, { target: { value: "s1" } });
    await waitFor(() => {
      expect(samples()).toEqual(["S10", "S1"]);
    });
    expect(screen.getByText("2 of 12 rows")).toBeTruthy();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(await screen.findByText("No row matches your search.")).toBeTruthy();
  });

  it("copies the shown rows at full precision, without the clipboard permission", () => {
    let copied = "";
    // jsdom has no `execCommand`; Chromium answers it with a `copy` event.
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => {
        const event = Object.assign(new Event("copy", { cancelable: true }), {
          clipboardData: { setData: (_type: string, text: string) => (copied = text) },
        });
        return document.dispatchEvent(event);
      },
    });
    show(<ResultViewer payload={{ kind: "table", data }} />);
    sortBy("Sample");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(copied).toBe("Sample\tBrix (%)\nS1\t-3\nS2\t\nS10\t17.25");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
    Reflect.deleteProperty(document, "execCommand");
  });

  it("keeps tabs and line breaks out of the copied cells", () => {
    expect(toTsv([{ id: "0", label: "a\tb" }], [["x\ny"]])).toBe("a b\nx y");
  });

  it("puts only part of a big table in the page, and says what is left out", () => {
    const wide = Array.from({ length: 60 }, (_, i) => ({ id: String(i), label: `c${String(i)}` }));
    const rows = Array.from({ length: 250 }, () => wide.map((_, i) => i));
    show(
      <ResultViewer payload={{ kind: "table", data: { columns: wide, rows, totalRows: 5000 } }} />,
    );
    expect(screen.getAllByRole("columnheader")).toHaveLength(40);
    expect(screen.getByText(/first 40 of 60 columns/)).toBeTruthy();
    expect(screen.getByText("Only the first 250 of 5,000 rows are loaded.")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(101);
    fireEvent.click(screen.getByRole("button", { name: "Show 100 more" }));
    fireEvent.click(screen.getByRole("button", { name: "Show 50 more" }));
    expect(screen.getAllByRole("row")).toHaveLength(251);
  });
});

describe("spectra", () => {
  const single: SpectraPreviewData = {
    x: [1000, 1500, 2000],
    after: [
      [0, 0.5, 1],
      [1, 1, 1],
    ],
    xUnit: "nm",
    yLabel: "Absorbance",
    sampleIds: ["S1", "S2"],
  };
  const path = (series: string) => document.querySelector(`path[data-series="${series}"]`);
  /** jsdom lays nothing out: give the plot 200 × 100 px. */
  const hover = (clientX: number, clientY: number) => {
    const plot = screen.getByRole("img");
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 100));
    fireEvent(plot, new MouseEvent("pointermove", { bubbles: true, clientX, clientY }));
  };

  it("draws one set of spectra with its axis ends and unit", () => {
    show(<ResultViewer payload={{ kind: "spectra", data: single }} />);
    expect(path("before")).toBeNull();
    expect(path("after")?.getAttribute("d")).toBe(
      "M0.0 500.0L500.0 250.0L1000.0 0.0M0.0 0.0L500.0 0.0L1000.0 0.0",
    );
    expect(screen.getByText("Wavelength (nm)")).toBeTruthy();
    expect(screen.getByText("Samples: 2")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("1,000 to 2,000");
  });

  it("runs wavenumbers from high to low and breaks the line at a missing value", () => {
    const data = { ...single, xUnit: "cm-1", after: [[0, Number.NaN, 1]] };
    show(<ResultViewer payload={{ kind: "spectra", data }} />);
    expect(path("after")?.getAttribute("d")).toBe(
      "M1000.0 500.0m-3 0h6M0.0 0.0m-3 0h6", // each value alone is a short dash
    );
  });

  it("draws Before under After with a legend, and reads both under the pointer", () => {
    const data = {
      ...single,
      before: [
        [0, 0.2, 0.4],
        [0.5, 0.5, 0.5],
      ],
    };
    show(<ResultViewer payload={{ kind: "spectra", data }} />);
    expect(screen.getByText("Before")).toBeTruthy();
    expect(screen.getByText("After")).toBeTruthy();
    expect(path("before")?.getAttribute("stroke-dasharray")).toBe("4 3");
    expect(path("before")?.getAttribute("stroke")).toBe("var(--muted-foreground)");
    expect(path("after")?.getAttribute("stroke")).toBe("var(--primary)");
    expect(screen.queryByText(/separate Y scales/)).toBeNull();

    hover(100, 48);
    expect(document.querySelector("[data-crosshair]")).not.toBeNull();
    expect(document.querySelector("[data-readout]")?.textContent).toMatch(
      /^S1Wavelength 1,500\snmBefore 0.2After 0.5$/,
    );
    fireEvent.pointerLeave(screen.getByRole("img"));
    expect(document.querySelector("[data-crosshair]")).toBeNull();
  });

  it("gives Before and After a scale each when a shared one would flatten one of them", () => {
    const data = { ...single, after: [[0, 0.001, 0.002]], before: [[0, 1, 2]] };
    show(<ResultViewer payload={{ kind: "spectra", data }} />);
    expect(path("before")?.getAttribute("d")).toBe(path("after")?.getAttribute("d"));
    expect(screen.getByText(/separate Y scales/)).toBeTruthy();
  });

  it("keeps the old lines, pale, while a slow recalculation runs", () => {
    show(<ResultViewer dimmed payload={{ kind: "spectra", data: single }} />);
    expect(document.querySelector("[data-dimmed]")?.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Updating…")).toBeTruthy();
    expect(path("after")?.closest(".opacity-40")).not.toBeNull();
    cleanup();
    show(<ResultViewer payload={{ kind: "spectra", data: single }} />);
    expect(document.querySelector("[data-dimmed]")).toBeNull();
    expect(document.querySelector(".opacity-40")).toBeNull();
  });

  it("says so when there is nothing to draw", () => {
    show(<ResultViewer payload={{ kind: "spectra", data: { ...single, after: [] } }} />);
    expect(screen.getByText("There is no data to draw.")).toBeTruthy();
  });
});

describe("plot", () => {
  const labels = { xLabel: "Set", yLabel: "Brix (%)" };
  const showPlot = (data: PlotSeriesData) =>
    show(<ResultViewer payload={{ kind: "plot", data }} />);

  it("draws a box per group with its outliers", () => {
    showPlot({
      ...labels,
      plot: "box",
      groups: [
        { label: "A", values: [1, 2, 3, 4, 5, 100] },
        { label: "B", values: [2, 2, 2] },
      ],
    });
    expect(document.querySelectorAll("[data-box]")).toHaveLength(2);
    expect(
      document.querySelector('[data-box="A"] [data-outliers]')?.getAttribute("data-outliers"),
    ).toBe("1");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("Median 3.5");
    expect(screen.getByText("6 values")).toBeTruthy();
  });

  it("draws a histogram that counts every finite value once", () => {
    showPlot({ ...labels, plot: "histogram", values: [1, 2, 2, 3, Number.NaN] });
    const bins = [...document.querySelectorAll("[data-bin]")];
    expect(bins.reduce((sum, bin) => sum + Number(bin.getAttribute("data-bin")), 0)).toBe(4);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Histogram of Set: 4 values from 1 to 3.",
    );
  });

  it("draws the train/test split as bars from zero", () => {
    showPlot({
      ...labels,
      yLabel: "Samples",
      plot: "bar",
      bars: [
        { label: "Train", value: 90 },
        { label: "Test", value: 30 },
      ],
    });
    const height = (name: string) =>
      Number(document.querySelector(`[data-bar="${name}"]`)?.getAttribute("height"));
    expect(height("Train")).toBeCloseTo(3 * height("Test"));
    expect(screen.getByRole("img", { name: "Samples: Train 90; Test 30" })).toBeTruthy();
  });

  it("draws a scatter with the 1:1 line and a legend for groups", () => {
    const points = [
      { x: 1, y: 1.1, group: "a" },
      { x: 2, y: 1.9, group: "b" },
    ];
    showPlot({ ...labels, plot: "scatter", points, reference: "identity" });
    expect(document.querySelector('[data-reference="identity"]')).not.toBeNull();
    expect(document.querySelectorAll("[data-group]")).toHaveLength(2);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["a", "b"]);
  });

  it("says so when there is no finite value", () => {
    showPlot({ ...labels, plot: "histogram", values: [Number.NaN] });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText(/no numbers to draw/)).toBeTruthy();
  });
});

describe("text", () => {
  it("shows the verdict, its tone and the details", () => {
    show(
      <ResultViewer
        payload={{
          kind: "text",
          data: { tone: "warning", verdict: "Bias is significant.", details: ["p = 0.01"] },
        }}
      />,
    );
    expect(
      screen.getByText("Bias is significant.").closest("[data-tone]")?.getAttribute("data-tone"),
    ).toBe("warning");
    expect(screen.getByText("p = 0.01")).toBeTruthy();
  });
});

describe("a node's stored outputs", () => {
  const SPECTRA_OUT = {
    port_id: "spectra",
    port_type: "Spectra",
    result_key: "res_s",
    summary: {
      axis: { unit: "nm", min: 1000, max: 1100 },
      signal_unit: "absorbance",
      shape: [2, 2],
      y_columns: ["Brix"],
      has_classes: false,
      has_groups: false,
      has_spatial: false,
    },
  };
  const RESULTS_OUT = {
    port_id: "results",
    port_type: "Results",
    result_key: "res_r",
    summary: { kind: "cv", y_unit: "%", leakage_safe: true, metrics: { n_lv: 7, rmsecv: 0.27649 } },
  };
  const floats = (values: number[]) => vectorFromArray(Float64Array.from(values));
  const singles = (values: number[]) => vectorFromArray(Float32Array.from(values));

  const stored = (outputs: unknown[]) => {
    useProject.setState({ project: { project_id: "prj" } as never });
    usePipeline.setState({ meta: { pipeline_id: "ppl" } as never });
    useRun.setState({ nodes: { nd_1: { state: "done", warning: false, stored: true } } });
    engine.request.mockResolvedValue({ outputs });
    engine.requestArrow.mockImplementation(
      (_c: unknown, _m: unknown, _r: unknown, { query }: { query: { view: string } }) => {
        const tables: Record<string, () => Table> = {
          spectra: () =>
            new Table({ x: singles([1000, 1100]), y_0: singles([0, 1]), y_1: singles([1, 2]) }),
          table: () =>
            new Table({
              sample_id: vectorFromArray(["S1", "S2"]),
              Brix: floats([17, Number.NaN]),
              "1000.0": floats([0, 1]),
              "1100.0": floats([1, Number.NaN]),
              row_index: floats([0, 1]),
            }),
        };
        const table = tables[query.view]?.();
        if (table !== undefined) return Promise.resolve(tableToIPC(table));
        const scatter = new Table({
          sample_id: vectorFromArray(["S1", "S2"]),
          repeat: floats([0, 0]),
          y_true_Brix: floats([17, 18]),
          y_pred_Brix: floats([17.1, 17.9]),
          residual_Brix: floats([0.1, -0.1]),
        });
        scatter.schema.metadata.set("y_columns", '["Brix"]');
        return Promise.resolve(tableToIPC(scatter));
      },
    );
  };

  it("draws a histogram over a column of a table result, not over its row numbers", async () => {
    stored([{ ...SPECTRA_OUT, port_id: "table", port_type: "Table", summary: { columns: [] } }]);
    engine.requestArrow.mockImplementation(() =>
      Promise.resolve(
        tableToIPC(new Table({ Brix: floats([17, 18, 19]), row_index: floats([0, 1, 2]) })),
      ),
    );
    show(<ResultViewer nodeId="nd_1" />);
    expect((await screen.findByRole("img")).getAttribute("aria-label")).toContain(
      "Histogram of Brix",
    );
  });

  it("gives the columns and words of a statistics table readable names", async () => {
    stored([{ ...SPECTRA_OUT, port_id: "table", port_type: "Table", summary: { columns: [] } }]);
    engine.requestArrow.mockImplementation(() =>
      Promise.resolve(
        tableToIPC(
          new Table({
            test: vectorFromArray(["ttest_ind"]),
            reject_h0: vectorFromArray([true]),
            "my column": vectorFromArray(["ttest_ind"]),
          }),
        ),
      ),
    );
    show(<ResultViewer nodeId="nd_1" />);
    expect((await screen.findAllByRole("columnheader")).map((h) => h.textContent)).toEqual([
      "Test",
      "Significant",
      "my column",
    ]);
    expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "t-test, two groups",
      "Yes",
      "ttest_ind",
    ]);
  });

  it("formats generated prediction, component and band-integration columns in human words", async () => {
    stored([{ ...SPECTRA_OUT, port_id: "table", port_type: "Table", summary: { columns: [] } }]);
    engine.requestArrow.mockImplementation(() =>
      Promise.resolve(
        tableToIPC(
          new Table({
            sample_id: vectorFromArray(["s1"]),
            y_pred_conc: floats([1.5]),
            pc_1: floats([0.2]),
            "area_baseline_-1e+09_1e+09": floats([12.3]),
            area_baseline_1000_1400: floats([4.5]),
            value_at_1400: floats([0.8]),
          }),
        ),
      ),
    );
    show(<ResultViewer nodeId="nd_1" />);
    expect((await screen.findAllByRole("columnheader")).map((h) => h.textContent)).toEqual([
      "Sample",
      "conc, predicted",
      "PC 1",
      "Area above baseline",
      "Area above baseline (1000–1400)",
      "Signal in the middle of the band (1400)",
    ]);
  });

  it("draws spectra and lists the samples without one column per wavelength", async () => {
    stored([SPECTRA_OUT]);
    show(<ResultViewer nodeId="nd_1" />);
    expect((await screen.findAllByRole("columnheader")).map((h) => h.textContent)).toEqual([
      "Sample",
      "Brix",
    ]);
    await waitFor(() => {
      expect(document.querySelector('path[data-series="after"]')).not.toBeNull();
    });
    expect(screen.getByText("Absorbance")).toBeTruthy();
    expect(screen.queryByText(/out of date/)).toBeNull();
  });

  it("shows the main error first with its unit, and predicted against measured", async () => {
    stored([RESULTS_OUT]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText("Predicted against measured (Brix)")).toBeTruthy();
    const [first] = screen.getAllByRole("term");
    expect(first?.textContent).toBe("Prediction error (RMSECV)");
    expect(first?.nextElementSibling?.textContent).toBe("0.2765\u2009%");
    expect(screen.queryByText(/leakage/)).toBeNull();
  });

  it("draws the interactive plots where there is room, in place of the small ones", async () => {
    stored([SPECTRA_OUT]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = (full: boolean) => (
      <QueryClientProvider client={client}>
        <ResultViewer nodeId="nd_1" full={full} />
      </QueryClientProvider>
    );
    const { rerender } = render(view(false));
    await waitFor(() => {
      expect(document.querySelector('path[data-series="after"]')).not.toBeNull();
    });
    rerender(view(true)); // the small plot is in the cache now, and must go all the same
    expect(await screen.findByText(/^spectra res_\S+ (nm|cm-1) Absorbance$/)).toBeTruthy();
    expect(document.querySelector('path[data-series="after"]')).toBeNull();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2); // the table stays

    cleanup();
    stored([RESULTS_OUT]);
    show(<ResultViewer nodeId="nd_1" full />);
    expect(await screen.findByText(/^validation res_\S+ %$/)).toBeTruthy();
    expect(document.querySelector("figure")).toBeNull();
    expect(screen.getByText("Prediction error (RMSECV)")).toBeTruthy();
  });

  it("asks for no scatter where the engine has no predictions, and gives a p-value no unit", async () => {
    const metrics = { rmsep: 0.5, bias_p: 0.04 };
    stored([
      {
        ...RESULTS_OUT,
        summary: { kind: "statistics", y_unit: "%", leakage_safe: false, metrics },
      },
    ]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText(/may have been used for training/)).toBeTruthy();
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual([
      "0.5000\u2009%",
      "0.04000",
    ]);
    expect(engine.requestArrow).not.toHaveBeenCalled();
  });

  const headings = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

  it("groups several outputs under a heading each, without adding landmarks", async () => {
    stored([RESULTS_OUT, { ...RESULTS_OUT, port_id: "model", port_type: "Model" }]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByRole("group", { name: "Model" })).toBeTruthy();
    expect(headings()).toEqual(["Results", "Model"]);
    expect(screen.queryByRole("region", { name: "Model" })).toBeNull();
  });

  it("does not show the input of a plot again as its selected samples", async () => {
    const plot = (selected: string) => {
      const data = { blockId: "plot.box", params: { selected_rows: selected } };
      usePipeline.setState({ nodes: [{ id: "nd_1", position: { x: 0, y: 0 }, data } as never] });
    };
    try {
      stored([RESULTS_OUT, { ...SPECTRA_OUT, port_id: "selected" }]);
      plot("");
      show(<ResultViewer nodeId="nd_1" />);
      expect(await screen.findByRole("group", { name: "Results" })).toBeTruthy();
      expect(screen.queryByRole("group", { name: "Selected samples" })).toBeNull();
      act(() => {
        plot("1");
      });
      expect(headings()).toEqual(["Results", "Selected samples"]);
    } finally {
      usePipeline.setState({ nodes: [] });
    }
  });

  it("names the ports in the user's language, and tells two of one kind apart by name", async () => {
    await i18next.changeLanguage("vi");
    try {
      stored([RESULTS_OUT, { ...RESULTS_OUT, port_id: "Fingerprint" }]);
      show(<ResultViewer nodeId="nd_1" />);
      const results = i18next.t("canvas.carries.results");
      expect(results).not.toBe("Results");
      expect(await screen.findByRole("group", { name: `${results} (Fingerprint)` })).toBeTruthy();
      expect(headings()).toEqual([`${results} (results)`, `${results} (Fingerprint)`]);
    } finally {
      await i18next.changeLanguage("en");
    }
  });

  it("puts the numbers that decide first, and says what they mean", async () => {
    const metrics = { press: 4, bias_cv: 0.1, rmsecv: 0.6, r2cv: 0.64, n_lv: 3 };
    stored([{ ...RESULTS_OUT, summary: { ...RESULTS_OUT.summary, metrics } }]);
    show(<ResultViewer nodeId="nd_1" />);
    const lead = await screen.findByLabelText("Key numbers");
    expect(
      within(lead)
        .getAllByRole("term")
        .map((d) => d.textContent),
    ).toEqual(["Prediction error (RMSECV)", "R² (cross-validation)"]);
    // 0.6 / √(1 − 0.64) = 1: the error of the mean of the same samples.
    expect(
      screen.getByText(/RMSE is 0\.6\s%\s\(vs\. 1\s%\sfor a constant-mean baseline\)/),
    ).toBeTruthy();
    expect(screen.getByText("Bias").closest("details")?.open).toBe(false);
  });

  it("warns when guessing the mean is as good as the model", async () => {
    const metrics = { rmsecv: 0.67, r2cv: -0.3 };
    stored([{ ...RESULTS_OUT, summary: { ...RESULTS_OUT.summary, metrics } }]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText(/No better than a constant-mean baseline/)).toBeTruthy();
  });

  it("counts the right classes and compares with always guessing the largest one", async () => {
    const summary = {
      kind: "kfold",
      y_unit: null,
      leakage_safe: true,
      metrics: { accuracy_cv: 0.8 },
      confusion: {
        classes: ["a", "b"],
        matrix: [
          [5, 1],
          [1, 3],
        ],
      },
    };
    stored([{ ...RESULTS_OUT, summary }]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText(/^8 of 10 samples .* would get 6 right\.$/)).toBeTruthy();
  });

  it("gives the numbers of a test names of their own", async () => {
    const metrics = { statistic: 2.5, p_value: 0.01, df: 9 };
    const summary = { kind: "statistics", y_unit: "%", leakage_safe: true, metrics };
    stored([{ ...RESULTS_OUT, summary }]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText("p-value")).toBeTruthy();
    expect(screen.getByText("Test statistic")).toBeTruthy();
    expect(screen.getByText("Degrees of freedom")).toBeTruthy();
  });

  it("keeps a trained model beside its results, which still say more", async () => {
    const producer = { block_id: "model.pls", block_version: "1", params: {} };
    const model = { ...RESULTS_OUT, port_id: "model", port_type: "Model", summary: { producer } };
    stored([RESULTS_OUT, model]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByLabelText("Key numbers")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Model" })).toBeTruthy();
    cleanup();
    stored([model]);
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText(/Connect it to a Validation node/)).toBeTruthy();
  });

  it("marks outputs that are out of date", async () => {
    stored([RESULTS_OUT]);
    useProject.setState({
      checked: { valid: true, leakageSafe: true, staleNodes: ["nd_1"], issues: [] },
    });
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText(/may be out of date/)).toBeTruthy();
  });

  it("marks them while a run is going too", async () => {
    stored([RESULTS_OUT]);
    useRun.setState({ hud: { ...EMPTY_HUD, kind: "running" } });
    show(<ResultViewer nodeId="nd_1" />);
    expect(await screen.findByText(/may be out of date/)).toBeTruthy();
  });

  it("offers the numbers of each Y column, a squared error without the unit of Y", async () => {
    const per_column = { octane: { rmsecv: 0.25, press: 4.5678 }, moisture: { rmsecv: 0.75 } };
    stored([{ ...RESULTS_OUT, summary: { ...RESULTS_OUT.summary, per_column } }]);
    show(<ResultViewer nodeId="nd_1" />);
    const pick = await screen.findByLabelText("Y column");
    fireEvent.change(pick, { target: { value: "octane" } });
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual([
      "0.2500\u2009%",
      "4.568",
    ]);
  });

  it("says that a block has not run, or that its outputs could not be read", async () => {
    show(<ResultViewer nodeId="nd_1" />);
    expect(screen.getByText("Run this node to see its results.")).toBeTruthy();
    cleanup();
    stored([]);
    engine.request.mockRejectedValue(new Error("boom"));
    show(<ResultViewer nodeId="nd_1" />);
    expect((await screen.findByRole("alert")).textContent).toContain("not responding");
  });
});

describe("column histograms", () => {
  const data: TableData = {
    columns: [
      { id: "0", label: "Sample", histogram: true },
      { id: "1", label: "Brix", histogram: true },
      { id: "2", label: "Constant", histogram: true },
      { id: "3", label: "Huge", histogram: true },
      { id: "4", label: "Plain" },
    ],
    rows: [
      ["a", 1, 5, -1.7e308, 1],
      ["b", 2, 5, 1.7e308, 2],
      ["c", Number.NaN, 5, 0, 3],
      ["d", Number.POSITIVE_INFINITY, null, 0, 4],
    ],
  };

  it("draws one for each number column with a spread, from its finite values only", () => {
    show(<ResultViewer payload={{ kind: "table", data }} />);
    const spark = screen.getByRole("img");
    expect(spark.getAttribute("aria-label")).toBe("Histogram of Brix: 2 values from 1 to 2.");
    const heights = [...spark.querySelectorAll("rect")].map((r) => r.getAttribute("height"));
    expect(heights).toHaveLength(12);
    expect([heights[0], heights[11]]).toEqual(["1", "1"]);
    expect(heights.every((h) => Number.isFinite(Number(h)))).toBe(true);
    expect(screen.getByRole("columnheader", { name: "Brix" })).toBeTruthy();
  });
});

describe("copied text", () => {
  it("keeps text from a file from running as a spreadsheet formula", () => {
    const text = toTsv(
      [{ id: "0", label: "=cmd" }],
      [['=HYPERLINK("http://x")'], ["@SUM(A1)"], ["-2+3"], ["\t=1"], ["-0.5"], [-3], ["+1e3"]],
    );
    expect(text.split("\n")).toEqual([
      "'=cmd",
      `'=HYPERLINK("http://x")`,
      "'@SUM(A1)",
      "'-2+3",
      " =1",
      "-0.5",
      "-3",
      "+1e3",
    ]);
  });
});
