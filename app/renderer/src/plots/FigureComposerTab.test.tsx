// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.test.tsx
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { useProject } from "@/state/project";

import { useProfiles } from "@/hints/profilesState";

import type { FigurePanel } from "./figureComposer";
import { useFigureComposer } from "./figureComposer";
import { FigureComposerModal } from "./FigureComposerModal";
import { FigureComposerTab } from "./FigureComposerTab";

// The store, preflight and panel helpers stay real; only the engine round-trip is mocked.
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

beforeEach(() => {
  saveFile.mockReset();
  pickFolder.mockReset();
  mockExport.mockReset();
  mockExportBatch.mockReset();
  window.vibechem = { saveFile, pickFolder } as unknown as NonNullable<typeof window.vibechem>;
  useFigureComposer.getState().reset();
  useProject.setState({ project: { project_id: "prj_1" } as never });
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
  useFigureComposer.getState().reset();
});

describe("FigureComposerTab preflight", () => {
  it("starts empty with the default single-template readout and disabled exports", () => {
    render(<FigureComposerTab />);
    expect(screen.getByText(/“Add to figure” in the Results tab/)).toBeDefined();
    expect(screen.getByText("85.0 × 63.8 mm")).toBeDefined();
    expect(screen.getByText("1004 × 753 px")).toBeDefined();
    expect(screen.getByText("300 DPI")).toBeDefined();
    expect(screen.getByText("8 pt")).toBeDefined();
    expect(document.querySelector("[data-preflight-warning]")).toBeNull();
    expect(screen.getByRole("button", { name: "Export figure" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Batch export" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it.each(["en", "ja", "vi", "zh"])("names the real button and tab in the %s hint", async (lng) => {
    await i18n.changeLanguage(lng);
    render(<FigureComposerTab />);
    const hint = document.querySelector("[data-figure-empty]")?.textContent;
    expect(hint).toContain(i18n.t("plots.exploration.add_to_figure"));
    expect(hint).toContain(i18n.t("right_drawer.tab.results"));
    expect(hint).not.toContain("{{");
  });

  it("gives a choice the width of its longest option, so its text is not cut", () => {
    render(<FigureComposerTab />);
    for (const name of ["Template", "Columns (auto)", "Rows", "Journal", "Format"]) {
      const field = screen.getByLabelText(name).closest("label");
      // `flex-1` starts from no width at all and squeezed the text; jsdom has no layout to measure.
      expect(field?.className.split(" "), name).toContain("flex-auto");
      expect(field?.className.split(" "), name).not.toContain("flex-1");
    }
  });

  it("updates the readout and shows live warnings while the user types", () => {
    render(<FigureComposerTab />);
    fireEvent.change(screen.getByLabelText("Font size (pt)"), { target: { value: "5" } });
    expect(screen.getByText("5 pt")).toBeDefined();
    expect(
      document.querySelector('[data-preflight-warning="FONT_BELOW_6PT"]')?.textContent,
    ).toMatch(/below 6 pt/);

    fireEvent.change(screen.getByLabelText("DPI"), { target: { value: "200" } });
    expect(screen.getByText("200 DPI")).toBeDefined();
    expect(screen.getByText("669 × 502 px")).toBeDefined();
    expect(document.querySelector('[data-preflight-warning="DPI_BELOW_300"]')?.textContent).toMatch(
      /below 300/,
    );

    fireEvent.change(screen.getByLabelText("Font size (pt)"), { target: { value: "8" } });
    expect(document.querySelector('[data-preflight-warning="FONT_BELOW_6PT"]')).toBeNull();
    expect(document.querySelector('[data-preflight-warning="DPI_BELOW_300"]')).not.toBeNull();
  });

  it("follows the custom width and the optional height (blank = Auto)", () => {
    render(<FigureComposerTab />);
    fireEvent.change(screen.getByLabelText("Template"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("Width (mm)"), { target: { value: "140" } });
    expect(screen.getByText("140.0 × 105.0 mm")).toBeDefined();

    const height = screen.getByLabelText("Height (mm)");
    expect(height.getAttribute("placeholder")).toBe("Auto height");
    fireEvent.change(height, { target: { value: "90" } });
    expect(screen.getByText("140.0 × 90.0 mm")).toBeDefined();
  });
});

describe("FigureComposerTab journals", () => {
  const choose = (journal: string) =>
    fireEvent.change(screen.getByLabelText("Journal"), { target: { value: journal } });

  it("offers the publisher's column widths and shows the source and date", () => {
    render(<FigureComposerTab />);
    choose("elsevier");
    expect(screen.getByText("90.0 × 67.5 mm")).toBeDefined();
    const group = screen.getByRole("group", { name: "Column width" });
    const middle = within(group).getByRole("button", { name: /Middle/ });
    expect(middle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(middle);
    expect(middle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("140.0 × 105.0 mm")).toBeDefined();
    const source = screen.getByText("Source: www.elsevier.com, checked 2026-12-22");
    expect(source.getAttribute("title")).toContain("https://www.elsevier.com/");

    choose("acs");
    expect(within(group).queryByRole("button", { name: /Middle/ })).toBeNull();
  });

  it("asks to check the guide of an unconfirmed publisher", () => {
    render(<FigureComposerTab />);
    expect(document.querySelector("[data-journal-unconfirmed]")).toBeNull();
    choose("springer");
    expect(document.querySelector("[data-journal-unconfirmed]")?.textContent).toContain(
      "check the journal's guide",
    );
    expect(screen.queryByRole("group", { name: "Column width" })).toBeNull();
    expect(screen.getByLabelText("Width (mm)")).toBeDefined();
  });

  it("warns live when text or height breaks the journal's limit", () => {
    render(<FigureComposerTab />);
    choose("nature");
    fireEvent.change(screen.getByLabelText("Font size (pt)"), { target: { value: "4.5" } });
    expect(document.querySelector('[data-preflight-warning="TEXT_BELOW_MIN"]')?.textContent).toBe(
      "Text prints at 4.5 pt; the minimum is 5 pt.",
    );
    fireEvent.change(screen.getByLabelText("Font size (pt)"), { target: { value: "5" } });
    expect(document.querySelector("[data-preflight-warning]")).toBeNull();
    fireEvent.change(screen.getByLabelText("Height (mm)"), { target: { value: "200" } });
    expect(document.querySelector('[data-preflight-warning="HEIGHT_ABOVE_MAX"]')?.textContent).toBe(
      "Height is 200 mm; the journal allows 170 mm.",
    );
  });

  it("recommends PDF / SVG for plots and TIFF / PNG for images", () => {
    render(<FigureComposerTab />);
    const advice = document.querySelector("[data-format-advice]")?.textContent;
    expect(advice).toContain("Best for plots: PDF / SVG");
    expect(advice).toContain("For images and spectral maps: TIFF / PNG");
  });
});

describe("FigureComposerTab combined plots", () => {
  const preview = () => screen.getByRole("img", { name: "Figure composer" });
  const traces = () =>
    [...preview().querySelectorAll("polyline")].map((line) => line.getAttribute("points"));

  function twoPanels(): void {
    const far = panel("p1", "Beta");
    far.series = [{ x: [2, 4], y: [0, 3] }];
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
      useFigureComposer.getState().addPanel(far);
    });
  }

  it("changes the grid and the letter style", () => {
    render(<FigureComposerTab />);
    twoPanels();
    fireEvent.change(screen.getByLabelText("Rows"), { target: { value: "2" } });
    expect(preview().querySelector<HTMLElement>(".grid")?.style.gridTemplateRows).toContain(
      "repeat(2",
    );
    fireEvent.change(screen.getByLabelText("Letters"), { target: { value: "(a)" } });
    expect(within(preview()).getByText("(b)")).toBeDefined();
  });

  it("draws both panels on one X and one Y range when the axes are shared", () => {
    render(<FigureComposerTab />);
    twoPanels();
    expect(traces()[1]).toBe("0.00,100.00 100.00,0.00");
    fireEvent.click(screen.getByLabelText("Share X axis"));
    expect(traces()[1]).toBe("50.00,100.00 100.00,0.00");
    expect(traces()[0]).toBe("0.00,100.00 25.00,0.00 50.00,100.00");
    fireEvent.click(screen.getByLabelText("Share Y axis"));
    expect(traces()[0]).toBe("0.00,100.00 25.00,66.67 50.00,100.00");
  });

  it("lists each named series once in the shared legend", () => {
    render(<FigureComposerTab />);
    twoPanels();
    expect(screen.queryByLabelText("Legend name of series 1")).toBeNull();
    fireEvent.click(screen.getByLabelText("Shared legend"));
    expect(preview().querySelector("[data-shared-legend]")).toBeNull();
    for (const input of screen.getAllByLabelText("Legend name of series 1")) {
      fireEvent.change(input, { target: { value: "mean" } });
    }
    expect(preview().querySelector("[data-shared-legend]")?.textContent).toBe("mean");
  });
});

describe("FigureComposerTab panels", () => {
  it("lists letters, titles and series counts; moves, removes and clears panels", () => {
    render(<FigureComposerTab />);
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
      useFigureComposer.getState().addPanel(panel("p1", "Beta", 2));
    });

    let items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0] ?? document.body).getByText("a")).toBeDefined();
    expect(within(items[0] ?? document.body).getByText("Alpha")).toBeDefined();
    expect(within(items[1] ?? document.body).getByText("b")).toBeDefined();
    expect(within(items[1] ?? document.body).getByText("×2")).toBeDefined();
    expect(
      within(items[0] ?? document.body)
        .getByRole("button", { name: "Move up" })
        .hasAttribute("disabled"),
    ).toBe(true);

    fireEvent.click(within(items[0] ?? document.body).getByRole("button", { name: "Move down" }));
    items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Beta"),
      expect.stringContaining("Alpha"),
    ]);

    fireEvent.click(within(items[0] ?? document.body).getByRole("button", { name: "Remove" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Alpha")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.getByText(/“Add to figure” in the Results tab/)).toBeDefined();
  });

  it("draws the scaled page preview with the real panel traces and letters", () => {
    render(<FigureComposerTab />);
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
    });

    const preview = screen.getByRole("img", { name: "Figure composer" });
    const points = preview.querySelector("polyline")?.getAttribute("points") ?? "";
    expect(points).toContain("50.00,0.00");
    expect(within(preview).getByText("a")).toBeDefined();
  });
});

