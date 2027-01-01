// SPDX-License-Identifier: GPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";

import type { ExplorationChartSpec, ExtraLine } from "./explorationCharts";
import {
  buildFigureOptions,
  computeLivePreflight,
  exportFigure,
  exportFigureBatch,
  figureColours,
  type FigurePanel,
  initialFigureComposerState,
  JOURNAL_PRESETS,
  journalColumnSettings,
  journalSettings,
  journalWarnings,
  MAX_FIGURE_PANELS,
  panelLetter,
  RECOMMENDED_FORMATS,
  samePanel,
  specToFigurePanel,
  TEMPLATE_WIDTHS_MM,
  useFigureComposer,
} from "./figureComposer";

const connection = { port: 4321, token: "tok" };

function linePanel(id: string): FigurePanel {
  return {
    id,
    kind: "line",
    series: [{ x: [0, 1], y: [1, 2] }],
    x_label: "X",
    y_label: "Y",
    title: null,
    invert_x: false,
  };
}

function explorationSpec(overrides: Partial<ExplorationChartSpec> = {}): ExplorationChartSpec {
  return {
    kind: "line",
    title: "Test chart",
    xLabel: "Wavenumber (cm⁻¹)",
    yLabel: "Absorbance",
    summary: "summary",
    x: new Float64Array([1, 2, 3]),
    y: new Float64Array([4, 5, 6]),
    readouts: [],
    xRange: [1, 3],
    yRange: [4, 6],
    ...overrides,
  };
}

function extraLine(x: number[], y: number[], dashed = false): ExtraLine {
  return { x: new Float64Array(x), y: new Float64Array(y), dashed };
}

function response(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  useFigureComposer.getState().reset();
  window.vibechem = {
    engine: () => Promise.resolve(connection),
  } as unknown as NonNullable<Window["vibechem"]>;
});

afterEach(() => {
  delete window.vibechem;
  vi.restoreAllMocks();
});

describe("figure composer store", () => {
  it("starts from the documented defaults", () => {
    expect(initialFigureComposerState()).toEqual({
      panels: [],
      template: "single",
      customWidthMm: 120,
      customHeightMm: null,
      dpi: 300,
      fontPt: 8,
      linePt: 1,
      columnsOverride: null,
      rowsOverride: null,
      panelLabels: true,
      panelLetterStyle: "a",
      shareX: false,
      shareY: false,
      sharedLegend: false,
      palette: "okabe_ito",
      aspectRatio: "auto",
      frameStyle: "open",
      tickDirection: "out",
      showGrid: false,
      panelSpacing: "normal",
      journal: "generic",
      provenance: false,
      maxFileMb: null,
      formats: ["pdf"], // sharp at any size, which is best for plots
      lastExport: null,
    });
  });

  it("adds up to 12 panels and ignores extras", () => {
    const { addPanel } = useFigureComposer.getState();
    for (let i = 0; i < MAX_FIGURE_PANELS + 3; i++) addPanel(linePanel(`p${String(i)}`));
    expect(useFigureComposer.getState().panels).toHaveLength(MAX_FIGURE_PANELS);
    expect(useFigureComposer.getState().panels[0]?.id).toBe("p0");
    expect(useFigureComposer.getState().panels.at(-1)?.id).toBe("p11");
  });

  it("reorders panels with movePanel and clamps at the ends", () => {
    const { addPanel, movePanel } = useFigureComposer.getState();
    addPanel(linePanel("a"));
    addPanel(linePanel("b"));
    addPanel(linePanel("c"));
    movePanel(2, -1);
    expect(useFigureComposer.getState().panels.map((panel) => panel.id)).toEqual(["a", "c", "b"]);
    movePanel(0, -1);
    expect(useFigureComposer.getState().panels.map((panel) => panel.id)).toEqual(["a", "c", "b"]);
    movePanel(2, 1);
    expect(useFigureComposer.getState().panels.map((panel) => panel.id)).toEqual(["a", "c", "b"]);
    movePanel(0, 1);
    expect(useFigureComposer.getState().panels.map((panel) => panel.id)).toEqual(["c", "a", "b"]);
  });

  it("removes a panel by id", () => {
    const { addPanel, removePanel } = useFigureComposer.getState();
    addPanel(linePanel("a"));
    addPanel(linePanel("b"));
    removePanel("a");
    expect(useFigureComposer.getState().panels.map((panel) => panel.id)).toEqual(["b"]);
  });

  it("keeps the texts typed for a panel, which stays the same chart", () => {
    const { addPanel, setPanelText } = useFigureComposer.getState();
    addPanel(linePanel("a"));
    setPanelText("a", { title: "Honey", x_label: null });
    const [panel = linePanel("none")] = useFigureComposer.getState().panels;
    expect(panel).toMatchObject({ title: "Honey", x_label: null, y_label: "Y" });
    expect(samePanel(panel, linePanel("b"))).toBe(true);
    expect(samePanel(panel, { ...linePanel("b"), series: [{ x: [0, 1], y: [1, 3] }] })).toBe(false);
    // Opening the composer adds the chart of the selected node, unless it is there, coloured or not.
    const points = { ...linePanel("c"), kind: "scatter" as const };
    const groups = [
      { x: [1], y: [2], label: "A" },
      { x: [0], y: [1], label: "B" },
    ];
    expect(samePanel(points, { ...points, series: groups })).toBe(true);
  });

  it("updates settings, keeps at least one file type and resets", () => {
    const state = useFigureComposer.getState();
    state.setSettings({ template: "double", dpi: 600, fontPt: 7, provenance: true });
    expect(useFigureComposer.getState()).toMatchObject({
      template: "double",
      dpi: 600,
      fontPt: 7,
      provenance: true,
    });
    state.toggleFormat("svg");
    expect(useFigureComposer.getState().formats).toEqual(["pdf", "svg"]);
    state.toggleFormat("pdf");
    state.toggleFormat("svg");
    expect(useFigureComposer.getState().formats).toEqual(["svg"]);
    useFigureComposer.getState().addPanel(linePanel("a"));
    useFigureComposer.getState().reset();
    expect(useFigureComposer.getState().panels).toEqual([]);
    expect(useFigureComposer.getState().template).toBe("single");
    expect(useFigureComposer.getState().formats).toEqual(["pdf"]);
  });
});

