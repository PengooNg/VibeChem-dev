// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardSummary.ts — compact scientific parameter notation rendered below
// (or above, when tuning pills are present) a block card (`BlockWidget` / `PillNodeShell`).
import type { TFunction } from "i18next";

import { comparisonOf } from "@/drawer/compareModels";
import type { PipelineNode } from "@/state/pipeline";

const SUPERSCRIPTS: Readonly<Record<string, string>> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "-": "⁻",
  "+": "",
};

const toSup = (exp: number): string =>
  String(exp)
    .split("")
    .map((ch) => SUPERSCRIPTS[ch] ?? ch)
    .join("");

const short = (value: number): string => String(Number(value.toPrecision(3)));

/** Formats a number concisely, using scientific superscripts (e.g. `10⁶`, `10⁻³`) for extreme scales. */
export function formatSci(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e4 || abs <= 1e-3) {
    const exp = Math.floor(Math.log10(abs));
    const mantissa = Number((value / 10 ** exp).toPrecision(2));
    if (mantissa === 1) return `10${toSup(exp)}`;
    if (mantissa === -1) return `-10${toSup(exp)}`;
    return `${String(mantissa)}×10${toSup(exp)}`;
  }
  return short(value);
}

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** Blocks whose `n_components` counts Principal Components (`PC`), not Latent Variables (`LV`). */
const PC_BLOCKS = new Set(["preprocess.pca_denoise", "explore.pca"]);

/** Blocks whose `n_components` counts Latent Variables (`LV`). */
const LV_SUMMARY_BLOCKS = new Set([
  "model.pls",
  "model.pcr",
  "model.plsda",
  "model.simca",
  "model.pca_lda",
]);

/** Single-fold CV blocks formatted as `<k>-fold`. */
const FOLD_BLOCKS = new Set([
  "validate.kfold",
  "validate.group_kfold",
  "validate.contiguous_blocks",
  "validate.venetian_blinds",
]);

/** Concise symbols for the generic fallback (never dumps verbose English labels). */
const SYMBOLS: Readonly<Partial<Record<string, string>>> = {
  alpha: "α",
  lam: "λ",
  sigma: "σ",
  threshold: "thr",
  t_threshold: "t",
  window: "w",
  degree: "d",
  poly_order: "d",
  polyorder: "d",
  order: "d",
  deriv: "d",
  k: "k",
  n_neighbors: "k",
  n_clusters: "k",
  reg_param: "reg",
  l1_ratio: "l1",
  height: "h",
  p: "p",
  ddof: "ddof",
  confidence: "CI",
  exponent: "exp",
  offset: "off",
  scale: "×",
};

/** Parameters never shown in the compact card summary (shown elsewhere or noisy boilerplate). */
const NOT_SHOWN = new Set([
  "dataset_id",
  "output_ports",
  "y_column",
  "seed",
  "max_iter",
  "n_jobs",
  "selected_rows",
  "tests",
  "title",
  "font",
  "font_size",
  "palette",
  "legend_position",
  "legend_size",
  "x_title",
  "y_title",
  "title_distance",
  "subplot_titles",
]);

const MOST = 3;
const LONGEST = 12;
/** Hard cap so no external parameter caption ever overflows into neighbouring nodes. */
const MAX_LINE = 28;

const CONVERT_SHORT: Readonly<Record<string, string>> = {
  transmittance_to_absorbance: "T→A",
  absorbance_to_transmittance: "A→T",
  reflectance_to_log_inverse: "R→log(1/R)",
  reflectance_to_kubelka_munk: "R→KM",
};

const NORMALISE_SHORT: Readonly<Record<string, string>> = {
  vector: "L2",
  min_max: "0–1",
  area: "Area",
  attribute: "Attr",
};

const SCALE_SHORT: Readonly<Record<string, string>> = {
  mean_centre: "Mean",
  autoscale: "Auto",
  pareto: "Pareto",
  range_scale: "Range",
  shift_scale: "Shift",
};

