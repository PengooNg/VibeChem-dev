// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/glyphs.ts — the block glyph set (UI_GUIDE.md §4), draft for T4.04g.
//
// One glyph per FUNCTION_CATALOG.md P0 block row, plus one per registered block so two
// methods of one class differ in greyscale. Every glyph is path data on the 24 × 24 grid of
// §4.1 (2 px padding, outline only; `dots` are the only fills). Keys are the `block_id` for
// registered blocks; keys marked `provisional` name blocks that do not exist yet and are not
// block ids: rename them when the block lands.

/** Colour classes of UI_GUIDE.md §2.2 (CSS token `--block-<class>`): the block classes and groups. */
export const BLOCK_CLASSES = [
  "data",
  "explore",
  "preprocess",
  "split",
  "validation",
  "select",
  "model",
  "groups",
  "transfer",
  "stats",
  "plot",
  "imaging",
  "deploy",
] as const;
export type BlockClass = (typeof BLOCK_CLASSES)[number];

/** A filled data dot: centre x, centre y, optional radius (default 1.25). */
export type Dot = readonly [number, number, number?];

export interface GlyphDef {
  cls: BlockClass;
  /** Stroked outline paths. */
  d: readonly string[];
  dots?: readonly Dot[];
  /** Not a registered block yet: the key is a glyph name, not a `block_id`. */
  provisional?: true;
}

/** Outline circle as a path. */
const ring = (cx: number, cy: number, r: number) =>
  `M${String(cx - r)} ${String(cy)}a${String(r)} ${String(r)} 0 1 0 ${String(2 * r)} 0a${String(r)} ${String(r)} 0 1 0 ${String(-2 * r)} 0`;

/** Outline ellipse (axis-aligned) as a path. */
const oval = (cx: number, cy: number, rx: number, ry: number) =>
  `M${String(cx - rx)} ${String(cy)}a${String(rx)} ${String(ry)} 0 1 0 ${String(2 * rx)} 0a${String(rx)} ${String(ry)} 0 1 0 ${String(-2 * rx)} 0`;

// Shared base shapes (the §4.1 shape kit): families reuse them so they read as one family.
const AXES = "M4 3v17h17";
const CROSS = "M12 3v18M3 12h18";
const ARROW_R = "M11 12h2.5m-1.2-1.5 1.5 1.5-1.5 1.5";
const FLOOR_PEAKS = "M3 15c2 0 2.5-9 4-9s2 9 4 8 2-6 4-6 2 6 4 6h2";
const CV_ROWS = "M3 6h18M3 12h18M3 18h18";
const TABLE = "M3 5h18v14H3zM3 9.7h18M3 14.3h18M9 5v14M15 5v14";