describe("computeLivePreflight", () => {
  it("computes the single-column default size and pixel grid", () => {
    const preflight = computeLivePreflight(initialFigureComposerState());
    expect(preflight).toEqual({
      widthMm: 85,
      heightMm: 63.75,
      widthPx: 1004,
      heightPx: 753,
      dpi: 300,
      minFontPt: 8,
      columns: 1,
      rows: 1,
      warnings: [],
    });
  });

  it("warns live for a font below 6 pt and DPI below 300", () => {
    expect(computeLivePreflight({ ...initialFigureComposerState(), fontPt: 5.5 }).warnings).toEqual(
      ["FONT_BELOW_6PT"],
    );
    expect(computeLivePreflight({ ...initialFigureComposerState(), dpi: 150 }).warnings).toEqual([
      "DPI_BELOW_300",
    ]);
    expect(
      computeLivePreflight({ ...initialFigureComposerState(), fontPt: 5, dpi: 299 }).warnings,
    ).toEqual(["FONT_BELOW_6PT", "DPI_BELOW_300"]);
    // A journal with its own minimum replaces the generic 6 pt warning.
    expect(
      computeLivePreflight({ ...initialFigureComposerState(), journal: "acs", fontPt: 5 }).warnings,
    ).toEqual([]);
  });

  it("uses the template widths and two columns by default", () => {
    const panels = [linePanel("a"), linePanel("b")];
    expect(
      computeLivePreflight({ ...initialFigureComposerState(), template: "one_and_half", panels }),
    ).toMatchObject({ widthMm: 130, heightMm: 48.75, columns: 2, rows: 1 });
    expect(
      computeLivePreflight({ ...initialFigureComposerState(), template: "double", panels }),
    ).toMatchObject({ widthMm: 180, heightMm: 67.5, columns: 2, rows: 1 });
  });

  it("supports custom size, explicit columns and a fixed height", () => {
    const panels = Array.from({ length: 5 }, (_, index) => linePanel(`p${String(index)}`));
    const preflight = computeLivePreflight({
      ...initialFigureComposerState(),
      panels,
      template: "custom",
      customWidthMm: 120,
      customHeightMm: 50,
      dpi: 600,
      columnsOverride: 3,
    });
    expect(preflight).toMatchObject({
      widthMm: 120,
      heightMm: 50,
      columns: 3,
      rows: 2,
      widthPx: 2835,
      heightPx: 1181,
    });
  });

  it("computes height from the selected aspect ratio when custom height is auto", () => {
    const base = { ...initialFigureComposerState(), template: "double" as const };
    expect(computeLivePreflight({ ...base, aspectRatio: "1:1" }).heightMm).toBeCloseTo(180, 6);
    expect(computeLivePreflight({ ...base, aspectRatio: "16:9" }).heightMm).toBeCloseTo(
      180 * (9 / 16),
      6,
    );
    expect(computeLivePreflight({ ...base, aspectRatio: "3:2" }).heightMm).toBeCloseTo(120, 6);
    expect(computeLivePreflight({ ...base, aspectRatio: "golden" }).heightMm).toBeCloseTo(
      180 * (2 / (1 + Math.sqrt(5))),
      6,
    );
  });
});

