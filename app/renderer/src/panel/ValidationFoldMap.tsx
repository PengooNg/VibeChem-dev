// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/ValidationFoldMap.tsx — the Validation node in the Block panel: which
// samples each fold learns from and is judged on, how the folds are made, and which combination won
// (plan_phase7.md §6.3, §6.7).
//
// Presentational. Folds, fit counts, limits and errors are the engine's (UI_GUIDE.md §0 C16).
import { TriangleAlert, Trophy } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";
import { formatMetric } from "@/viewers/format";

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

/** How a test set can be drawn, each with the block that does it. */
const TEST_METHODS = {
  random: "blocks.split.random.title",
  by_group: "blocks.split.by_group.title",
  from_column: "blocks.split.by_column.title",
  kennard_stone: "blocks.split.kennard_stone.title",
  spxy: "blocks.split.spxy.title",
  duplex: "blocks.split.duplex.title",
} as const;
export type TestMethod = keyof typeof TEST_METHODS;

/** The fold tests of `validate.validation`; `from_column` has no block of its own. */
const FOLD_SCHEMES = {
  kfold: "blocks.validate.kfold.title",
  venetian: "blocks.validate.venetian_blinds.title",
  contiguous: "blocks.validate.contiguous_blocks.title",
  loo: "blocks.validate.loo.title",
  repeated_kfold: "blocks.validate.repeated_kfold.title",
  group_kfold: "blocks.validate.group_kfold.title",
  monte_carlo: "blocks.validate.monte_carlo.title",
  from_column: null,
} as const;
export type FoldScheme = keyof typeof FOLD_SCHEMES;

export interface TestSetChoice {
  method: TestMethod;
  /** Share of the samples held out, 0–1; a column says it itself. */
  share: number;
  /** For `from_column`. */
  column: string;
}

