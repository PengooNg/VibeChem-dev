// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.test.tsx
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useProject } from "@/state/project";

import type { FigurePanel } from "./figureComposer";
import { useFigureComposer } from "./figureComposer";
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

afterEach(() => {
  cleanup();
  useFigureComposer.getState().reset();
});

describe("FigureComposerTab preflight", () => {
  it("starts empty with the default single-template readout and disabled exports", () => {
    render(<FigureComposerTab />);
    expect(screen.getByText(/Add a panel from the exploration view/)).toBeDefined();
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
    expect(screen.getByText(/Add a panel from the exploration view/)).toBeDefined();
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