describe("journal presets", () => {
  it("reads the engine's table with a source and date for every confirmed publisher", () => {
    expect(Object.keys(JOURNAL_PRESETS)).toEqual([
      "generic",
      "elsevier",
      "acs",
      "rsc",
      "nature",
      "wiley",
      "mdpi",
      "springer",
      "sage",
      "taylor_francis",
    ]);
    for (const preset of Object.values(JOURNAL_PRESETS)) {
      expect(preset.source === null).toBe(preset.unconfirmed);
      expect(preset.verified_date === null).toBe(preset.unconfirmed);
    }
    expect(Object.values(JOURNAL_PRESETS["generic"]?.widths_mm ?? {})).toEqual(
      Object.values(TEMPLATE_WIDTHS_MM),
    );
  });

  it("turns a column into a template or a custom width", () => {
    expect(journalColumnSettings("generic", "two")).toEqual({
      journal: "generic",
      template: "double",
    });
    expect(journalColumnSettings("elsevier", "middle")).toEqual({
      journal: "elsevier",
      template: "custom",
      customWidthMm: 140,
      dpi: 1000, // line drawings
    });
    expect(journalColumnSettings("acs", "middle")).toBeNull();
    expect(journalSettings("nature")).toEqual({
      journal: "nature",
      template: "custom",
      customWidthMm: 89,
      dpi: 300,
    });
    expect(journalSettings("mdpi")).toEqual({ journal: "mdpi", template: "custom" });
  });

  it("checks text and height at the printed size", () => {
    const page = { widthMm: 89, heightMm: 100 };
    expect(journalWarnings({ journal: "nature", fontPt: 5 }, page)).toEqual([]);
    expect(journalWarnings({ journal: "nature", fontPt: 4.5 }, page)).toEqual([
      { code: "TEXT_BELOW_MIN", value: 4.5, limit: 5 },
    ]);
    expect(
      journalWarnings({ journal: "elsevier", fontPt: 8 }, { widthMm: 380, heightMm: 100 }),
    ).toEqual([{ code: "TEXT_BELOW_MIN", value: 4, limit: 6 }]);
    expect(journalWarnings({ journal: "nature", fontPt: 8 }, { ...page, heightMm: 171 })).toEqual([
      { code: "HEIGHT_ABOVE_MAX", value: 171, limit: 170 },
    ]);
    // no published minimum: 6 pt
    expect(journalWarnings({ journal: "rsc", fontPt: 5.5 }, page)[0]?.limit).toBe(6);
    // the generic minimum is checked by computeLivePreflight instead
    expect(journalWarnings({ journal: "generic", fontPt: 4 }, page)).toEqual([]);
    // a slide is not shrunk to a journal column
    expect(
      journalWarnings({ journal: "generic", fontPt: 7 }, { widthMm: 254, heightMm: 143 }),
    ).toEqual([]);
  });

  it("recommends vector files for plots and raster files for images", () => {
    expect(RECOMMENDED_FORMATS).toEqual({ vector: ["pdf", "svg"], raster: ["tiff", "png"] });
  });
});