describe("FigureComposerTab export", () => {
  it("exports through the save dialog and reports the path and file size", async () => {
    saveFile.mockResolvedValue("C:\\out\\figure.tiff");
    mockExport.mockResolvedValue({
      export_id: "exp_1",
      status: "succeeded",
      output_path: "C:\\out\\figure.tiff",
      error: null,
      preflight: { file_size_bytes: 42000, warnings: [] },
    });
    render(<FigureComposerTab />);
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
    });

    fireEvent.click(screen.getByRole("button", { name: "Export figure" }));
    expect(await screen.findByText(/figure\.tiff/)).toBeDefined();
    expect(saveFile).toHaveBeenCalledWith("Export figure", "figure.tiff", "tiff");
    expect(mockExport).toHaveBeenCalledWith(
      "prj_1",
      "tiff",
      "C:\\out\\figure.tiff",
      expect.objectContaining({ template: "single", dpi: 300 }),
    );
    expect(screen.getAllByText(/41\.0 KB/).length).toBeGreaterThan(0);
  });

  it("shows an alert when the export fails", async () => {
    saveFile.mockResolvedValue("C:\\out\\figure.tiff");
    mockExport.mockRejectedValue(new Error("boom"));
    render(<FigureComposerTab />);
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
    });

    fireEvent.click(screen.getByRole("button", { name: "Export figure" }));
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.queryByText(/figure\.tiff/)).toBeNull();
  });

  it("batch-exports every checked format to the picked folder", async () => {
    pickFolder.mockResolvedValue("C:\\out");
    mockExportBatch.mockResolvedValue([
      {
        export_id: "exp_1",
        status: "succeeded",
        output_path: "C:\\out\\figure.tiff",
        error: null,
        preflight: { file_size_bytes: 2048, warnings: [] },
      },
      {
        export_id: "exp_2",
        status: "succeeded",
        output_path: "C:\\out\\figure.pdf",
        error: null,
        preflight: { file_size_bytes: 2048, warnings: [] },
      },
      {
        export_id: "exp_3",
        status: "succeeded",
        output_path: "C:\\out\\figure.svg",
        error: null,
        preflight: { file_size_bytes: 2048, warnings: [] },
      },
    ]);
    render(<FigureComposerTab />);
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
    });

    fireEvent.click(screen.getByLabelText("SVG"));
    fireEvent.click(screen.getByRole("button", { name: "Batch export" }));
    expect(await screen.findByText(/figure\.svg/)).toBeDefined();
    expect(pickFolder).toHaveBeenCalledWith("Batch export");
    expect(mockExportBatch).toHaveBeenCalledWith(
      "prj_1",
      "C:\\out",
      "figure",
      ["tiff", "pdf", "svg"],
      expect.anything(),
    );
    expect(screen.getAllByText(/2\.0 KB/).length).toBeGreaterThan(0);
  });

  it("does not export without a project", async () => {
    useProject.setState({ project: undefined });
    render(<FigureComposerTab />);
    act(() => {
      useFigureComposer.getState().addPanel(panel("p0", "Alpha"));
    });
    expect(screen.getByRole("button", { name: "Export figure" }).hasAttribute("disabled")).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Batch export" }));
    expect(pickFolder).not.toHaveBeenCalled();
    expect(mockExportBatch).not.toHaveBeenCalled();
  });
});

describe("FigureComposerModal and the profile's figure style", () => {
  const figureStyle = { journalSize: "double", dpi: 600, fileType: "pdf", font: "Arial" };
  const modal = (open: boolean) => <FigureComposerModal open={open} onClose={() => undefined} />;

  afterEach(() => {
    useProfiles.setState({ list: null });
  });

  it("starts the export options from it once, and keeps a later choice", () => {
    useProfiles.setState({
      list: {
        activeId: "a",
        profiles: [{ id: "a", name: "Ann", settings: { figureStyle } as never }],
      },
    });
    const { rerender } = render(modal(true));
    expect(useFigureComposer.getState()).toMatchObject({
      template: "double",
      dpi: 600,
      format: "pdf",
    });
    act(() => {
      useFigureComposer.getState().setSettings({ dpi: 300 });
    });
    rerender(modal(false));
    rerender(modal(true));
    expect(useFigureComposer.getState().dpi).toBe(300);
  });
});