function formatBaseline(params: Readonly<Record<string, unknown>>): string {
  const method =
    str(params["method"]) ??
    (params["lam"] !== undefined && params["p"] !== undefined
      ? "als"
      : params["lam"] !== undefined
        ? "airpls"
        : params["window"] !== undefined
          ? "snip"
          : params["poly_order"] !== undefined
            ? "polynomial"
            : undefined);
  const polyOrder = num(params["poly_order"]);
  const lam = num(params["lam"]);
  const p = num(params["p"]);
  const window = num(params["window"]);
  switch (method) {
    case "polynomial":
      return polyOrder !== undefined ? `Poly · d=${short(polyOrder)}` : "Poly";
    case "als": {
      const args = [
        lam !== undefined ? `λ=${formatSci(lam)}` : "",
        p !== undefined ? `p=${short(p)}` : "",
      ].filter(Boolean);
      return args.length > 0 ? `AsLS · ${args.join(", ")}` : "AsLS";
    }
    case "airpls":
      return lam !== undefined ? `airPLS · λ=${formatSci(lam)}` : "airPLS";
    case "snip":
      return window !== undefined ? `SNIP · w=${short(window)}` : "SNIP";
    case "rubberband":
      return "Rubber band";
    case "linear":
      return "Linear";
    default:
      return "";
  }
}

