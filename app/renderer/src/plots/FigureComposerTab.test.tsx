// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useProfiles } from "@/hints/profilesState";
import i18n from "@/i18n";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { type FigurePanel, useFigureComposer } from "./figureComposer";
import { FigureComposerModal } from "./FigureComposerModal";
import { FigureComposerTab } from "./FigureComposerTab";

// The store, sizes and panel helpers stay real; only the engine round-trip is mocked.
const mockExport = vi.hoisted(() => vi.fn());
const mockExportBatch = vi.hoisted(() => vi.fn());
vi.mock("./figureComposer", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  exportFigure: mockExport,
  exportFigureBatch: mockExportBatch,
}));

const saveFile = vi.fn();
const pickFolder = vi.fn();

function panel(id: string, title: string, seriesCount = 1): FigurePanel {
  return {
    id,
    kind: "line",
    series: Array.from({ length: seriesCount }, (_, index) => ({
      x: [0, 1, 2],
      y: [index, index + 1, index],
    })),
    x_label: "x",
    y_label: "y",
    title,
    invert_x: false,
  };
}

const store = () => useFigureComposer.getState();
/** Open the composer with these charts in it. */
function open(...panels: FigurePanel[]) {
  for (const item of panels) store().addPanel(item);
  render(<FigureComposerTab />);
}
const size = () => screen.getByLabelText<HTMLSelectElement>("Size");
const chooseSize = (value: string) => fireEvent.change(size(), { target: { value } });
const slide = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("slider", { name }), { target: { value } });
const setNumber = (label: string, value: string) => {
  const input = screen.getByLabelText<HTMLInputElement>(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};
const saveButton = () => screen.getByRole("button", { name: "Export" });
const warning = (code: string) =>
  document.querySelector(`[data-preflight-warning="${code}"]`)?.textContent;

beforeEach(() => {
  for (const mock of [saveFile, pickFolder, mockExport, mockExportBatch]) mock.mockReset();
  window.vibechem = { saveFile, pickFolder } as unknown as NonNullable<typeof window.vibechem>;
  store().reset();
  useProject.setState({ project: { project_id: "prj_1" } as never });
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
  store().reset();
});

describe("without a chart", () => {
  it.each(["en", "ja", "vi", "zh"])("says in %s how to get one, and shows no option", async (l) => {
    await i18n.changeLanguage(l);
    open();
    const hint = document.querySelector("[data-figure-empty]")?.textContent;
    expect(hint).toContain(i18n.t("plots.exploration.add_to_figure"));
    expect(hint).toContain(i18n.t("right_drawer.tab.results"));
    expect(hint).not.toContain("{{");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("adding a block of the pipeline", () => {
  const points = { type: "points", panel: 0, name: "", x: [1, 2], y: [3, 4], rows: [0, 1] };
  const vectors = { type: "vectors", panel: 0, names: ["oil"], loadings: [[1, 0]] };
  const biplot = { kind: "linear_projection", title: "Biplot", series: [points, vectors] };
  const line = {
    kind: "line",
    title: "Line",
    series: [{ type: "line", panel: 0, name: "", x: [1, 2], y: [1, 2] }],
  };
  const heatmap = {
    kind: "heatmap",
    series: [{ type: "heatmap", panel: 0, x: [1, 2], y: ["s"], z: [[1, 2]] }],
  };

  /** Choose the one finished block, whose stored figure is this. */
  async function add(figure: object) {
    usePipeline.setState({
      meta: { pipeline_id: "ppl_1" } as never,
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "plot.combine" },
        },
      ],
    });
    useRun.setState({ ...EMPTY, nodes: { nd_1: { state: "done", warning: false, stored: true } } });
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(["outputs", "prj_1", "ppl_1", "nd_1"], {
      outputs: [{ port_id: "figure", port_type: "Figure", result_key: "rk_1" }],
    });
    client.setQueryData(["viewer-figure", "prj_1", "rk_1"], figure);
    render(
      <QueryClientProvider client={client}>
        <FigureComposerTab />
      </QueryClientProvider>,
    );
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /Add panel from pipeline/ }), {
        target: { value: "nd_1" },
      });
      await Promise.resolve();
    });
  }
  afterEach(() => {
    usePipeline.setState({ meta: null, nodes: [] });
    useRun.setState({ ...EMPTY });
  });

  it("takes a biplot", async () => {
    await add(biplot);
    await screen.findByRole("button", { name: "Export" });
    expect(store().panels).toMatchObject([
      { kind: "scatter", title: "Biplot", series: [{ x: [1, 2], y: [3, 4] }, { label: "oil" }] },
    ]);
  });

  it("takes every chart of a combined figure once, in its order", async () => {
    const series = [biplot, line].map((figure, panel) => ({ type: "figure", panel, figure }));
    await add({ kind: "combined", series });
    await screen.findByRole("button", { name: "Export" });
    expect(store().panels.map((item) => item.title)).toEqual(["Biplot", "Line"]);
  });

  it("says why nothing was added for a heat map", async () => {
    await add(heatmap);
    expect((await screen.findByRole("status")).textContent).toContain("only lines and points");
    expect(store().panels).toEqual([]);
  });
});