export interface FoldChoice {
  scheme: FoldScheme;
  /** For `from_column`. */
  column: string;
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

export interface ValidationFoldMapProps {
  /** `null` without data. */
  map: FoldMapData | null;
  /** Models fitted by one run. */
  fits: number | null;
  /** Rounds that still run by themselves with this data, and whether this setting is over that. */
  autoRun?: { limit: number; waits: boolean };
  /** Metadata columns to choose from. */
  columns?: readonly string[];
  /** Left out: the node has no test set, or no folds. */
  testSet?: TestSetChoice;
  onTestSetChange?: (choice: TestSetChoice) => void;
  folds?: FoldChoice;
  onFoldsChange?: (choice: FoldChoice) => void;
  results?: readonly CombinationResult[];
  yUnit?: string;
  /** In how many outer folds the winner was chosen. */
  agreement?: { chosen: number; folds: number };
  onUse?: (combinationId: string) => void;
  /** The only folds both choose in a group and judge the choice: offers inner ones. */
  onAddInner?: () => void;
}

const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 outline-none";
const FIELD = `bg-surface text-foreground h-8 min-w-0 cursor-pointer rounded-md border px-2 text-xs ${FOCUS}`;

// ---- Fold map ----

/** More folds than this are counted below the map, more samples are drawn one in several. */
const MAX_FOLDS = 20;
const MAX_COLUMNS = 1000;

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

function FoldMatrix({ map }: { map: FoldMapData }) {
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
    <figure className="m-0 flex flex-col gap-1.5">
      <div className="flex gap-2">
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
          aria-label={t("panel.validation.map_label", {
            folds: map.folds.length,
            samples: rows.length,
            test: test.length,
            defaultValue:
              "Fold map: {{folds, number}} folds down, {{samples, number}} samples across, {{test, number}} of them in the test set",
          })}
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
      <figcaption className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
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
        <span className="tabular-nums">
          {t("panel.validation.samples", {
            count: rows.length,
            defaultValue_one: "{{count, number}} sample across",
            defaultValue_other: "{{count, number}} samples across",
          })}
        </span>
        {every > 1 && (
          <span className="tabular-nums">
            {t("panel.validation.sampled", {
              every,
              defaultValue: "1 in {{every, number}} drawn",
            })}
          </span>
        )}
        {more > 0 && (
          <span className="tabular-nums">
            {t("panel.validation.more_folds", {
              count: more,
              defaultValue_one: "{{count, number}} more fold",
              defaultValue_other: "{{count, number}} more folds",
            })}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

// ---- Settings ----

function Labelled(props: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs">
        {props.label}
      </label>
      {props.children(id)}
    </div>
  );
}

function Select<T extends string>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <Labelled label={props.label}>
      {(id) => (
        <select
          id={id}
          className={FIELD}
          value={props.value}
          onChange={(event) => {
            const picked = props.options.find(([value]) => value === event.target.value);
            if (picked !== undefined) props.onChange(picked[0]);
          }}
        >
          {props.options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Labelled>
  );
}

function ColumnSelect(props: {
  columns: readonly string[];
  value: string;
  onChange: (column: string) => void;
}) {
  const { t } = useTranslation();
  const none = t("panel.validation.choose_column", { defaultValue: "Choose a column" });
  // A column the data no longer has stays visible instead of looking like another one.
  const names = [...new Set([props.value, ...props.columns])].filter((name) => name !== "");
  return (
    <Select
      label={t("panel.validation.column", { defaultValue: "Column" })}
      value={props.value}
      options={[["", none], ...names.map((name) => [name, name] as const)]}
      onChange={props.onChange}
    />
  );
}

/** Moves freely; the new share counts when the slider is let go. */
function ShareSlider({ share, onChange }: { share: number; onChange: (share: number) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<number | null>(null);
  const percent = draft ?? Math.round(share * 100);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft !== Math.round(share * 100)) onChange(draft / 100);
  };
  return (
    <Labelled label={t("panel.validation.share", { defaultValue: "Share held out" })}>
      {(id) => (
        <span className="flex h-8 items-center gap-2">
          <input
            id={id}
            type="range"
            min={5}
            max={50}
            step={5}
            value={percent}
            aria-valuetext={`${String(percent)} %`}
            onChange={(event) => {
              setDraft(Number(event.target.value));
            }}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
            className={cn("accent-primary h-8 min-w-0 flex-1 cursor-pointer", FOCUS)}
          />
          <output htmlFor={id} className="w-[5ch] text-right font-mono text-xs tabular-nums">
            {`${String(percent)}\u2009%`}
          </output>
        </span>
      )}
    </Labelled>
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

export function ValidationFoldMap(props: ValidationFoldMapProps) {
  const { t } = useTranslation();
  const { map, fits, autoRun, testSet, folds, results, columns = [] } = props;
  const { onTestSetChange, onFoldsChange, onAddInner } = props;
  const fromColumn = t("panel.validation.from_column", { defaultValue: "From a column" });
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm">
      {onAddInner !== undefined && (
        <div
          role="status"
          className="border-state-warning flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs"
        >
          <TriangleAlert aria-hidden size={16} className="text-state-warning shrink-0" />
          <p className="m-0 min-w-0 flex-1 basis-48">
            {t("panel.validation.same_folds", {
              defaultValue:
                "The same folds choose and judge, so the error looks slightly too good. Add folds inside.",
            })}
          </p>
          <Button onClick={onAddInner}>
            {t("panel.validation.add_inner", { defaultValue: "Add inner 5-fold" })}
          </Button>
        </div>
      )}

      {map === null || map.rows.length === 0 ? (
        <p className="text-muted-foreground m-0 text-xs">
          {t("panel.validation.no_data", { defaultValue: "Connect data to see the folds." })}
        </p>
      ) : (
        <FoldMatrix map={map} />
      )}

      {(fits !== null || autoRun !== undefined) && (
        <p className="text-muted-foreground m-0 flex flex-wrap gap-x-2 text-xs tabular-nums">
          {fits !== null && (
            <span className="text-foreground font-medium">
              {t("panel.validation.fits", {
                count: fits,
                defaultValue_one: "{{count, number}} fit in total",
                defaultValue_other: "{{count, number}} fits in total",
              })}
            </span>
          )}
          {autoRun !== undefined && (
            <span>
              {autoRun.waits
                ? t("panel.validation.waits", { defaultValue: "Will wait for Run." })
                : t("panel.validation.runs_itself", {
                    count: autoRun.limit,
                    defaultValue_one:
                      "Runs by itself up to {{count, number}} round with this data.",
                    defaultValue_other:
                      "Runs by itself up to {{count, number}} rounds with this data.",
                  })}
            </span>
          )}
        </p>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
        {testSet !== undefined && onTestSetChange !== undefined && (
          <>
            <Select
              label={t("panel.validation.test_method", { defaultValue: "Test set" })}
              value={testSet.method}
              options={(Object.keys(TEST_METHODS) as TestMethod[]).map((method) => [
                method,
                method === "from_column" ? fromColumn : t(TEST_METHODS[method]),
              ])}
              onChange={(method) => {
                onTestSetChange({ ...testSet, method });
              }}
            />
            {testSet.method === "from_column" ? (
              <ColumnSelect
                columns={columns}
                value={testSet.column}
                onChange={(column) => {
                  onTestSetChange({ ...testSet, column });
                }}
              />
            ) : (
              <ShareSlider
                share={testSet.share}
                onChange={(share) => {
                  onTestSetChange({ ...testSet, share });
                }}
              />
            )}
          </>
        )}
        {folds !== undefined && onFoldsChange !== undefined && (
          <>
            <Select
              label={t("panel.validation.scheme", { defaultValue: "Folds" })}
              value={folds.scheme}
              options={(Object.keys(FOLD_SCHEMES) as FoldScheme[]).map((scheme) => {
                const title = FOLD_SCHEMES[scheme];
                return [scheme, title === null ? fromColumn : t(title)];
              })}
              onChange={(scheme) => {
                onFoldsChange({ ...folds, scheme });
              }}
            />
            {folds.scheme === "from_column" && (
              <ColumnSelect
                columns={columns}
                value={folds.column}
                onChange={(column) => {
                  onFoldsChange({ ...folds, column });
                }}
              />
            )}
          </>
        )}
      </div>

      {results !== undefined && results.length > 0 && (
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