export const GLYPHS: Readonly<Record<string, GlyphDef>> = {
  // §1–2 Data input/output and handling — sky
  "data.dataset": { cls: "data", d: [AXES, "M7 16c2 0 2.5-8 4.5-8S14 14 16 14s2-4 4-4"] },
  "data.import_file": {
    cls: "data",
    provisional: true,
    d: ["M6 3h8l4 4v14H6z", "M14 3v4h4", "M8.5 17c1.2 0 1.5-5 3-5s1.6 3 3 3"],
  },
  "data.concatenate": {
    cls: "data",
    provisional: true,
    d: ["M9 3h11v12H9z", "M6 6v12h11", "M3 9v12h11"],
  },
  "data.merge_metadata": {
    cls: "data",
    provisional: true,
    d: ["M3 5h7v14H3zM3 9.7h7M3 14.3h7", "M14 5h7v14h-7zM14 9.7h7M14 14.3h7", "M10 12h4"],
    dots: [[12, 12, 1]],
  },
  "data.export": {
    cls: "data",
    provisional: true,
    d: ["M4 14v6h16v-6", "M12 15V4", "m8 8 4-4 4 4"],
  },
  "data.select": {
    cls: "data",
    d: ["M3 5h12v14H3zM3 9.7h12M3 14.3h12M9 5v14", "m17.5 10.5 3.5 3.5m0-3.5-3.5 3.5"],
  },
  "data.interpolate": {
    cls: "data",
    d: ["M3 16c3 0 4-9 9-9s6 9 9 9", "M6 19v2M12 19v2M18 19v2"],
    dots: [
      [6, 11.6],
      [12, 7],
      [18, 11.6],
    ],
  },
  "data.average": {
    cls: "data",
    d: ["M8 6c2 0 2 6 4 6-2 0-2 6-4 6", ring(17.5, 12, 3)],
    dots: [
      [4.5, 6],
      [4.5, 12],
      [4.5, 18],
      [17.5, 12, 1],
    ],
  },
  "data.impute": {
    cls: "data",
    d: [TABLE, ring(12, 12, 1.6), "m10.5 13.5 3-3"],
  },
  "data.transform_columns": {
    cls: "data",
    d: ["M3 5h6v14H3zM3 9.7h6M3 14.3h6", ARROW_R, "M15.5 19C15.5 10 17 6.5 21 5"],
  },

  // §3, §14 Exploration, plotting, diagnostics — violet
  // Plot blocks: plotting is violet too (UI_GUIDE.md §2.2 has no class of its own for it).
  "plot.spectra": {
    cls: "plot",
    d: [AXES, "M6 16c2 0 2.5-9 4.5-9s2.5 9 4.5 9 2-4 5-4", "M6 18c2 0 2.5-5 4.5-5s2.5 5 4.5 5h5"],
  },
  "plot.scatter": {
    cls: "plot",
    d: [AXES],
    dots: [
      [8, 16],
      [10, 12],
      [13, 14],
      [14.5, 9],
      [17, 11],
      [19, 6],
    ],
  },
  "plot.box": {
    cls: "plot",
    d: ["M5 9h5v7H5zM5 12h5M7.5 9V4M7.5 16v4", "M14 7h5v6h-5zM14 11h5M16.5 7V3M16.5 13v6"],
  },
  "plot.violin": {
    cls: "plot",
    d: [
      "M7.5 3c0 5 3.5 6 3.5 9.5S8 16 7.5 21C7 16 4 16 4 12.5S7.5 8 7.5 3z",
      "M16.5 3c0 3 4 3.500 4 7S17 15 16.5 21c-.5-6-4-7.500-4-11s4-4 4-7z",
    ],
  },
  "plot.distribution": {
    cls: "plot",
    d: [
      "M3 20h18",
      "M5 20v-4h3.500v4M8.500 20V9H12v11M12 20v-8h3.500v8M15.500 20v-3H19v3",
      "M3 17c4 0 4-13 7.500-13s3.500 13 10.500 13",
    ],
  },
  "plot.bar": {
    cls: "plot",
    d: [AXES, "M7 20v-7h3v7M12 20V7h3v13M17 20v-10h3v10"],
  },
  "plot.line": {
    cls: "plot",
    d: [AXES, "m7 16 4-6 4 3 5-8"],
    dots: [
      [7, 16],
      [11, 10],
      [15, 13],
      [20, 5],
    ],
  },
  "plot.heatmap": {
    cls: "plot",
    d: ["M3 4h15v16H3zM8 4v16M13 4v16M3 9.300h15M3 14.700h15", "M21 4v16"],
    dots: [
      [5.5, 6.7, 1.8],
      [10.5, 12, 1.8],
      [15.5, 17.3, 1.8],
      [10.5, 6.7, 1],
    ],
  },
  "plot.spectral_map": {
    cls: "plot",
    d: ["M3 3h18v18H3z", oval(10, 11, 4.5, 3.5), oval(10, 11, 2, 1.5), ring(16, 16, 2.5)],
  },
  "plot.linear_projection": {
    cls: "plot",
    d: [CROSS, "m12 12 6-5m-3 .2 3-.2-.4 3", "m12 12-5 5m.4-3-.4 3 3-.4"],
    dots: [
      [6, 7],
      [8.5, 9],
      [16, 16],
      [18, 14.5],
    ],
  },
  "plot.combine": {
    cls: "plot",
    d: [
      "M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z",
      "m5 9 2-3 2 2",
      "M15 9V7M17 9V5M19 9V8",
    ],
  },

  "explore.pca": {
    cls: "explore",
    d: ["M4 20 20 4", "m9 9 6 6"],
    dots: [
      [7, 15],
      [10, 15.5],
      [9, 11.5],
      [14.5, 11],
      [15, 7.5],
      [17.5, 9],
    ],
  },
  "explore.plot": {
    cls: "explore",
    provisional: true,
    d: [AXES, "M8.5 17v-5M12.5 17V8M16.5 17v-6"],
  },
  "explore.correlation": {
    cls: "explore",
    d: ["M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"],
    dots: [
      [6, 6, 2],
      [12, 6, 0.8],
      [18, 6, 1.4],
      [6, 12, 0.8],
      [12, 12, 2],
      [18, 12, 1],
      [6, 18, 1.4],
      [12, 18, 1],
      [18, 18, 2],
    ],
  },
  "explore.snr": {
    cls: "explore",
    d: [
      "M3 18l1.5-1 1.5 1 1.5-1 1.5 1",
      "M9 18c1.2 0 1.6-13 2.5-13s1.3 13 2.5 13l1.5-1 1.5 1",
      "M19.5 5v13",
      "m18 6.5 1.5-1.5 1.5 1.5",
      "m18 16.5 1.5 1.5 1.5-1.5",
    ],
  },
  "explore.hierarchical": {
    cls: "explore",
    d: ["M4 21v-5h4v5", "M13 21v-8h6v8", "M6 16V7h10v6", "M11 7V3"],
  },
  "explore.kmeans": {
    cls: "explore",
    d: [ring(7.5, 8.5, 4), ring(16.5, 8.5, 4), ring(12, 16.5, 4)],
    dots: [
      [7.5, 8.5],
      [16.5, 8.5],
      [12, 16.5],
    ],
  },
  "explore.integrate": {
    cls: "explore",
    d: ["M3 18c3 0 5-12 9-12s6 12 9 12", "M3 18h18", "M8.5 11V18M12 6.5V18M15.5 11V18"],
  },
  "explore.coefficients": {
    cls: "explore",
    provisional: true,
    d: ["M3 12h18", "M3 12c2 0 2-6 4-6s2 11 4 11 2-8 4-8 2 4 3 4 2-1 3-1"],
  },
  "explore.pred_vs_ref": {
    cls: "explore",
    provisional: true,
    d: [AXES, "M6 18 20 4"],
    dots: [
      [8.5, 14.5],
      [10.5, 14],
      [12, 11],
      [14.5, 10.5],
      [16, 7.5],
    ],
  },
  "explore.roc": {
    cls: "explore",
    provisional: true,
    d: ["M4 4h16v16H4z", "M4 20 20 4", "M4 20c0-9 5-16 16-16"],
  },

  // §4 Preprocessing — teal
  "preprocess.cut": {
    cls: "preprocess",
    d: ["M3 15c2 0 3-7 5-7s3 8 5 8 3-6 5-6 2 2 3 2", "M8 4H7v16h1", "M16 4h1v16h-1"],
  },
  "preprocess.savgol": {
    cls: "preprocess",
    d: ["M3 17c3 0 4-9 9-9s6 9 9 9", "M8 6V4h8v2"],
    dots: [
      [9.5, 9.5, 1],
      [12, 8, 1],
      [14.5, 9.5, 1],
    ],
  },
  "preprocess.smooth": {
    cls: "preprocess",
    d: ["M3 9l2-2 2 3 2-4 2 4 2-3 2 3 2-2 2 2 2-1", "M6 20c3 0 4-6 6-6s3 6 6 6"],
  },
  "preprocess.median": {
    cls: "preprocess",
    provisional: true,
    d: ["M3 15l2-1.5 2 1.5 2-1 1.5-9 1.5 9 2-1 2 1.5 2-1.5 2 1", "M7 20v1h10v-1", "M12 18.5V21"],
  },
  "preprocess.snv": {
    cls: "preprocess",
    d: [
      "M3 5c2 0 2.5 2 4 2s2-2 3-2",
      "M3 9c2 0 2.5 2 4 2s2-2 3-2",
      "M3 13c2 0 2.5 2 4 2s2-2 3-2",
      ARROW_R,
      "M16 11c1.5 0 1.8 2 3 2s1.5-2 2.5-2",
      "M16 13c1.5 0 1.8 2 3 2s1.5-2 2.5-2",
    ],
  },
  "preprocess.msc": {
    cls: "preprocess",
    d: [
      "M3 16c1.5 0 2-10 3.5-10S8 16 10 16",
      "M3 16c1.5 0 2-5 3.5-5S8 16 10 16",
      ARROW_R,
      "M15 16c1.5 0 2-7 3-7s1.5 7 3 7",
      "M15 19h6",
    ],
  },
  "preprocess.emsc": {
    cls: "preprocess",
    d: [
      "M3 16c1.5 0 2-10 3.5-10S8 16 10 16",
      "M3 16c1.5 0 2-5 3.5-5S8 16 10 16",
      ARROW_R,
      "M15 16c1.5 0 2-7 3-7s1.5 7 3 7",
      "M15 20c2 0 4-.5 6-2",
    ],
  },
  "preprocess.detrend": {
    cls: "preprocess",
    d: ["M3 19 21 8", "M3 16c2-1 3-7 5-6s2 4 4 2 3-8 5-7 2 1 4-2"],
  },
  "preprocess.baseline": {
    cls: "preprocess",
    d: [FLOOR_PEAKS, "M3 18c6 0 12-1 18-4"],
  },
  "preprocess.snip": {
    cls: "preprocess",
    provisional: true,
    d: ["M3 16c3 0 4-1 5-7h4c1 6 2 7 5 7h4", "M3 19h18", "M6 9h2M12 9h2"],
  },
  "preprocess.normalise": {
    cls: "preprocess",
    d: ["M3 18c3 0 4-12 6-12s3 12 6 12", "M19 6v12", "M17.5 6h3M17.5 18h3"],
  },
  "preprocess.normalise_reference": {
    cls: "preprocess",
    d: ["M3 18c3 0 4-12 6-12s3 12 6 12", "M19 6v12", "M17.5 6h3M17.5 18h3", "M3 12h4M17 12h4"],
  },
  "preprocess.despike": {
    cls: "preprocess",
    d: ["M3 16c3 0 4-5 7-5 1 0 1.5-.5 2-7 .5 6.5 1 7 2 7 3 0 4 5 7 5", "m15.5 3 3 3m0-3-3 3"],
  },
  "preprocess.mean_centre": {
    cls: "preprocess",
    d: [CROSS],
    dots: [
      [8.5, 8.5],
      [15.5, 9.5],
      [9.5, 15.5],
      [15, 15],
    ],
  },
  "preprocess.autoscale": {
    cls: "preprocess",
    d: [CROSS, ring(12, 12, 6)],
  },
  "preprocess.pareto": {
    cls: "preprocess",
    d: [CROSS, oval(12, 12, 7.5, 4)],
  },
  "preprocess.range_scale": {
    cls: "preprocess",
    d: [CROSS, "M6 6h12v12H6z"],
  },
  "preprocess.scale": {
    cls: "preprocess",
    d: [CROSS, ring(12, 12, 3), "M5 8V5h3M16 5h3v3M19 16v3h-3M8 19H5v-3"],
  },
  "preprocess.convert": {
    cls: "preprocess",
    d: ["M3 7c1.5 0 2 9 3.5 9S8 7 10 7", ARROW_R, "M15 17c1.5 0 2-9 3-9s1.5 9 3 9"],
  },
  "preprocess.shift_scale": {
    cls: "preprocess",
    d: ["M3 19c1.5 0 2-4 3.5-4S8 19 10 19", ARROW_R, "M15 14c1.5 0 2-9 3-9s1.5 9 3 9", "M15 19h6"],
  },
  "preprocess.pca_denoise": {
    cls: "preprocess",
    d: ["M3 8l2-2.5 2 3 2-3 2 3 2-3 2 3 2-3 2 3 2-2", "M3 17c3 0 3-3 6-3s3 3 6 3 3-3 6-3"],
    dots: [[12, 11.5, 1]],
  },

  // §5 Sample selection and splitting — amber
  "split.random": {
    cls: "split",
    d: ["M12 3v18"],
    dots: [
      [5, 6],
      [8.5, 10],
      [5.5, 15],
      [8, 19],
      [16, 5],
      [19, 11],
      [15.5, 16],
    ],
  },
  "split.kennard_stone": {
    cls: "split",
    d: [ring(5, 5, 2.5), ring(19, 19, 2.5), ring(19, 5, 2.5)],
    dots: [
      [5, 5],
      [19, 19],
      [19, 5],
      [9.5, 11],
      [12.5, 14],
      [13, 9],
      [8, 16],
    ],
  },
  "split.spxy": {
    cls: "split",
    d: [AXES, ring(8, 6, 2.2), ring(18.5, 16, 2.2)],
    dots: [
      [8, 6],
      [18.5, 16],
      [11, 12],
      [14, 10],
      [12, 16],
    ],
  },
  "split.duplex": {
    cls: "split",
    d: [ring(6, 6, 2.3), ring(18, 18, 2.3), "M6 18 18 6"],
    dots: [
      [6, 6],
      [18, 18],
      [6, 18, 1.5],
      [18, 6, 1.5],
      [12, 12],
    ],
  },
  "split.by_group": {
    cls: "split",
    d: ["M12 3v18", "M3.5 14.5v1.5h5v-1.5", "M15.5 14.5v1.5h5v-1.5"],
    dots: [
      [4.75, 11.5],
      [7.25, 11.5],
      [16.75, 11.5],
      [19.25, 11.5],
    ],
  },
  "split.by_column": {
    cls: "split",
    d: ["M3 5h8v14H3zM3 9.7h8M3 14.3h8", "M14 5h7v14h-7zM14 9.7h7M14 14.3h7"],
    dots: [
      [7, 7.35, 1.1],
      [17.5, 12, 1.1],
      [17.5, 16.65, 1.1],
    ],
  },

  // §6–7 Validation and search — amber (Split & Validate)
  "validate.kfold": {
    cls: "validation",
    d: [CV_ROWS],
    dots: [
      [7, 6, 1.6],
      [16, 6, 1.6],
      [5, 12, 1.6],
      [12.5, 12, 1.6],
      [10, 18, 1.6],
      [19, 18, 1.6],
    ],
  },
  "validate.venetian_blinds": {
    cls: "validation",
    d: [CV_ROWS],
    dots: [
      [4.5, 6, 1.6],
      [10.5, 6, 1.6],
      [16.5, 6, 1.6],
      [6.5, 12, 1.6],
      [12.5, 12, 1.6],
      [18.5, 12, 1.6],
      [8.5, 18, 1.6],
      [14.5, 18, 1.6],
      [20.5, 18, 1.6],
    ],
  },
  "validate.contiguous_blocks": {
    cls: "validation",
    d: [CV_ROWS, "M3 4h6v4H3z", "M9 10h6v4H9z", "M15 16h6v4h-6z"],
  },
  "validate.loo": {
    cls: "validation",
    d: ["M3 16h18", "M12 13.5V9.5", "m10.5 11 1.5-1.5 1.5 1.5"],
    dots: [
      [4, 16],
      [7.5, 16],
      [16.5, 16],
      [20, 16],
      [12, 6.5, 1.6],
    ],
  },
  "validate.repeated_kfold": {
    cls: "validation",
    d: ["M3 13h18M3 19h18", "M13 7a3.5 3.5 0 1 0 3.5-3.5H18", "m17 2 1.5 1.5L17 5"],
    dots: [
      [6, 13, 1.6],
      [15, 13, 1.6],
      [10, 19, 1.6],
      [19, 19, 1.6],
    ],
  },
  "validate.group_kfold": {
    cls: "validation",
    d: ["M3 14v1.5h5V14", "M16 14v1.5h5V14", oval(12, 11, 4, 3)],
    dots: [
      [4.25, 11],
      [6.75, 11],
      [10.75, 11],
      [13.25, 11],
      [17.25, 11],
      [19.75, 11],
    ],
  },
  "validate.monte_carlo": {
    cls: "validation",
    d: [CV_ROWS, "M16.5 3.5a2.5 2.5 0 1 1-1.8 4.2"],
    dots: [
      [5.5, 6, 1.6],
      [11.5, 6, 1.6],
      [8.5, 12, 1.6],
      [17.5, 12, 1.6],
      [6.5, 18, 1.6],
      [15.5, 18, 1.6],
    ],
  },
  "validate.cv": {
    cls: "validation",
    d: [
      "M20 12a8 8 0 0 1-14.3 4.9",
      "M4 12a8 8 0 0 1 14.3-4.9",
      "M18.5 3.5v3.6h-3.6",
      "M5.5 20.5v-3.6h3.6",
    ],
    dots: [[12, 12, 1.6]],
  },
  "validate.validation": {
    cls: "validation",
    // Two rows of folds and a tick: what every test of the block comes to.
    d: ["M3 6h18M3 12h8", "m13.5 16 2.5 2.5 5-5.5"],
    dots: [
      [7, 6, 1.6],
      [16, 6, 1.6],
      [5.5, 12, 1.6],
    ],
  },
  "validate.nested_cv": {
    cls: "validation",
    d: [
      "M21 12a9 9 0 0 1-16.1 5.5",
      "M3 12a9 9 0 0 1 16.1-5.5",
      "M19.5 3v3.6h-3.6",
      "M4.5 21v-3.6h3.6",
      "M16 12a4 4 0 1 1-1.2-2.8",
      "M15.3 7.5v1.8h-1.8",
    ],
  },
  "validate.test_set": {
    cls: "validation",
    d: ["M3 8h8v8H3z", "M12.5 12h3.5m-1.3-1.5 1.5 1.5-1.5 1.5"],
    dots: [
      [19, 8.5],
      [20.5, 12],
      [18.5, 15.5],
      [5.5, 10.5, 1],
      [8.5, 13.5, 1],
    ],
  },
  "validate.permutation": {
    cls: "validation",
    d: [
      "M3 7h4c4 0 6 10 10 10h3",
      "M3 17h4c4 0 6-10 10-10h3",
      "m18.5 5 2 2-2 2",
      "m18.5 15 2 2-2 2",
    ],
  },
  "validate.compare": {
    cls: "validation",
    d: [
      "M3 6h7v5H3z",
      "M3 14h7v5H3z",
      "M13 9h8m-2.2-2.2L21 9l-2.2 2.2",
      "M21 16h-8m2.2-2.2L13 16l2.2 2.2",
    ],
  },
  "validate.iso12099": {
    cls: "validation",
    d: ["M4 3v17h17", "M6 18L20 4", "M8 16.5L19 5.5", "M6 6h4M16 18h3"],
  },
  "validate.grid_search": {
    cls: "validation",
    d: [
      "M3 5h4v4H3zM10 5h4v4h-4zM17 5h4v4h-4zM7 7h3M14 7h3",
      "M3 13h4v4H3zM10 13h4v4h-4zM17 13h4v4h-4zM7 15h3M14 15h3",
      "M3 20.5h18",
    ],
  },
  "validate.hyper_search": {
    cls: "validation",
    provisional: true,
    d: [ring(18, 6, 3)],
    dots: [
      [6, 6],
      [12, 6],
      [18, 6],
      [6, 12],
      [12, 12],
      [18, 12],
      [6, 18],
      [12, 18],
      [18, 18],
    ],
  },
  "validate.lv_rules": {
    cls: "validation",
    provisional: true,
    d: [AXES, "M7 5c1.5 8 3.5 11 6 11s4-1.5 6-3.5", "M13 16v4"],
    dots: [[13, 16, 1.6]],
  },

  // §8 Variable selection — pink
  "select.vip": {
    cls: "select",
    d: ["M5 20v-5M8 20V8M11 20v-4M14 20V6M17 20v-7M20 20v-3", "M3 11h18"],
  },
  "select.selectivity_ratio": {
    cls: "select",
    d: ["M4 7h6M4 12h10M4 17h4", "M15 4v16"],
  },
  "select.jackknife": {
    cls: "select",
    d: ["M3 17c3 0 3.5-8 6-8s3.5 8 6 8 3.5-5 6-5", "M7 5v3M12 3v3M17 5v3"],
  },
  "select.ipls": {
    cls: "select",
    d: [
      "M3 15c2 0 3-7 5-7s3 8 5 8 3-6 5-6 2 2 3 2",
      "M3 20h18M7.5 18.5v3M12 18.5v3M16.5 18.5v3",
      "M7.5 4h4.5v13H7.5z",
    ],
  },
  "select.spa": {
    cls: "select",
    d: ["M3 19c2 0 2.5-6 5-6s3 7 5 7 3-5 5-5 2 2 3 2", "M5 4v15", "M5 9l6-4 3 4"],
    dots: [
      [5, 9],
      [11, 5],
      [14, 9],
    ],
  },
  "select.cars": {
    cls: "select",
    d: ["M4 20V4", "M4 20h16", "M7 16l3-4 3 3 4-8", "M14 7h3v3"],
    dots: [
      [7, 16],
      [10, 12],
      [13, 15],
      [17, 7],
    ],
  },
  "select.stability": {
    cls: "select",
    provisional: true,
    d: [
      "M5 4v4M9 4v4M17 4v4",
      "M5 10v4M9 10v4M13 10v4M17 10v4",
      "M5 16v4M9 16v4M17 16v4",
      "M3 22h18",
    ],
  },

  // §9–11 Regression, classification, latent variables — indigo
  "model.pls": {
    cls: "model",
    d: ["M3 4h6v16H3z", "M18 4h3v16h-3z", "M9 9h9M9 15h9"],
    dots: [
      [13.5, 9, 1.6],
      [13.5, 15, 1.6],
    ],
  },
  "model.plsda": {
    cls: "model",
    d: ["M3 4h6v16H3z", "M9 9h7M9 15h7", ring(19.5, 9, 1.8)],
    dots: [
      [12.5, 9, 1.6],
      [12.5, 15, 1.6],
      [19.5, 15, 1.8],
    ],
  },
  "model.mlr": {
    cls: "model",
    d: [AXES, "M6 18 20 6", "M9 12.3v3.1M14 13.1v-1.4M17 6.5v2"],
    dots: [
      [9, 12.3],
      [14, 13.1],
      [17, 6.5],
    ],
  },
  "model.ridge": {
    cls: "model",
    d: [AXES, "M6 17c2-6 4.5-9 7-9s5 3 7 9"],
  },
  "model.lasso": {
    cls: "model",
    d: [AXES, "M13 6l4.5 5-4.5 5-4.5-5z"],
  },
  "model.elastic_net": {
    cls: "model",
    d: [AXES, ring(13, 11, 4.2), "M13 6.8l3.2 4.2-3.2 4.2-3.2-4.2z"],
  },
  "model.pcr": {
    cls: "model",
    d: ["M4 20 20 4", "m9 9 6 6", "M6 18 21 9"],
    dots: [
      [7, 15],
      [10, 15.5],
      [9, 11.5],
      [14.5, 11],
      [15, 7.5],
      [17.5, 9],
    ],
  },
  "model.lda": {
    cls: "model",
    d: [AXES, "M5 16 19 7"],
    dots: [
      [8, 9],
      [10, 14],
      [15, 8],
      [16, 13],
    ],
  },
  "model.qda": {
    cls: "model",
    d: [AXES, "M5 7c4 0 3 10 7 10s3-9 7-9"],
    dots: [
      [7, 12],
      [9, 15],
      [15, 10],
      [17, 14],
    ],
  },
  "model.pca_lda": {
    cls: "model",
    d: ["M4 20 20 4", "M7 8 17 16", "M6 16l4-3"],
    dots: [
      [6, 15],
      [8.5, 12],
      [14, 13],
      [16, 9],
    ],
  },
  "model.knn": {
    cls: "model",
    d: ["M5 18 11 12l4 4", "M14 8 20 5"],
    dots: [
      [5, 18],
      [11, 12],
      [15, 16],
      [17, 6],
      [19, 5],
    ],
  },
  "model.classifier": {
    cls: "model",
    provisional: true,
    d: ["M4 20C10 14 14 10 20 4", ring(16, 16, 1.3), ring(19.5, 13, 1.3), ring(15, 19.5, 1.3)],
    dots: [
      [6, 7],
      [8.5, 10],
      [4.5, 11.5],
    ],
  },
  "model.simca": {
    cls: "model",
    d: [oval(8, 8, 5.5, 3.5), oval(16, 16, 5.5, 3.5)],
    dots: [
      [6, 8],
      [9.5, 7.5],
      [14, 16.5],
      [18, 15.5],
    ],
  },

  // §13 Statistical testing — lime
  "stats.describe": {
    cls: "stats",
    d: ["M5 6v8M3.5 6h3M3.5 14h3", "M12 9v10M10.5 9h3M10.5 19h3", "M19 4v7M17.5 4h3M17.5 11h3"],
    dots: [
      [5, 10, 1.6],
      [12, 14, 1.6],
      [19, 7.5, 1.6],
    ],
  },
  "stats.normality": {
    cls: "stats",
    d: ["M3 19c4 0 5-14 9-14s5 14 9 14", "M3 19h18", "M7.5 19v-4M10 19V9M14 19V9M16.5 19v-4"],
  },
  "stats.group_tests": {
    cls: "stats",
    d: ["M4 9h5v8H4zM6.5 5v4M6.5 17v3M4 13h5", "M15 5h5v7h-5zM17.5 3v2M17.5 12v4M15 8.5h5"],
  },
  "stats.ttest": {
    cls: "stats",
    d: [
      "M4 10h5v7H4zM6.5 6v4M6.5 17v3M4 13.5h5",
      "M15 6h5v7h-5zM17.5 3v3M17.5 13v4M15 9.5h5",
      "M9 11.5h6",
    ],
  },
  "stats.anova": {
    cls: "stats",
    d: [
      "M3 10h4v7H3zM5 7v3M5 17v2",
      "M10 6h4v8h-4zM12 4v2M12 14v3",
      "M17 8h4v7h-4zM19 5v3M19 15v3",
    ],
  },
  "stats.rank_tests": {
    cls: "stats",
    d: ["M3 20h4v-4h5v-4h4V8h5"],
    dots: [
      [5, 18],
      [9.5, 14],
      [14, 10],
      [18.5, 6],
    ],
  },
  "stats.correlation": {
    cls: "stats",
    d: ["M5.6 18.4A9 4 -45 0 1 18.4 5.6 9 4 -45 0 1 5.6 18.4z"],
    dots: [
      [8, 15],
      [11, 13.5],
      [13, 11],
      [16, 8.5],
      [10, 11],
    ],
  },
  "stats.model_compare": {
    cls: "stats",
    provisional: true,
    d: ["M8 20v-8M15 20V9", "M6.5 12h3M13.5 9h3", "M8 6V4h7v2"],
    dots: [
      [8, 16, 1.6],
      [15, 14, 1.6],
    ],
  },
  "stats.bias_slope": {
    cls: "stats",
    provisional: true,
    d: [AXES, "M6 18 20 4", "M6 14.5 19.5 3.5"],
  },

  // §16 Deployment, reporting, citation — slate
  "deploy.model_package": {
    cls: "deploy",
    provisional: true,
    d: ["M12 3 20 7.5v9L12 21l-8-4.5v-9z", "M4 7.5 12 12l8-4.5", "M12 12v9"],
  },
  "deploy.report": {
    cls: "deploy",
    provisional: true,
    d: ["M6 3h9l4 4v14H6z", "M15 3v4h4", "M9 11h7M9 14.5h7M9 18h4"],
  },
  "deploy.bibliography": {
    cls: "deploy",
    provisional: true,
    d: ["M12 6.5C10 5 7 4.5 3 4.5v14c4 0 7 .5 9 2 2-1.5 5-2 9-2v-14c-4 0-7 .5-9 2z", "M12 6.5v14"],
  },
  "deploy.script": {
    cls: "deploy",
    provisional: true,
    d: ["m8 7-5 5 5 5", "m16 7 5 5-5 5", "m14 4-4 16"],
  },
};

/**
 * The 20 glyphs of the S3 recognition study (UI_GUIDE.md §4.1), in sheet order (mixed so
 * neighbours give no hint). The answer key is docs/research/s3-glyph-recognition.md.
 */
export const S3_GLYPHS = [
  "preprocess.savgol",
  "validate.kfold",
  "model.pls",
  "data.dataset",
  "preprocess.detrend",
  "split.kennard_stone",
  "explore.pca",
  "preprocess.snv",
  "validate.loo",
  "preprocess.cut",
  "model.plsda",
  "preprocess.baseline",
  "validate.permutation",
  "preprocess.autoscale",
  "split.random",
  "explore.pred_vs_ref",
  "preprocess.msc",
  "select.vip",
  "validate.nested_cv",
  "preprocess.mean_centre",
] as const;
