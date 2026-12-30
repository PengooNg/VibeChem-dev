// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/ValidationFoldMap.tsx — the Validation node in the Block panel: which
// samples each fold learns from and is judged on, how the folds are made, and which combination won
// (plan_phase7.md §6.3, §6.7).
//
// Presentational. Folds, fit counts, limits and errors are the engine's (UI_GUIDE.md §0 C16).
import { Plus, TriangleAlert, Trophy } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";
import { formatMetric } from "@/viewers/format";

import type { JobSize } from "./useJobSize";

/** One entry of a `FoldSet` (DATA_MODEL.md §4.4): the numbers are `row_index` values. */
export interface FoldEntry {
  fold: number;
  repeat: number;
  train: readonly number[];
  validation: readonly number[];
}

export interface FoldMapData {
  /** `row_index` of every sample, in the order they are drawn. */
  rows: readonly number[];
  folds: readonly FoldEntry[];
  /** Held-out samples of the test set. */
  test: readonly number[];
}

export interface CombinationResult {
  id: string;
  /** The steps used, or `null` for the spectra as they are. */
  label: string | null;
  lv: number | null;
  /** Error of the inner folds, which picks the winner. */
  innerError: number | null;
  /** Error of the outer folds or the test set. */
  outerError: number | null;
  winner?: boolean;
}

/** What the tests will do, before a run has made the folds. */
export interface FoldPlan {
  /** Folds, times repeats: `null` where the data decide it, 0 for a test set alone. */
  folds: number | null;
  /** Share of the samples in the test set: `null` where a column says it, 0 without one. */
  testShare: number | null;
}

export interface ValidationFoldMapProps {
  /** `null` until a run has made the folds. */
  map: FoldMapData | null;
  /** Drawn as a sketch in place of the map until then. */
  plan?: FoldPlan;
  /** What the engine counted; `null` until it has. */
  job?: JobSize | null;
  /** The calculation is too large to start by itself. */
  waits?: boolean;
  results?: readonly CombinationResult[];
  yUnit?: string;
  /** In how many outer folds the winner was chosen. */
  agreement?: { chosen: number; folds: number };
  onUse?: (combinationId: string) => void;
  /** The only folds both choose in a group and judge the choice: offers inner ones. */
  onAddInner?: () => void;
  /** It is a test set that has nothing inside to choose with. */
  testSetChooses?: boolean;
}

// ---- Fold map ----

/** More folds than this are counted below the map, more samples are drawn one in several. */
const MAX_FOLDS = 20;
const MAX_COLUMNS = 1000;

/** One fact of a summary, in a short frame of its own. */
const CHIP = "bg-surface-2 text-foreground rounded-md px-2 py-0.5 text-xs tabular-nums";

type Role = "train" | "validation" | "test";
/** Colour and, for those who cannot tell colours apart, bands: [top, height] within a row of 1. */
const ROLES: Record<Role, { colour: string; bands: readonly (readonly [number, number])[] }> = {
  train: { colour: "var(--block-data)", bands: [[0.36, 0.28]] },
  validation: { colour: "var(--block-split)", bands: [[0.08, 0.84]] },
  test: {
    colour: "var(--block-select)",
    bands: [
      [0.08, 0.32],
      [0.6, 0.32],
    ],
  },
};
const ROLE_NAMES = ["train", "validation", "test"] as const;

/** One path per role over all rows; neighbours with the same role are one rectangle. */
function rolePaths(rows: readonly (readonly (Role | undefined)[])[]): Record<Role, string> {
  const paths: Record<Role, string> = { train: "", validation: "", test: "" };
  rows.forEach((roles, y) => {
    for (let from = 0; from < roles.length;) {
      const role = roles[from];
      let to = from + 1;
      while (to < roles.length && roles[to] === role) to += 1;
      if (role !== undefined) {
        const w = String(to - from);
        for (const [top, height] of ROLES[role].bands) {
          paths[role] += `M${String(from)} ${String(y + top)}h${w}v${String(height)}h-${w}z`;
        }
      }
      from = to;
    }
  });
  return paths;
}