describe("size", () => {
  it("starts as one journal column with a clean Export button", () => {
    open(panel("p0", "Alpha"));
    expect(size().selectedOptions[0]?.textContent).toBe("Journal, one column, 85 mm");
    expect(saveButton().textContent).toBe("Export");
  });

  it("offers every publisher, even one without published widths, with its metadata", () => {
    open(panel("p0", "Alpha"));
    const names = [...size().options].map((option) => option.textContent);
    expect(names).toContain("Elsevier, 1.5 columns, 140 mm");
    expect(names).not.toContain("ACS, 1.5 columns, 140 mm");
    for (const publisher of ["MDPI", "Springer", "SAGE", "Taylor & Francis"]) {
      expect(names).toContain(publisher);
    }
    chooseSize("elsevier middle");
    expect(size().value).toBe("elsevier middle");
    // The publisher's sharpness for line drawings comes with it.
    expect(store()).toMatchObject({ journal: "elsevier", customWidthMm: 140, dpi: 1000 });
    expect(screen.getByText("Source: www.elsevier.com, checked 2026-12-22")).toBeDefined();
    const sourceLine = screen.getByText("Source: www.elsevier.com, checked 2026-12-22");
    expect(sourceLine.parentElement?.textContent).toContain("Lines 1000");

    chooseSize("springer");
    expect(size().value).toBe("springer");
    expect(document.querySelector("[data-journal-unconfirmed]")?.textContent).toContain(
      "check the journal's guide",
    );
    expect(screen.getByLabelText("Width (mm)")).toBeDefined();

    chooseSize("mdpi");
    expect(size().value).toBe("mdpi");
    expect(document.body.textContent).toContain("Recommended 600");
  });

  it("gives a slide large text, and paper its small text back", () => {
    open(panel("p0", "Alpha"));
    chooseSize("slide");
    expect(size().value).toBe("slide");
    expect(store()).toMatchObject({ customWidthMm: 254, fontPt: 14, linePt: 2 });
    chooseSize("generic two");
    expect(store()).toMatchObject({ template: "double", customHeightMm: null, fontPt: 8 });
  });

  it("keeps the size it has when the user takes over, also from a slide", () => {
    open(panel("p0", "Alpha"));
    expect(screen.queryByLabelText("Width (mm)")).toBeNull();
    chooseSize("custom");
    setNumber("Width (mm)", "140");
    setNumber("Height (mm)", "90");
    const preflight = within(screen.getByRole("region", { name: "Preflight" }));
    expect(preflight.getByText("140.0 × 90.0 mm")).toBeDefined();
    expect(screen.getByLabelText("Width (mm)").getAttribute("min")).toBe("20");
    expect(screen.getByLabelText("Width (mm)").getAttribute("max")).toBe("500");
    expect(screen.getByLabelText("Height (mm)").getAttribute("min")).toBe("20");
    expect(screen.getByLabelText("Height (mm)").getAttribute("max")).toBe("600");
    expect(screen.getByLabelText("Height (mm)").getAttribute("placeholder")).toBe("Auto height");
    expect(screen.getByLabelText("DPI").getAttribute("min")).toBe("72");
    expect(screen.getByLabelText("DPI").getAttribute("max")).toBe("1200");
    chooseSize("slide");
    chooseSize("custom");
    expect(size().value).toBe("custom");
    // Clearing or clicking Auto height returns to the automatic height.
    fireEvent.click(screen.getAllByRole("button", { name: "Auto height" })[0] as HTMLElement);
    expect(store().customHeightMm).toBeNull();
  });

  it("commits NumberField on Enter/blur and reverts on Escape or invalid input", () => {
    open(panel("p0", "Alpha"));
    const dpi = screen.getByLabelText<HTMLInputElement>("DPI");
    expect(dpi.value).toBe("300");
    // Mid-keystroke typing does not commit yet.
    fireEvent.change(dpi, { target: { value: "600" } });
    expect(store().dpi).toBe(300);
    // Escape reverts cleanly to the committed value.
    fireEvent.keyDown(dpi, { key: "Escape" });
    expect(dpi.value).toBe("300");
    expect(store().dpi).toBe(300);
    // Clearing a required numeric field reverts on blur instead of clearing state.
    fireEvent.change(dpi, { target: { value: "" } });
    fireEvent.blur(dpi);
    expect(dpi.value).toBe("300");
    expect(store().dpi).toBe(300);
    // Enter commits and clamps to bounds.
    fireEvent.change(dpi, { target: { value: "600" } });
    fireEvent.keyDown(dpi, { key: "Enter" });
    expect(store().dpi).toBe(600);
  });

  it("updates preview height live for aspect ratios and wires framing controls", () => {
    open(panel("p0", "Alpha"));
    const page = () => screen.getByRole("img", { name: "Preview of the figure" });
    // Default open axes, outside ticks, no grid, normal spacing.
    expect(page().getAttribute("data-frame-style")).toBe("open");
    expect(page().getAttribute("data-tick-direction")).toBe("out");
    expect(page().getAttribute("data-panel-spacing")).toBe("normal");
    expect(page().querySelector("[data-frame-axes='open']")).not.toBeNull();
    expect(page().querySelector("[data-grid]")).toBeNull();

    // Aspect ratio 1:1 makes an 85 mm single-column figure 85.0 × 85.0 mm immediately.
    fireEvent.change(screen.getByLabelText("Aspect ratio"), { target: { value: "1:1" } });
    expect(store().aspectRatio).toBe("1:1");
    expect(
      within(screen.getByRole("region", { name: "Preflight" })).getByText("85.0 × 85.0 mm"),
    ).toBeDefined();

    // Full box removes the open-axes path and sets data-frame-style="box".
    fireEvent.click(screen.getByRole("button", { name: "Full box" }));
    expect(store().frameStyle).toBe("box");
    expect(page().getAttribute("data-frame-style")).toBe("box");
    expect(page().querySelector("[data-frame-axes='open']")).toBeNull();

    // Tick direction Inside updates preview ticks.
    fireEvent.click(screen.getByRole("button", { name: "Inside" }));
    expect(store().tickDirection).toBe("in");
    expect(page().getAttribute("data-tick-direction")).toBe("in");

    // Gridlines toggle draws gridlines in the preview.
    fireEvent.click(screen.getByRole("checkbox", { name: "Gridlines" }));
    expect(store().showGrid).toBe(true);
    expect(page().querySelector("[data-grid]")).not.toBeNull();

    // Panel spacing Tight / Wide updates state and preview attribute.
    fireEvent.click(screen.getByRole("button", { name: "Wide" }));
    expect(store().panelSpacing).toBe("wide");
    expect(page().getAttribute("data-panel-spacing")).toBe("wide");
  });

  it("numbers the axes as the saved file does", () => {
    const series = [{ x: [1100, 2490], y: [-0.14, 0.21] }];
    open({ ...panel("p0", "Loadings"), series }, { ...panel("p1", "Other"), series });
    const page = screen.getByRole("img", { name: "Preview of the figure" });
    const first = page.querySelector('[data-panel="p0"]');
    const texts = [...(first?.querySelectorAll("text") ?? [])].map((text) => text.textContent);
    // Read from a PNG that figures.py wrote for these ranges at 85 mm in two columns.
    expect(texts).toEqual(["a", "1500", "2000", "2500", "0.0", "0.2"]);
  });

  it("warns when the text or the height breaks a limit", () => {
    open(panel("p0", "Alpha"));
    slide("Text size", "5");
    expect(warning("FONT_BELOW_6PT")).toContain("below 6 pt");
    setNumber("DPI", "150");
    expect(warning("DPI_BELOW_300")).toContain("below 300");
    expect(screen.getByText("150 DPI")).toBeDefined();
    setNumber("DPI", "300");
    chooseSize("nature one");
    expect(warning("FONT_BELOW_6PT")).toBeUndefined();
    slide("Text size", "4.5");
    expect(warning("TEXT_BELOW_MIN")).toContain("4.5 pt");
    expect(warning("TEXT_BELOW_MIN")).toContain("at least 5 pt");
    slide("Text size", "8");
    setNumber("Height (mm)", "200");
    expect(warning("HEIGHT_ABOVE_MAX")).toContain("170 mm");
  });

  it("shows the live preflight readout and format advice", () => {
    open(panel("p0", "Alpha"));
    const preflight = within(screen.getByRole("region", { name: "Preflight" }));
    expect(preflight.getByText("85.0 × 63.8 mm")).toBeDefined();
    expect(preflight.getByText("1004 × 753 px")).toBeDefined();
    expect(preflight.getByText("300 DPI")).toBeDefined();
    expect(preflight.getByText("8 pt")).toBeDefined();
    const advice = document.querySelector("[data-format-advice]")?.textContent;
    expect(advice).toContain("Best for plots: PDF / SVG");
    expect(advice).toContain("For images and spectral maps: TIFF / PNG");
    expect(document.querySelector("[data-last-format-note]")?.textContent).toContain(
      "last one cannot be unchecked",
    );
  });

  it("lets several charts be laid out in a chosen number of rows", () => {
    open(panel("p0", "Alpha"), panel("p1", "Beta"));
    fireEvent.change(screen.getByLabelText("Rows"), { target: { value: "1" } });
    expect(store().rowsOverride).toBe(1);
    expect(screen.getAllByText("1004 × 376 px").length).toBeGreaterThanOrEqual(1);
  });
});

