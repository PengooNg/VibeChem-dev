// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.test.tsx
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useProfiles } from "@/hints/profilesState";
import i18n from "@/i18n";
import { useProject } from "@/state/project";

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
const saveButton = () => screen.getByRole("button", { name: /^Save figure as/ });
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

describe("size", () => {
  it("starts as one journal column and names the size on the button", () => {
    open(panel("p0", "Alpha"));
    expect(size().selectedOptions[0]?.textContent).toBe("Journal, one column, 85 mm");
    expect(saveButton().textContent).toBe("Save figure as PDF, 85 × 64 mm");
  });

  it("offers every width a publisher states, and no publisher without one", () => {
    open(panel("p0", "Alpha"));
    const names = [...size().options].map((option) => option.textContent);
    expect(names).toContain("Elsevier, 1.5 columns, 140 mm");
    expect(names).not.toContain("ACS, 1.5 columns, 140 mm");
    expect(names.some((name) => name.includes("Springer"))).toBe(false);
    chooseSize("elsevier middle");
    expect(size().value).toBe("elsevier middle");
    // The publisher's sharpness for line drawings comes with it.
    expect(store()).toMatchObject({ journal: "elsevier", customWidthMm: 140, dpi: 1000 });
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
    expect(screen.queryByRole("slider", { name: "Width" })).toBeNull();
    chooseSize("custom");
    slide("Width", "140");
    slide("Height", "90");
    expect(saveButton().textContent).toContain("140 × 90 mm");
    chooseSize("slide");
    chooseSize("custom");
    expect(size().value).toBe("custom");
  });

  it("warns when the text or the height breaks a limit", () => {
    open(panel("p0", "Alpha"));
    slide("Text size", "5");
    expect(warning("TEXT_BELOW_MIN")).toContain("5 pt");
    expect(warning("TEXT_BELOW_MIN")).toContain("at least 6 pt");
    chooseSize("nature one");
    expect(warning("TEXT_BELOW_MIN")).toBeUndefined();
    slide("Height", "200");
    expect(warning("HEIGHT_ABOVE_MAX")).toContain("170 mm");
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
    fireEvent.change(screen.getByRole("textbox", { name: "Title of the X axis" }), {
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
    fireEvent.change(screen.getByLabelText("Letters of the charts"), { target: { value: "(a)" } });
    expect(within(page()).getByText("(b)")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Letters of the charts"), { target: { value: "none" } });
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
    expect(screen.queryByLabelText("One legend for all charts")).toBeNull();
    for (const name of ["Name of line or group a1", "Name of line or group b1"]) {
      fireEvent.change(screen.getByLabelText(name), { target: { value: "mean" } });
    }
    expect(within(page()).getAllByText("mean")).toHaveLength(2);
    fireEvent.click(screen.getByLabelText("One legend for all charts"));
    expect(within(page()).getAllByText("mean")).toHaveLength(1);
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

  it("draws in the chosen colours", () => {
    open(panel("p0", "Alpha"));
    const colour = () => page().querySelector("polyline")?.getAttribute("stroke");
    expect(colour()).toBe("#0072B2");
    fireEvent.click(screen.getByRole("button", { name: "Bright colours" }));
    expect(colour()).toBe("#4E79A7");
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

    const across = screen.getByRole("group", { name: "Charts side by side" });
    fireEvent.click(within(across).getByRole("button", { name: "1" }));
    expect(store().columnsOverride).toBe(1);

    fireEvent.click(button(0, "Remove from the figure"));
    expect(items().map((item) => item.textContent)).toEqual(["Alpha"]);
    // One chart has nothing to order or arrange.
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Charts side by side" })).toBeNull();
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
    expect(saveFile).toHaveBeenCalledWith("Save a figure", "figure.pdf", "pdf");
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

  it("writes several file types into one folder, and asks for the sharpness of pictures", async () => {
    pickFolder.mockResolvedValue("C:\\out");
    mockExportBatch.mockResolvedValue([]);
    open(panel("p0", "Alpha"));
    expect(screen.queryByLabelText(/^Sharpness/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "TIFF" }));
    fireEvent.change(screen.getByLabelText(/^Sharpness/), { target: { value: "600" } });
    expect(saveButton().textContent).toContain("PDF, TIFF");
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