/** `sketch`: the map is only an example, and this says so. */
function FoldMatrix({ map, sketch }: { map: FoldMapData; sketch?: string }) {
  const { t } = useTranslation();
  const { rows, test } = map;
  const held = new Set(test);
  // Without folds the map is one row: the model learns from everything outside the test set.
  const all: readonly FoldEntry[] =
    map.folds.length > 0
      ? map.folds
      : [{ fold: 0, repeat: 0, train: rows.filter((r) => !held.has(r)), validation: [] }];
  const shown = all.slice(0, MAX_FOLDS);
  const every = Math.ceil(rows.length / MAX_COLUMNS);
  const drawn = rows.filter((_, i) => i % every === 0);
  const roles = shown.map(({ train, validation }) => {
    const [learns, judges] = [new Set(train), new Set(validation)];
    return drawn.map((row): Role | undefined =>
      held.has(row)
        ? "test"
        : judges.has(row)
          ? "validation"
          : learns.has(row)
            ? "train"
            : undefined,
    );
  });
  const paths = rolePaths(roles);
  const names: Record<Role, string> = {
    train: t("panel.validation.train", { defaultValue: "Train" }),
    validation: t("panel.validation.val", { defaultValue: "Validation" }),
    test: t("panel.validation.test", { defaultValue: "Test" }),
  };
  const used = ROLE_NAMES.filter((role) => paths[role] !== "");
  const repeated = all.some((f) => f.repeat > 0);
  const more = all.length - shown.length;
  const height = `${String(shown.length)}rem`;
  return (
    <figure data-sketch={sketch !== undefined || undefined} className="m-0 flex flex-col gap-1.5">
      <div className={cn("flex gap-2", sketch !== undefined && "opacity-50")}>
        <ol
          aria-hidden
          className="text-muted-foreground m-0 shrink-0 list-none p-0 text-right font-mono text-[10px] tabular-nums"
        >
          {shown.map((f) => (
            <li key={`${String(f.repeat)}.${String(f.fold)}`} className="h-4 leading-4">
              {map.folds.length > 0 &&
                (repeated ? `${String(f.repeat + 1)}.${String(f.fold + 1)}` : String(f.fold + 1))}
            </li>
          ))}
        </ol>
        <svg
          role="img"
          aria-label={
            sketch ??
            t("panel.validation.map_label", {
              folds: map.folds.length,
              samples: rows.length,
              test: test.length,
              defaultValue:
                "Fold map: {{folds, number}} folds down, {{samples, number}} samples across, {{test, number}} of them in the test set",
            })
          }
          viewBox={`0 0 ${String(Math.max(1, drawn.length))} ${String(shown.length)}`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          className="min-w-0 flex-1"
          style={{ height }}
        >
          {used.map((role) => (
            <path key={role} data-role={role} d={paths[role]} fill={ROLES[role].colour} />
          ))}
        </svg>
      </div>
      <figcaption className="text-muted-foreground flex flex-col gap-1 text-xs">
        <span>
          {sketch ??
            t(map.folds.length > 0 ? "panel.validation.map_note" : "panel.validation.map_note_one")}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {used.map((role) => (
            <span key={role} className="inline-flex items-center gap-1.5">
              <svg aria-hidden width={12} height={12} viewBox="0 0 1 1" className="shrink-0">
                {ROLES[role].bands.map(([y, h]) => (
                  <rect key={y} y={y} width={1} height={h} fill={ROLES[role].colour} />
                ))}
              </svg>
              {names[role]}
            </span>
          ))}
          {more > 0 && (
            <span className="tabular-nums">
              {t("panel.validation.more_folds", {
                count: more,
                defaultValue_one: "{{count, number}} more fold",
                defaultValue_other: "{{count, number}} more folds",
              })}
            </span>
          )}
        </span>
      </figcaption>
    </figure>
  );
}

/** Samples and most folds of the sketch. */
const SKETCH_SAMPLES = 40;
const SKETCH_FOLDS = 10;

/** Equal folds side by side, the test set at the end: how the tests divide any data. */
function sketchOf({ folds, testShare }: FoldPlan): FoldMapData {
  const rows = Array.from({ length: SKETCH_SAMPLES }, (_, i) => i);
  const held = Math.min(SKETCH_SAMPLES - 10, Math.ceil((testShare ?? 0.25) * SKETCH_SAMPLES));
  const learn = rows.slice(0, SKETCH_SAMPLES - held);
  const n = Math.min(folds ?? 5, SKETCH_FOLDS);
  return {
    rows,
    test: rows.slice(learn.length),
    folds: Array.from({ length: n }, (_, fold) => {
      const judged = (i: number) => Math.floor((i * n) / learn.length) === fold;
      return {
        fold,
        repeat: 0,
        train: learn.filter((i) => !judged(i)),
        validation: learn.filter(judged),
      };
    }),
  };
}

/** Before a run: how many folds and what share of the samples the tests will take. */
function Plan({ plan }: { plan: FoldPlan }) {
  const { t } = useTranslation();
  const { folds, testShare } = plan;
  const lines = [
    ...(folds === null
      ? [
          t("panel.validation.plan_folds_data", {
            defaultValue: "The number of folds depends on the data.",
          }),
        ]
      : folds > 0
        ? [
            t("panel.validation.plan_folds", {
              count: folds,
              defaultValue_one: "{{count, number}} fold will run.",
              defaultValue_other: "{{count, number}} folds will run.",
            }),
          ]
        : []),
    ...(testShare === null
      ? [
          t("panel.validation.plan_test_column", {
            defaultValue: "A column says which samples are the test set.",
          }),
        ]
      : testShare > 0
        ? [
            t("panel.validation.plan_test", {
              share: Number((testShare * 100).toPrecision(3)),
              defaultValue: "{{share, number}} % of the samples are held out as the test set.",
            }),
          ]
        : []),
  ];
  return (
    <div data-testid="fold-plan" className="flex flex-col gap-2">
      <p className="m-0 flex flex-wrap gap-1">
        {lines.map((line) => (
          <Fragment key={line}>
            <span className={CHIP}>{line}</span>{" "}
          </Fragment>
        ))}
      </p>
      <FoldMatrix
        map={sketchOf(plan)}
        sketch={t("panel.validation.plan_sketch", {
          defaultValue: "Sketch. Your own samples appear here after a run.",
        })}
      />
    </div>
  );
}

// ---- Results ----

function Results(
  props: Required<Pick<ValidationFoldMapProps, "results">> &
    Pick<ValidationFoldMapProps, "yUnit" | "agreement" | "onUse">,
) {
  const { t } = useTranslation();
  const { agreement, onUse } = props;
  const number = (value: number | null) => (value === null ? "–" : formatMetric(value));
  const unit = props.yUnit === undefined || props.yUnit === "" ? "" : ` (${props.yUnit})`;
  const use = t("panel.validation.use_this", { defaultValue: "Use this" });
  const head = "text-muted-foreground px-2 py-1 font-medium";
  const cell = "px-2 py-1 text-right font-mono tabular-nums";
  return (
    <section className="flex flex-col gap-2">
      {agreement !== undefined && (
        <p
          data-agreement={agreement.chosen < agreement.folds ? "split" : "full"}
          className={cn(
            "m-0 flex items-center gap-1.5 text-xs tabular-nums",
            agreement.chosen < agreement.folds ? "text-state-warning" : "text-muted-foreground",
          )}
        >
          {agreement.chosen < agreement.folds && (
            <TriangleAlert aria-hidden size={14} className="shrink-0" />
          )}
          {t("panel.validation.agreement", {
            ...agreement,
            defaultValue: "chosen in {{chosen, number}} of {{folds, number}} folds",
          })}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b">
              <th scope="col" className={cn(head, "text-left")}>
                {t("panel.validation.combination", { defaultValue: "Combination" })}
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                {t("panel.validation.lv", { defaultValue: "LV" })}
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                {t("panel.validation.inner_error", { defaultValue: "Inner error" })}
                {unit}
                <span className="block font-normal">
                  {t("panel.validation.used_for_choosing", { defaultValue: "used for choosing" })}
                </span>
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                {t("panel.validation.outer_error", { defaultValue: "Outer error" })}
                {unit}
              </th>
              {onUse !== undefined && (
                <th scope="col">
                  <span className="sr-only">{use}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {props.results.map((row) => {
              const name =
                row.label ??
                t("panel.validation.no_preprocessing", { defaultValue: "no preprocessing" });
              return (
                <tr
                  key={row.id}
                  data-winner={row.winner === true}
                  className={cn("border-b", row.winner === true && "bg-surface-2")}
                >
                  <th
                    scope="row"
                    className={cn(
                      "px-2 py-1 text-left",
                      row.winner === true ? "font-medium" : "font-normal",
                    )}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {row.winner === true && (
                        <Trophy
                          role="img"
                          aria-label={t("panel.validation.best", { defaultValue: "Best" })}
                          size={14}
                          className="text-state-done shrink-0"
                        />
                      )}
                      {name}
                    </span>
                  </th>
                  <td className={cell}>{number(row.lv)}</td>
                  <td className={cell}>{number(row.innerError)}</td>
                  <td className={cell}>{number(row.outerError)}</td>
                  {onUse !== undefined && (
                    <td className="py-1 pl-2 text-right">
                      <Button
                        aria-label={t("panel.validation.use_named", {
                          name,
                          defaultValue: "Use this: {{name}}",
                        })}
                        onClick={() => {
                          onUse(row.id);
                        }}
                      >
                        {use}
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** How much there is to calculate, as quiet chips. */
export function JobSummary({ job }: { job: JobSize }) {
  const { t } = useTranslation();
  return (
    <p data-testid="job-size" className="m-0 flex flex-wrap gap-1">
      <span className={CHIP}>
        {t("panel.validation.fits", {
          count: job.fits,
          defaultValue_one: "{{count, number}} fit in total",
          defaultValue_other: "{{count, number}} fits in total",
        })}
      </span>
      <span className={CHIP}>
        {t("panel.validation.values", {
          count: Math.round(job.values),
          defaultValue_one: "{{count, number}} value to calculate",
          defaultValue_other: "{{count, number}} values to calculate",
        })}
      </span>
      {job.rounds !== null && (
        <span className={CHIP}>
          {t("panel.validation.runs_itself", {
            count: job.rounds,
            defaultValue_one: "Runs by itself up to {{count, number}} round with this data",
            defaultValue_other: "Runs by itself up to {{count, number}} rounds with this data",
          })}
        </span>
      )}
    </p>
  );
}

export function ValidationFoldMap(props: ValidationFoldMapProps) {
  const { t } = useTranslation();
  const { job = null, waits = false, results = [], onAddInner } = props;
  const map = props.map !== null && props.map.rows.length > 0 ? props.map : null;
  const plan = map === null ? props.plan : undefined;
  const isEmpty = map === null && plan === undefined && results.length === 0;
  if (isEmpty && job === null && !waits && onAddInner === undefined) return null;
  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      {onAddInner !== undefined && (
        <div
          role="status"
          className="border-state-warning flex flex-wrap items-center gap-2 rounded-md border py-1 pr-1 pl-2 text-xs"
        >
          <TriangleAlert aria-hidden size={16} className="text-state-warning shrink-0" />
          <p className="m-0 min-w-0 flex-1 basis-48">
            {props.testSetChooses === true
              ? t("panel.validation.test_set_chooses", {
                  defaultValue: "Test set cannot choose — add folds inside.",
                })
              : t("panel.validation.same_folds")}
          </p>
          <Button className="px-2 text-xs" onClick={onAddInner}>
            <Plus aria-hidden size={14} />
            {t("panel.validation.add_inner", { defaultValue: "Add inner" })}
          </Button>
        </div>
      )}
      {waits && (
        <p role="status" className="text-muted-foreground m-0 text-xs">
          {t("panel.validation.waits")}
        </p>
      )}
      {job !== null && <JobSummary job={job} />}
      {map !== null && <FoldMatrix map={map} />}
      {plan !== undefined && <Plan plan={plan} />}
      {results.length > 0 && (
        <Results
          results={results}
          yUnit={props.yUnit}
          agreement={props.agreement}
          onUse={props.onUse}
        />
      )}
    </div>
  );
}