describe("the preview", () => {
  const page = () => screen.getByRole("img", { name: "Preview of the figure" });
  const ends = (index: number) =>
    page().querySelectorAll("polyline")[index]?.getAttribute("points")?.split(" ") ?? [];
  const far = { ...panel("p1", "Beta"), series: [{ x: [2, 4], y: [0, 3] }] };

  it("draws the points of a scatter as points and a line as a line", () => {
    open(panel("p0", "Alpha"), { ...panel("p1", "Beta"), kind: "scatter" });
    expect(page().querySelectorAll("polyline")).toHaveLength(1);
    expect(page().querySelectorAll("circle")).toHaveLength(3);
  });

  it("lets the user type the titles on the chart", () => {
    open(panel("p0", "Alpha"));
    fireEvent.change(screen.getByRole("textbox", { name: "Chart title" }), {
      target: { value: "Honey" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "X-axis title" }), {
      target: { value: "" },
    });
    expect(store().panels[0]).toMatchObject({ title: "Honey", x_label: null, y_label: "y" });
  });

  it("letters the charts only when there are several", () => {
    open(panel("p0", "Alpha"));
    expect(within(page()).queryByText("a")).toBeNull();
    act(() => {
      store().addPanel(far);
    });
    fireEvent.change(screen.getByLabelText("Panel labels"), { target: { value: "(a)" } });
    expect(within(page()).getByText("(b)")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Panel labels"), { target: { value: "none" } });
    expect(within(page()).queryByText("(b)")).toBeNull();
  });

  it("draws both charts on one X range when the axis is shared", () => {
    open(panel("p0", "Alpha"), far);
    const x = (point: string | undefined) => Number(point?.split(",")[0]);
    const before = x(ends(0).at(-1));
    fireEvent.click(screen.getByLabelText("Same X axis for all charts"));
    expect(x(ends(0).at(-1))).toBeLessThan(before); // 2 of 4 is the middle now
  });

  it("names a series once in one legend for all charts", () => {
    open(panel("p0", "Alpha"), far);
    // Discoverable before any name is typed; it applies once names exist.
    expect(screen.getByLabelText("One legend for all charts")).toBeDefined();
    fireEvent.click(screen.getByLabelText("One legend for all charts"));
    expect(within(page()).queryAllByText("mean")).toHaveLength(0);
    for (const name of ["Name of line or group a1", "Name of line or group b1"]) {
      fireEvent.change(screen.getByLabelText(name), { target: { value: "mean" } });
    }
    expect(within(page()).getAllByText("mean")).toHaveLength(1);
  });

  it("uses the chosen panel letter style in the sidebar and legend names", () => {
    open(panel("p0", "Alpha"), far);
    fireEvent.change(screen.getByLabelText("Panel labels"), { target: { value: "(a)" } });
    expect(screen.getAllByRole("listitem")[1]?.textContent).toContain("(b)");
    expect(screen.getAllByLabelText("Name of line or group (b)1")).toHaveLength(1);
  });

  const named = (id: string, ...labels: (string | null)[]): FigurePanel => ({
    ...panel(id, "Alpha"),
    series: labels.map((label, i) => ({ x: [0, 1, 2], y: [i, i + 1, i], label })),
  });
  const strokes = () =>
    [...page().querySelectorAll("polyline")].map((line) => line.getAttribute("stroke"));

  it("gives lines with one name one colour, as the file does", () => {
    open(named("p0", null, "A", "A", "B"));
    const [unnamed, first, second, other] = strokes();
    expect(second).toBe(first);
    expect(new Set([unnamed, first, other]).size).toBe(3);
    expect(within(page()).getAllByText("A")).toHaveLength(1);
  });

  it("puts the legend right of the plot, clear of the X title", () => {
    open(named("p0", "Honey", "Apple"));
    const frame = page().querySelector("rect");
    const right = Number(frame?.getAttribute("x")) + Number(frame?.getAttribute("width"));
    const bottom = Number(frame?.getAttribute("y")) + Number(frame?.getAttribute("height"));
    for (const name of ["Honey", "Apple"]) {
      const text = within(page()).getByText(name);
      expect(Number(text.getAttribute("x"))).toBeGreaterThan(right);
      expect(Number(text.getAttribute("y"))).toBeLessThan(bottom);
    }
  });

  it("cuts long names in the middle, so that the plot keeps its room", () => {
    open(
      named(
        "p0",
        ...[1, 2].map((i) => `Sample lot 2026, Acacia honey from the north, ${String(i)}`),
      ),
    );
    const frame = page().querySelector("rect");
    expect(Number(frame?.getAttribute("width"))).toBeGreaterThan(241 * 0.3); // 85 mm = 241 pt
    expect(within(page()).getByText(/^Sample.*….*1$/)).toBeDefined();
  });

  it("keeps the legend of each chart when one legend has too many names", () => {
    const names = Array.from({ length: 14 }, (_, i) => `s${String(i)}`);
    store().setSettings({ sharedLegend: true, template: "double" });
    open(named("p0", ...names.slice(0, 7)), named("p1", ...names.slice(7)));
    expect(page().querySelector("[data-shared-legend]")).toBeNull();
    expect(within(page()).getByText("s13")).toBeDefined();
  });

  it("draws in all 7 scientific palettes", () => {
    open(panel("p0", "Alpha"));
    const colour = () => page().querySelector("polyline")?.getAttribute("stroke");
    expect(colour()).toBe("#0072B2");
    const group = screen.getByRole("group", { name: "Colours" });
    expect(within(group).getAllByRole("button")).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "Bright colours" }));
    expect(colour()).toBe("#4E79A7");
    fireEvent.click(screen.getByRole("button", { name: "Blue to yellow (Plasma)" }));
    expect(store().palette).toBe("plasma");
    expect(colour()).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("the charts", () => {
  it("moves, removes and puts them side by side", () => {
    open(panel("p0", "Alpha"), panel("p1", "Beta", 2));
    const items = () => screen.getAllByRole("listitem");
    const button = (index: number, name: string) =>
      within(items()[index] ?? document.body).getByRole("button", { name });
    expect(button(0, "Move up").hasAttribute("disabled")).toBe(true);
    fireEvent.click(button(0, "Move down"));
    expect(items().map((item) => item.textContent)).toEqual(["aBeta", "bAlpha"]);

    const across = screen.getByRole("group", { name: "Columns" });
    fireEvent.click(within(across).getByRole("button", { name: "1" }));
    expect(store().columnsOverride).toBe(1);

    fireEvent.click(button(0, "Remove from the figure"));
    expect(items().map((item) => item.textContent)).toEqual(["Alpha"]);
    // One chart has nothing to order or arrange.
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Columns" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(document.querySelector("[data-figure-empty]")).not.toBeNull();
  });
});

describe("saving", () => {
  const job = (output_path: string) => ({ export_id: "e", status: "succeeded", output_path });

  it("writes one file where the dialog says", async () => {
    saveFile.mockResolvedValue("C:\\out\\figure.pdf");
    mockExport.mockResolvedValue(job("C:\\out\\figure.pdf"));
    open(panel("p0", "Alpha"));
    fireEvent.click(saveButton());
    expect(await screen.findByText(/out\\figure\.pdf/)).toBeDefined();
    expect(saveFile).toHaveBeenCalledWith("Figure composer", "figure.pdf", "pdf");
    expect(mockExport).toHaveBeenCalledWith(
      "prj_1",
      "pdf",
      "C:\\out\\figure.pdf",
      expect.objectContaining({ template: "single", dpi: 300 }),
    );
  });

  it("shows an alert when that fails", async () => {
    saveFile.mockResolvedValue("C:\\out\\figure.pdf");
    mockExport.mockRejectedValue(new Error("boom"));
    open(panel("p0", "Alpha"));
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.queryByText(/figure\.pdf/)).toBeNull();
  });

  it("writes several file types into one folder, and asks for the resolution of pictures", async () => {
    pickFolder.mockResolvedValue("C:\\out");
    mockExportBatch.mockResolvedValue([]);
    open(panel("p0", "Alpha"));
    expect(screen.queryByLabelText(/^Resolution \(DPI\)/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "TIFF" }));
    fireEvent.change(screen.getByLabelText(/^Resolution \(DPI\)/), { target: { value: "600" } });
    expect(store().formats).toEqual(["pdf", "tiff"]);
    fireEvent.click(saveButton());
    expect(await screen.findByText(/C:\\out/)).toBeDefined();
    expect(mockExportBatch).toHaveBeenCalledWith(
      "prj_1",
      "C:\\out",
      "figure",
      ["pdf", "tiff"],
      expect.objectContaining({ dpi: 600 }),
    );
  });

  it("does not save without a project", () => {
    useProject.setState({ project: undefined });
    open(panel("p0", "Alpha"));
    expect(saveButton().hasAttribute("disabled")).toBe(true);
  });

  it("reads the file size after export and warns above the maximum", async () => {
    saveFile.mockResolvedValue("C:\\out\\figure.pdf");
    mockExport.mockResolvedValue({
      export_id: "e",
      status: "succeeded",
      output_path: "C:\\out\\figure.pdf",
      preflight: { file_size_bytes: 2_500_000, warnings: ["FILE_SIZE_ABOVE_LIMIT"] },
    });
    open(panel("p0", "Alpha"));
    setNumber("Max file size (MB)", "1");
    expect(store().maxFileMb).toBe(1);
    fireEvent.click(saveButton());
    expect(await screen.findByText(/out\\figure\.pdf/)).toBeDefined();
    expect(screen.getByText("2.4 MB")).toBeDefined();
    expect(warning("FILE_SIZE_ABOVE_LIMIT")).toContain("maximum file size");
  });
});

describe("FigureComposerModal and the profile's figure style", () => {
  const figureStyle = { journalSize: "double", dpi: 600, fileType: "png", font: "Arial" };
  const modal = (shown: boolean) => <FigureComposerModal open={shown} onClose={() => undefined} />;

  afterEach(() => {
    useProfiles.setState({ list: null });
  });

  it("starts the options from it once, and keeps a later choice", () => {
    useProfiles.setState({
      list: {
        activeId: "a",
        profiles: [{ id: "a", name: "Ann", settings: { figureStyle } as never }],
      },
    });
    const { rerender } = render(modal(true));
    expect(store()).toMatchObject({ template: "double", dpi: 600, formats: ["png"] });
    act(() => {
      store().setSettings({ dpi: 300 });
    });
    rerender(modal(false));
    rerender(modal(true));
    expect(store().dpi).toBe(300);
  });
});