describe("combined plots", () => {
  const panels = (count: number) =>
    Array.from({ length: count }, (_, index) => linePanel(`p${String(index)}`));

  it("lays out a grid without empty columns that holds every panel", () => {
    const grid = (count: number, columnsOverride: number | null) => {
      const { columns, rows } = computeLivePreflight({
        ...initialFigureComposerState(),
        panels: panels(count),
        columnsOverride,
      });
      return [rows, columns];
    };
    expect(grid(3, null)).toEqual([2, 2]);
    expect(grid(5, 3)).toEqual([2, 3]);
    expect(grid(2, 4)).toEqual([1, 2]);
    const withRows = (count: number, columns: number | null, rows: number | null) => {
      const { columns: c, rows: r } = computeLivePreflight({
        ...initialFigureComposerState(),
        panels: panels(count),
        columnsOverride: columns,
        rowsOverride: rows,
      });
      return [r, c];
    };
    expect(withRows(3, null, 1)).toEqual([1, 3]);
    expect(withRows(3, 2, 3)).toEqual([3, 2]);
    expect(withRows(5, 2, 2)).toEqual([3, 2]);
    expect(withRows(9, null, 1)).toEqual([3, 4]);
  });

  it("gives the file the colours of the preview, as #rrggbb", () => {
    const state = { ...initialFigureComposerState(), panels: panels(1) };
    expect(figureColours(state)[0]).toBe("#0072B2");
    for (const palette of [
      "okabe_ito",
      "tableau10",
      "viridis",
      "plasma",
      "cividis",
      "rdbu",
      "greys",
    ] as const) {
      const { colours } = buildFigureOptions({ ...state, palette }) as { colours: string[] };
      expect(colours.length).toBeLessThanOrEqual(12);
      for (const colour of colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("writes panel letters in three styles", () => {
    expect([panelLetter(1, "a"), panelLetter(1, "A"), panelLetter(1, "(a)")]).toEqual([
      "b",
      "B",
      "(b)",
    ]);
  });

  it("sends the combine options only when they are set", () => {
    const options = buildFigureOptions({
      ...initialFigureComposerState(),
      panels: panels(3),
      rowsOverride: 1,
      panelLetterStyle: "(a)",
      shareX: true,
      shareY: true,
      sharedLegend: true,
      journal: "elsevier",
      maxFileMb: 12.5,
    });
    expect(options).toMatchObject({
      rows: 1,
      columns: 3,
      panel_label_style: "(a)",
      share_x: true,
      share_y: true,
      shared_legend: true,
      journal: "elsevier",
      max_file_mb: 12.5,
    });
    // One panel has nothing to share and needs no letter.
    const alone = buildFigureOptions({
      ...initialFigureComposerState(),
      panels: panels(1),
      shareX: true,
      sharedLegend: true,
    });
    expect(alone["panel_labels"]).toBe(false);
    expect(alone).not.toHaveProperty("share_x");
    expect(alone).not.toHaveProperty("shared_legend");
  });

  it("names one series of one panel and clears the name again", () => {
    const { addPanel, setSeriesLabel } = useFigureComposer.getState();
    addPanel(linePanel("a"));
    addPanel(linePanel("b"));
    setSeriesLabel("b", 0, "mean");
    const labels = () =>
      useFigureComposer.getState().panels.map((panel) => panel.series[0]?.label ?? null);
    expect(labels()).toEqual([null, "mean"]);
    setSeriesLabel("b", 0, "");
    expect(labels()).toEqual([null, null]);
  });
});

describe("specToFigurePanel", () => {
  it("converts a line chart, drops non-finite points and keeps labels and direction", () => {
    const spec = explorationSpec({
      x: new Float64Array([1, Number.NaN, 3, 4]),
      y: new Float64Array([10, 20, Number.POSITIVE_INFINITY, 40]),
      xDirection: -1,
    });
    const panel = specToFigurePanel(spec, "panel-1");
    expect(panel).toEqual({
      id: "panel-1",
      kind: "line",
      series: [{ x: [1, 4], y: [10, 40] }],
      x_label: "Wavenumber (cm⁻¹)",
      y_label: "Absorbance",
      title: "Test chart",
      invert_x: true,
    });
  });

  it("keeps the groups of coloured points, each with its name", () => {
    const at = (row: number, colour?: number) => ({
      row,
      sampleId: "s",
      x: row,
      y: row * 2,
      ...(colour === undefined ? {} : { colour }),
    });
    const points = [at(1, 1), at(2, 0), at(3, 1), at(4)];
    const colour = { kind: "category" as const, name: "Cultivar", categories: ["A", "B"] };
    const panel = specToFigurePanel(explorationSpec({ kind: "pca_scores", points, colour }), "s");
    expect(panel?.series).toEqual([
      { x: [2], y: [4], label: "A" },
      { x: [1, 3], y: [2, 6], label: "B" },
      { x: [4], y: [8] },
    ]);
  });

  it("uses scatter for point charts but keeps line-only kinds as lines", () => {
    const points = [{ row: 0, sampleId: "s1", x: 1, y: 2 }];
    expect(specToFigurePanel(explorationSpec({ kind: "pca_scores", points }), "s")?.kind).toBe(
      "scatter",
    );
    expect(specToFigurePanel(explorationSpec({ kind: "scatter", points }), "s")?.kind).toBe(
      "scatter",
    );
    for (const kind of [
      "cv_curve",
      "model_spectra",
      "correlation_spectrum",
      "pca_loadings",
      "pca_variance",
      "selection_stability",
      "line",
    ] as const) {
      expect(specToFigurePanel(explorationSpec({ kind, points }), kind)?.kind).toBe("line");
    }
  });

  it("falls back to spec.points when spec.x is empty", () => {
    const spec = explorationSpec({
      kind: "scatter",
      x: new Float64Array(),
      y: new Float64Array(),
      points: [
        { row: 0, sampleId: "s1", x: 0.5, y: 1.5 },
        { row: 1, sampleId: "s2", x: 2.5, y: 3.5 },
      ],
    });
    expect(specToFigurePanel(spec, "p")?.series).toEqual([{ x: [0.5, 2.5], y: [1.5, 3.5] }]);
  });

  it("adds extraLines as series beyond 12 and caps colours at 12", () => {
    const extraLines = Array.from({ length: 14 }, (_, index) =>
      extraLine([index, index + 1], [index + 10, index + 11]),
    );
    const spec = explorationSpec({
      x: new Float64Array([0]),
      y: new Float64Array([9]),
      extraLines,
    });
    const panel = specToFigurePanel(spec, "p");
    expect(panel?.series).toHaveLength(15);
    expect(panel?.series[0]).toEqual({ x: [0], y: [9] });
    expect(panel?.series[1]).toEqual({ x: [0, 1], y: [10, 11] });
    expect(panel?.series[14]).toEqual({ x: [13, 14], y: [23, 24] });
    expect(
      figureColours({ palette: "okabe_ito", panels: panel ? [panel] : [] }).length,
    ).toBeLessThanOrEqual(12);
  });

  it("returns null when no finite points exist", () => {
    const spec = explorationSpec({
      x: new Float64Array([Number.NaN]),
      y: new Float64Array([1]),
      extraLines: [extraLine([Number.NaN], [1])],
    });
    expect(specToFigurePanel(spec, "p")).toBeNull();
  });
});

describe("buildFigureOptions", () => {
  it("omits unset optional fields and strips client-only panel ids", () => {
    const state = {
      ...initialFigureComposerState(),
      panels: [linePanel("p1")],
    };
    const options = buildFigureOptions(state);
    expect(options).toEqual({
      template: "single",
      dpi: 300,
      font_pt: 8,
      line_pt: 1,
      panel_labels: false,
      colours: figureColours(state),
      palette: "okabe_ito",
      provenance: false,
      panels: [
        {
          kind: "line",
          series: [{ x: [0, 1], y: [1, 2] }],
          x_label: "X",
          y_label: "Y",
          title: null,
          invert_x: false,
        },
      ],
    });
    expect(options).not.toHaveProperty("width_mm");
    expect(options).not.toHaveProperty("height_mm");
    expect(options).not.toHaveProperty("columns");
    expect(options).not.toHaveProperty("aspect_ratio");
    expect(options).not.toHaveProperty("frame_style");
    expect(options).not.toHaveProperty("tick_direction");
    expect(options).not.toHaveProperty("show_grid");
    expect(options).not.toHaveProperty("panel_spacing");
    expect(JSON.stringify(options)).not.toContain('"id"');
  });

  it("includes framing, aspect ratio and palette fields when non-default", () => {
    const state = {
      ...initialFigureComposerState(),
      panels: [linePanel("p1")],
      palette: "cividis" as const,
      aspectRatio: "golden" as const,
      frameStyle: "box" as const,
      tickDirection: "in" as const,
      showGrid: true,
      panelSpacing: "wide" as const,
    };
    expect(buildFigureOptions(state)).toMatchObject({
      palette: "cividis",
      aspect_ratio: "golden",
      frame_style: "box",
      tick_direction: "in",
      show_grid: true,
      panel_spacing: "wide",
    });
  });

  it("includes custom width, height and columns only when set", () => {
    const state = {
      ...initialFigureComposerState(),
      panels: [linePanel("p1")],
      template: "custom" as const,
      customWidthMm: 140,
      customHeightMm: 90,
      columnsOverride: 1,
    };
    expect(buildFigureOptions(state)).toMatchObject({
      template: "custom",
      width_mm: 140,
      height_mm: 90,
      columns: 1,
    });
  });
});

describe("exportFigure and exportFigureBatch", () => {
  const panel = linePanel("p1");

  it("posts kind=figure with strict options and returns the completed job with preflight", async () => {
    const preflight = {
      width_mm: 120,
      height_mm: 90,
      width_px: 2835,
      height_px: 2126,
      dpi: 600,
      min_font_pt: 8,
      file_size_bytes: 42000,
      warnings: [],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        response(
          { export_id: "exp_1", status: "queued", output_path: "C:\\out\\fig.tiff", error: null },
          202,
        ),
      )
      .mockResolvedValueOnce(
        response(
          {
            export_id: "exp_1",
            status: "succeeded",
            output_path: "C:\\out\\fig.tiff",
            error: null,
            preflight,
          },
          200,
        ),
      )
      .mockResolvedValueOnce(
        response(
          {
            export_id: "exp_1",
            status: "succeeded",
            output_path: "C:\\out\\fig.tiff",
            error: null,
            preflight,
          },
          200,
        ),
      );
    const state = {
      ...initialFigureComposerState(),
      panels: [panel],
      template: "custom" as const,
      customWidthMm: 120,
      dpi: 600,
    };
    const job = await exportFigure("prj_1", "tiff", "C:\\out\\fig.tiff", state);
    expect(job.preflight).toEqual(preflight);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "figure",
      format: "tiff",
      output_path: "C:\\out\\fig.tiff",
      options: buildFigureOptions(state),
    });
  });

  it("throws EngineRequestError when the export job fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      response(
        {
          export_id: "exp_2",
          status: "failed",
          output_path: "/tmp/fig.pdf",
          error: {
            type: "https://vibechem.org/errors/request-invalid",
            title: "Invalid request",
            status: 422,
            code: "REQUEST_INVALID",
            message_key: "errors.request.invalid",
            params: {},
          },
        },
        202,
      ),
    );
    await expect(
      exportFigure("prj_1", "pdf", "/tmp/fig.pdf", {
        ...initialFigureComposerState(),
        panels: [panel],
      }),
    ).rejects.toBeInstanceOf(EngineRequestError);
  });

  it("exports batch formats sequentially with safe path separators", async () => {
    const preflight = {
      width_mm: 85,
      height_mm: 63.75,
      width_px: 1004,
      height_px: 753,
      dpi: 300,
      min_font_pt: 8,
      file_size_bytes: 1000,
      warnings: [],
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        response(
          {
            export_id: "exp_batch",
            status: "succeeded",
            output_path: "out",
            error: null,
            preflight,
          },
          202,
        ),
      ),
    );
    const state = { ...initialFigureComposerState(), panels: [panel] };
    const results = await exportFigureBatch("prj_1", "C:\\out", "figure", ["tiff", "pdf"], state);
    expect(results).toHaveLength(2);
    expect(results[0]?.preflight).toEqual(preflight);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const bodies = fetchSpy.mock.calls.map((call) =>
      JSON.parse(String((call[1] as RequestInit).body)),
    ) as { format: string; output_path: string }[];
    expect(bodies.map((body) => [body.format, body.output_path])).toEqual([
      ["tiff", "C:\\out\\figure.tiff"],
      ["pdf", "C:\\out\\figure.pdf"],
    ]);
  });

  it("joins POSIX folder paths without doubling trailing slashes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        response(
          {
            export_id: "exp_3",
            status: "succeeded",
            output_path: "/tmp/out/fig.svg",
            error: null,
            preflight: null,
          },
          202,
        ),
      ),
    );
    await exportFigureBatch("prj_1", "/tmp/out/", "fig", ["svg"], {
      ...initialFigureComposerState(),
      panels: [panel],
    });
    const body = JSON.parse(String((fetchSpy.mock.calls[0]?.[1] as RequestInit).body)) as {
      output_path: string;
    };
    expect(body.output_path).toBe("/tmp/out/fig.svg");
  });
});