function formatSavgol(params: Readonly<Record<string, unknown>>): string {
  const w = num(params["window"]);
  const p = num(params["polyorder"]);
  const d = num(params["deriv"]);
  const parts = [
    w !== undefined ? `w=${short(w)}` : "",
    p !== undefined ? `p=${short(p)}` : "",
    d !== undefined ? `d${short(d)}` : "",
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  const mode = str(params["mode"]);
  return mode !== undefined && mode.length <= LONGEST ? mode : "";
}

function formatSmooth(params: Readonly<Record<string, unknown>>): string {
  const sigma = num(params["sigma"]);
  const window = num(params["window"]);
  const method =
    str(params["method"]) ??
    (sigma !== undefined ? "gaussian" : window !== undefined ? "moving_average" : undefined);
  switch (method) {
    case "gaussian":
      return sigma !== undefined ? `Gauss · σ=${short(sigma)}` : "Gauss";
    case "moving_average":
      return window !== undefined ? `MA · w=${short(window)}` : "MA";
    case "median":
      return window !== undefined ? `Med · w=${short(window)}` : "Med";
    default:
      return "";
  }
}

function formatDespike(params: Readonly<Record<string, unknown>>): string {
  const threshold = num(params["threshold"]);
  const window = num(params["window"]);
  const width = num(params["width"]) ?? num(params["max_width"]);
  const method =
    str(params["method"]) ??
    (threshold !== undefined ? "whitaker_hayes" : width !== undefined ? "coca_lopez" : undefined);
  if (method === "whitaker_hayes") {
    const args = [
      threshold !== undefined ? `z=${short(threshold)}` : "",
      window !== undefined ? `w=${short(window)}` : "",
    ].filter(Boolean);
    return args.length > 0 ? `WH · ${args.join(", ")}` : "WH";
  }
  if (method === "coca_lopez") {
    const w = width ?? window;
    return w !== undefined ? `CL · w=${short(w)}` : "CL";
  }
  return "";
}

function formatSplit(params: Readonly<Record<string, unknown>>): string {
  const sizeBy = str(params["size_by"]) ?? str(params["select_by"]);
  const nTest = num(params["n_test"]);
  const frac = num(params["test_fraction"]);
  if (sizeBy === "count" || (sizeBy === undefined && nTest !== undefined && frac === undefined)) {
    return nTest !== undefined ? `n=${short(nTest)}` : "";
  }
  if (frac !== undefined) {
    const pct = Number((frac * 100).toPrecision(3));
    return `${String(pct)}% test`;
  }
  const column = str(params["column"]);
  return column !== undefined && column.length <= LONGEST ? column : "";
}

function formatSpecialized(
  blockId: string,
  params: Readonly<Record<string, unknown>>,
): string | null {
  if (blockId === "preprocess.baseline") return formatBaseline(params);
  if (blockId === "preprocess.savgol") return formatSavgol(params);
  if (blockId === "preprocess.smooth") return formatSmooth(params);
  if (blockId === "preprocess.detrend") {
    const d = num(params["degree"]);
    return d !== undefined ? `d=${short(d)}` : "";
  }
  if (blockId === "preprocess.emsc") {
    const order = num(params["order"]);
    const parts = [
      order !== undefined ? `d=${short(order)}` : "",
      params["scaling"] === true ? "scale" : "",
    ].filter(Boolean);
    return parts.join(" · ");
  }
  if (blockId === "preprocess.despike") return formatDespike(params);
  if (PC_BLOCKS.has(blockId)) {
    const n = num(params["n_components"]);
    if (n !== undefined) return `${short(n)} PC`;
    const ci = num(params["confidence"]);
    return ci !== undefined ? `CI=${String(Math.round(ci * 100))}%` : "";
  }
  if (blockId === "explore.kmeans") {
    const k = num(params["n_clusters"]) ?? num(params["k"]);
    return k !== undefined ? `k=${short(k)}` : "";
  }
  if (blockId === "explore.hierarchical") {
    const cutMode = str(params["cut_mode"]);
    const h = num(params["height"]);
    const k = num(params["n_clusters"]) ?? num(params["k"]);
    if (cutMode === "height" || (cutMode === undefined && h !== undefined && k === undefined)) {
      return h !== undefined ? `h=${short(h)}` : "";
    }
    if (k !== undefined) return `k=${short(k)}`;
    const linkage = str(params["linkage"]);
    return linkage !== undefined && linkage.length <= LONGEST ? linkage : "";
  }
  if (LV_SUMMARY_BLOCKS.has(blockId)) {
    if (str(params["n_components_mode"]) === "search_max" || params["n_components"] === "auto") {
      return "auto LV";
    }
    const n = num(params["n_components"]);
    return n !== undefined ? `${short(n)} LV` : "";
  }
  if (blockId === "model.ridge" || blockId === "model.lasso" || blockId === "model.elastic_net") {
    const alpha = num(params["alpha"]);
    const l1 = blockId === "model.elastic_net" ? num(params["l1_ratio"]) : undefined;
    const parts = [
      alpha !== undefined ? `α=${formatSci(alpha)}` : "",
      l1 !== undefined ? `l1=${short(l1)}` : "",
    ].filter(Boolean);
    return parts.join(", ");
  }
  if (blockId === "model.knn") {
    const k = num(params["n_neighbors"]) ?? num(params["k"]);
    const parts = [
      k !== undefined ? `k=${short(k)}` : "",
      str(params["weights"]) === "distance" ? "dist" : "",
    ].filter(Boolean);
    return parts.join(" · ");
  }
  if (blockId === "model.qda") {
    const reg = num(params["reg_param"]);
    return reg !== undefined ? `reg=${short(reg)}` : "";
  }
  if (blockId === "select.vip") {
    const thr = num(params["threshold"]);
    return thr !== undefined ? `VIP ≥ ${short(thr)}` : "";
  }
  if (blockId === "select.cars") {
    const runs = num(params["n_runs"]);
    return runs !== undefined ? `${short(runs)} runs` : "";
  }
  if (blockId === "select.ipls") {
    const intervals = num(params["n_intervals"]);
    return intervals !== undefined ? `${short(intervals)} int.` : "";
  }
  if (blockId === "select.spa") {
    const maxVar = num(params["max_variables"]);
    return maxVar !== undefined ? `≤ ${short(maxVar)} var` : "";
  }
  if (blockId === "select.jackknife") {
    const thr = num(params["t_threshold"]);
    return thr !== undefined ? `t ≥ ${short(thr)}` : "";
  }
  if (blockId === "select.selectivity_ratio") {
    const criterion = str(params["criterion"]);
    const alpha = num(params["alpha"]);
    const thr = num(params["threshold"]);
    if (
      criterion === "threshold" ||
      (criterion === undefined && thr !== undefined && alpha === undefined)
    ) {
      return thr !== undefined ? `SR ≥ ${short(thr)}` : "";
    }
    if (alpha !== undefined) return `α=${formatSci(alpha)}`;
    return thr !== undefined ? `SR ≥ ${short(thr)}` : "";
  }
  if (blockId.startsWith("split.")) return formatSplit(params);
  if (FOLD_BLOCKS.has(blockId)) {
    const k = num(params["k"]);
    return k !== undefined ? `${short(k)}-fold` : "";
  }
  if (blockId === "validate.repeated_kfold") {
    const k = num(params["k"]);
    const r = num(params["repeats"]);
    if (k !== undefined && r !== undefined) return `${short(r)}×${short(k)}-fold`;
    return k !== undefined ? `${short(k)}-fold` : "";
  }
  if (blockId === "validate.monte_carlo") {
    const n = num(params["n_splits"]);
    return n !== undefined ? `${short(n)} splits` : "";
  }
  if (blockId === "validate.permutation") {
    const n = num(params["n_permutations"]);
    return n !== undefined ? `${short(n)} perm` : "";
  }
  if (blockId === "preprocess.convert") {
    const conv = str(params["conversion"]);
    return conv !== undefined ? (CONVERT_SHORT[conv] ?? "") : "";
  }
  if (blockId === "preprocess.normalise") {
    const m = str(params["method"]);
    return m !== undefined ? (NORMALISE_SHORT[m] ?? "") : "";
  }
  if (blockId === "preprocess.scale") {
    const m = str(params["method"]);
    return m !== undefined ? (SCALE_SHORT[m] ?? "") : "";
  }
  return null;
}

/** Compact scientific parameter summary for a node; `""` when no notable parameters are set. */
export function settingsText({ blockId, params }: PipelineNode["data"]): string {
  if (params === undefined || Object.keys(params).length === 0) return "";
  const specialized = formatSpecialized(blockId, params);
  if (specialized !== null) return specialized;

  const parts: string[] = [];
  for (const [id, value] of Object.entries(params)) {
    if (NOT_SHOWN.has(id)) continue;
    let item = "";
    if (id === "n_components" && typeof value === "number" && Number.isFinite(value)) {
      item = `${short(value)} ${PC_BLOCKS.has(blockId) ? "PC" : "LV"}`;
    } else if (id === "test_fraction" && typeof value === "number" && Number.isFinite(value)) {
      item = `${String(Number((value * 100).toPrecision(3)))}%`;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      const sym = SYMBOLS[id] ?? (id.length <= 8 ? id : (id.split("_")[0] ?? id));
      item = `${sym}=${formatSci(value)}`;
    } else if (typeof value === "string" && value !== "" && value.length <= LONGEST) {
      const sym = SYMBOLS[id];
      item = sym !== undefined ? `${sym}=${value}` : value;
    }
    if (item === "") continue;
    const candidate = parts.length === 0 ? item : `${parts.join(" · ")} · ${item}`;
    if (parts.length > 0 && candidate.length > MAX_LINE) break;
    parts.push(item);
    if (parts.length >= MOST) break;
  }
  return parts.join(" · ");
}

/**
 * The main number in a stored Results summary; "" when it has none. The first test gives it, and
 * `kind` is that test's; what it lacks is taken from the others.
 */
export function metricText(summary: object | undefined, t: TFunction): string {
  const models = comparisonOf(summary) ?? [];
  const best = models.find((m) => m.is_best) ?? models[0];
  const {
    kind,
    metrics = {},
    permutation,
  } = (summary ?? {}) as {
    kind?: string;
    metrics?: Record<string, unknown>;
    permutation?: { p_value?: unknown } | null;
  };
  const accuracy = t("canvas.pill.accuracy", { defaultValue: "accuracy" });
  const { accuracy_p: testAccuracy } = (best ?? {}) as { accuracy_p?: unknown };
  const folds = [
    ["RMSECV", best?.rmsecv ?? metrics["rmsecv"]],
    [accuracy, best?.accuracy ?? metrics["accuracy_cv"]],
  ] as const;
  const testSet = [
    ["RMSEP", best?.rmsep ?? metrics["rmsep"]],
    [accuracy, testAccuracy ?? metrics["accuracy_p"]],
  ] as const;
  const shuffled = [
    [
      t("canvas.pill.p_value", { defaultValue: "p-value" }),
      best?.perm_p ?? permutation?.p_value ?? metrics["p_value"],
    ],
  ] as const;
  const rows =
    kind === "test_set"
      ? [...testSet, ...folds]
      : kind === "permutation"
        ? [...shuffled, ...folds, ...testSet]
        : [...folds, ...testSet];
  for (const [name, value] of rows) {
    if (typeof value === "number" && Number.isFinite(value)) return `${name} ${short(value)}`;
  }
  return "";
}
