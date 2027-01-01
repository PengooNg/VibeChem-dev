// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/CompareModelsView.tsx — the Compare models view (plan_phase7.md §9): per set
// of folds, one table of models with fold errors, the p-value against the best and a verdict.
import { ArrowDown, ArrowUp, Copy, Download, Eye, EyeOff, Repeat } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppPrefs } from "@/settings/appSettings";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { usePersistentViewState } from "@/state/viewState";
import { Button } from "@/ui/Button";
import { copyText, formatNumber, toTsv, withComma } from "@/viewers/format";
import { PlotViewer } from "@/viewers/PlotViewer";
import { LEDGER_ROW } from "@/viewers/TableViewer";

import {
  bestRow,
  type ColumnId,
  columnDecimals,
  computeComparisonVerdict,
  EXTRA_COLUMNS,
  fixed,
  MANY_MODELS,
  type ModelRow,
  REPEATS,
  sortRows,
  toCsv,
  type ValidationGroup,
} from "./compareModels";

const COPIED_MS = 2000;
const LINK =
  "hover:text-primary focus-visible:outline-focus flex min-h-8 cursor-pointer items-center gap-1 text-left focus-visible:outline-2 focus-visible:-outline-offset-2";
const NOTE = "bg-surface-2 flex flex-wrap items-center gap-2 rounded-md p-2 text-xs";
/** Models listed at first; "Show more" adds as many. */
const PAGE = 10;
const HEAD =
  "bg-surface-2 sticky top-0 z-[2] h-[34px] border-b px-2 font-semibold whitespace-nowrap";
const CELL = "px-2 py-[5px]";
const NUMBER = `${CELL} font-numbers text-right text-[13px] tabular-nums`;
/** A row with its plot box ticked is a selected row. */
const ROW = `${LEDGER_ROW} has-checked:bg-selected! cursor-pointer`;
/**
 * The best model stays under the header while the others scroll. The cells, not the row, stick and
 * carry the lines: a table with separate borders draws none on a `tr`.
 */
const BEST_ROW =
  "cursor-pointer font-semibold [&>*]:sticky [&>*]:top-[34px] [&>*]:z-[1] [&>*]:border-y [&>*]:border-primary [&>*]:bg-[color-mix(in_srgb,var(--selected)_45%,var(--surface))] [&:hover>*]:bg-hover [&:has(:checked)>*]:bg-selected!";

const LABEL: Record<Exclude<ColumnId, "name" | "mainError">, string> = {
  pValue: "p-value",
  rmsep: "RMSEP",
  r2: "R² (CV)",
  nComponents: "LVs or components",
  bias: "Bias (CV)",
  slope: "Slope (CV)",
  rpd: "RPD (CV)",
  permP: "p-value, permutation test",
  runtimeS: "Run time (s)",
};

/** One dot per fold and a line at the total, on the scale all rows of the table share. */
function FoldErrorStrip({
  errors,
  total,
  max,
  label,
}: {
  errors: readonly number[];
  total: number | null;
  max: number;
  label: string;
}) {
  if (errors.length === 0) return <span className="text-muted-foreground">–</span>;
  const x = (value: number) => 3 + (max > 0 ? (value / max) * 90 : 0);
  return (
    <svg role="img" aria-label={label} viewBox="0 0 96 16" className="h-4 w-24 shrink-0">
      <line x1="3" x2="93" y1="8" y2="8" stroke="var(--border)" />
      {errors.map((value, i) => (
        <circle key={i} cx={x(value)} cy="8" r="2.5" fill="var(--muted-foreground)" opacity="0.6" />
      ))}
      {total !== null && (
        <line
          data-total
          x1={x(total)}
          x2={x(total)}
          y1="1"
          y2="15"
          stroke="var(--primary)"
          strokeWidth="2"
        />
      )}
    </svg>
  );
}

/** The total on the error scale of the fold dots. */
const totalError = (row: ModelRow) =>
  row.mainError === null || row.taskType === "regression" ? row.mainError : 1 - row.mainError;

function ModelTable({
  rows,
  caption,
  several,
  onSelectNode,
}: {
  rows: readonly ModelRow[];
  caption: string;
  /** There are other tables, so this one needs its caption on screen. */
  several: boolean;
  onSelectNode: (nodeId: string) => void;
}) {
  const { t } = useTranslation();
  const classes = rows[0]?.taskType === "classification";
  const [sort, setSort] = useState<{ column: ColumnId; descending: boolean } | null>(null);
  const [extra, setExtra] = useState<readonly ColumnId[]>([]);
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const [checked, setChecked] = useState<readonly string[]>([]);
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  /** A number as the user reads it; the copy keeps the point. */
  const shown = (value: string) => (comma ? withComma(value) : value).replace("-", "−");

  const { column, descending } = sort ?? { column: "mainError" as const, descending: classes };
  const visible = sortRows(
    rows.filter((row) => !hidden.includes(row.key)),
    column,
    descending,
  );
  const best = bestRow(rows);
  const max = Math.max(0, ...rows.flatMap((row) => [...row.foldErrors, totalError(row) ?? 0]));
  const offered = EXTRA_COLUMNS.filter((id) => rows.some((row) => row[id] !== null));
  const columns: ColumnId[] = [
    "mainError",
    "pValue",
    ...offered.filter((id) => extra.includes(id)),
  ];
  const unit = rows[0]?.yUnit;
  const label = (id: ColumnId) => {
    if (id === "name") return t("right_drawer.compare.model", { defaultValue: "Model" });
    if (id !== "mainError") {
      return t(`right_drawer.compare.column.${id}`, { defaultValue: LABEL[id] });
    }
    if (classes) {
      return t("right_drawer.compare.column.accuracy", { defaultValue: "Accuracy (CV)" });
    }
    const name = t("right_drawer.compare.column.rmsecv", { defaultValue: "RMSECV" });
    return unit ? `${name} (${unit})` : name;
  };
  const decimals = new Map(
    columns.map((id) => [
      id,
      columnDecimals(
        id,
        rows.map((row) => row[id] as number | null),
      ),
    ]),
  );
  const text = (row: ModelRow, id: ColumnId) =>
    fixed(row[id] as number | null, decimals.get(id) ?? 3);

  /** The rows on screen, for a spreadsheet. */
  const exported = () => ({
    head: [
      label("name"),
      t("right_drawer.compare.steps", { defaultValue: "Steps" }),
      ...columns.map(label),
    ],
    body: visible.map((row) => [
      row.name,
      row.upstreamSteps.join(" → "),
      ...columns.map((id) => text(row, id)),
    ]),
  });
  const copy = () => {
    const { head, body } = exported();
    const ok = copyText(
      toTsv(
        head.map((name, i) => ({ id: String(i), label: name })),
        body,
      ),
    );
    setCopied(ok ? "done" : "failed");
    window.setTimeout(() => {
      setCopied(null);
    }, COPIED_MS);
  };
  const download = async () => {
    const { head, body } = exported();
    const csv = toCsv([head, ...body]);
    const title = t("right_drawer.compare.export_csv", { defaultValue: "Save as CSV" });
    const bridge = window.vibechem;
    if (bridge?.saveFile !== undefined) {
      try {
        const target = await bridge.saveFile(title, "model_comparison.csv", "csv");
        if (target === null) return;
        const writer = (
          bridge as typeof bridge & {
            writeFile?: (path: string, data: string) => Promise<void>;
          }
        ).writeFile;
        if (writer !== undefined) await writer(target, csv);
      } catch (error) {
        console.error("[compare] CSV export failed", error);
      }
      return;
    }
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "model_comparison.csv";
    link.click();
    // Electron reads the blob after the click returns.
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };

  const header = (id: ColumnId) => {
    const active = column === id;
    return (
      <th
        key={id}
        scope="col"
        aria-sort={!active ? undefined : descending ? "descending" : "ascending"}
        className={`${HEAD} ${id === "name" ? "text-left" : "text-right"}`}
      >
        <button
          type="button"
          title={id === "pValue" ? t("right_drawer.compare.p_value_hint") : undefined}
          onClick={() => {
            setSort({ column: id, descending: active && !descending });
          }}
          // Reversed for numbers: the arrow sits left, the title ends above the digits.
          className={id === "name" ? LINK : `${LINK} w-full flex-row-reverse`}
        >
          {label(id)}
          {/* The arrow keeps its room, so sorting never moves a column. */}
          <span aria-hidden className="size-3 shrink-0">
            {active && (descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
          </span>
        </button>
      </th>
    );
  };
  const toggle = <T,>(list: readonly T[], item: T) =>
    list.includes(item) ? list.filter((other) => other !== item) : [...list, item];

  const overlay = visible.filter((row) => checked.includes(row.key) && row.points.length > 0);
  const verdict = computeComparisonVerdict(rows, t);
  const axis = (key: "measured" | "predicted") => {
    const name = t(`plots.validation.${key}`);
    return unit ? `${name} (${unit})` : name;
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {several && <h4 className="text-foreground text-xs font-semibold">{caption}</h4>}
      {verdict !== null && <p className="text-foreground text-sm font-medium">{verdict}</p>}
      {/* Focusable, so the keyboard can scroll it (WCAG 2.1.1). */}
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        // The scroll padding keeps a focused row clear of the header and the pinned row.
        className="focus-visible:outline-focus max-h-[45vh] scroll-pt-20 overflow-auto rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              {header("name")}
              {header("mainError")}
              <th
                scope="col"
                title={t("right_drawer.compare.fold_errors_hint")}
                className={`${HEAD} text-left`}
              >
                {t("right_drawer.compare.fold_errors", { defaultValue: "Error per fold" })}
              </th>
              {columns.slice(1).map(header)}
              <th scope="col" className={HEAD}>
                <span className="sr-only">
                  {t("right_drawer.compare.actions", { defaultValue: "Actions" })}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, limit).map((row) => (
              <tr
                key={row.key}
                data-best={row === best || undefined}
                onClick={(event) => {
                  if ((event.target as Element).closest("button, input, label") === null) {
                    onSelectNode(row.nodeId);
                  }
                }}
                className={row === best ? BEST_ROW : ROW}
              >
                <th scope="row" className={`${CELL} text-left font-normal`}>
                  <div className="flex items-center gap-1">
                    {row.points.length > 0 ? (
                      <label
                        title={t("right_drawer.compare.overlay_hint")}
                        className="flex size-8 shrink-0 cursor-pointer items-center justify-center"
                      >
                        <input
                          type="checkbox"
                          checked={checked.includes(row.key)}
                          onChange={() => {
                            setChecked(toggle(checked, row.key));
                          }}
                          aria-label={t("right_drawer.compare.overlay_row", {
                            defaultValue: "Plot {{name}}",
                            name: row.name,
                          })}
                        />
                      </label>
                    ) : (
                      visible.some((r) => r.points.length > 0) && (
                        <span aria-hidden className="size-8 shrink-0" />
                      )
                    )}
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectNode(row.nodeId);
                        }}
                        className={`${LINK} ${row === best ? "font-semibold" : ""}`}
                      >
                        {row.name}
                      </button>
                      {row.upstreamSteps.length > 0 && (
                        <span
                          title={row.upstreamSteps.join(" → ")}
                          className="text-muted-foreground block max-w-[24ch] truncate font-normal"
                        >
                          {row.upstreamSteps.join(" → ")}
                        </span>
                      )}
                    </div>
                  </div>
                </th>
                <td className={NUMBER}>{shown(text(row, "mainError")) || "–"}</td>
                <td className={CELL}>
                  <FoldErrorStrip
                    errors={row.foldErrors}
                    total={totalError(row)}
                    max={max}
                    label={
                      row.foldErrors.length > 0
                        ? t("right_drawer.compare.strip", {
                            defaultValue: "{{n}} fold errors, {{low}} to {{high}}",
                            n: row.foldErrors.length,
                            low: formatNumber(Math.min(...row.foldErrors), 3, comma),
                            high: formatNumber(Math.max(...row.foldErrors), 3, comma),
                          })
                        : ""
                    }
                  />
                  {row.repeatErrors.length > 1 && (
                    <span className="text-muted-foreground block font-normal whitespace-nowrap tabular-nums">
                      {t("right_drawer.compare.spread", {
                        defaultValue: "{{n}} repeats: {{low}} to {{high}}",
                        n: row.repeatErrors.length,
                        low: formatNumber(Math.min(...row.repeatErrors), 3, comma),
                        high: formatNumber(Math.max(...row.repeatErrors), 3, comma),
                      })}
                    </span>
                  )}
                </td>
                {columns.slice(1).map((id) => (
                  <td key={id} className={NUMBER}>
                    {id === "pValue" && row === best && rows.length > 1 ? (
                      <span className="bg-primary text-primary-foreground inline-block rounded-full px-1.5 font-sans text-[11px] font-semibold">
                        {t("right_drawer.compare.best")}
                      </span>
                    ) : (
                      shown(text(row, id)) || "–"
                    )}
                  </td>
                ))}
                <td className={CELL}>
                  <button
                    type="button"
                    aria-label={t("right_drawer.compare.hide", {
                      defaultValue: "Hide {{name}}",
                      name: row.name,
                    })}
                    onClick={() => {
                      setHidden([...hidden, row.key]);
                    }}
                    className="text-muted-foreground hover:text-foreground focus-visible:outline-focus flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2"
                  >
                    <EyeOff aria-hidden size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {visible.length > limit && (
          <Button
            className="px-2 text-xs"
            onClick={() => {
              setLimit((n) => n + PAGE);
            }}
          >
            {t("viewers.table.more", { n: Math.min(PAGE, visible.length - limit) })}
          </Button>
        )}
        {hidden.length > 0 && (
          <Button
            className="px-2 text-xs"
            onClick={() => {
              setHidden([]);
            }}
          >
            <Eye aria-hidden size={14} />
            {t("right_drawer.compare.show_hidden", {
              defaultValue: "Show hidden ({{n}})",
              n: hidden.length,
            })}
          </Button>
        )}
        <Button className="px-2 text-xs" onClick={copy}>
          <Copy aria-hidden size={14} />
          {t("right_drawer.compare.copy_tsv", { defaultValue: "Copy table" })}
        </Button>
        <Button
          className="px-2 text-xs"
          onClick={() => {
            void download();
          }}
        >
          <Download aria-hidden size={14} />
          {t("right_drawer.compare.export_csv", { defaultValue: "Save as CSV" })}
        </Button>
        <span role="status" className="text-muted-foreground text-xs">
          {copied === "done"
            ? t("viewers.table.copied", { defaultValue: "Copied" })
            : copied === "failed"
              ? t("viewers.table.copy_failed", { defaultValue: "Could not copy" })
              : ""}
        </span>
      </div>
      {offered.length > 0 && (
        <details className="text-xs">
          <summary className="focus-visible:outline-focus min-h-8 cursor-pointer content-center focus-visible:outline-2">
            {t("right_drawer.compare.more_columns", { defaultValue: "More columns" })}
          </summary>
          <div className="flex flex-wrap gap-x-3">
            {offered.map((id) => (
              <label key={id} className="flex min-h-8 cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={extra.includes(id)}
                  onChange={() => {
                    setExtra(toggle(extra, id));
                  }}
                />
                {label(id)}
              </label>
            ))}
          </div>
        </details>
      )}
      {overlay.length > 0 && (
        <PlotViewer
          data={{
            plot: "scatter",
            title: t("right_drawer.compare.overlay_title", {
              defaultValue: "Predicted against measured",
            }),
            xLabel: axis("measured"),
            yLabel: axis("predicted"),
            reference: "identity",
            points: overlay.flatMap((row) =>
              row.points.map((point) => ({ ...point, group: row.name })),
            ),
          }}
        />
      )}
    </div>
  );
}

export interface CompareModelsViewProps {
  groups: readonly ValidationGroup[];
  loading?: boolean;
  error?: string | null;
  outdated?: boolean;
  partial?: boolean;
  onSelectNode: (nodeId: string) => void;
  onDuplicateModel: (nodeId: string) => void;
  onWireIntoOne: () => void;
  /** Without it for a group, its folds cannot be repeated from here. */
  repeatFor: (validationNodeIds: readonly string[]) => (() => void) | null;
}

export function CompareModelsView({
  groups,
  loading = false,
  error = null,
  outdated = false,
  partial = false,
  onSelectNode,
  onDuplicateModel,
  onWireIntoOne,
  repeatFor,
}: CompareModelsViewProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const [{ activeGroup }, setViewState] = usePersistentViewState(
    projectId === undefined ? undefined : `compare:${pipelineId ?? "default"}`,
    { activeGroup: null as string | null },
  );
  const shown = groups.find((group) => group.id === activeGroup) ?? groups[0];
  const groupTitle = (group: ValidationGroup, index: number) =>
    group.name ??
    t("right_drawer.compare.group", {
      defaultValue: "Same folds, group {{n}}",
      n: index + 1,
    });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {error}
        </p>
      )}
      {loading && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("viewers.loading", { defaultValue: "Loading the result…" })}
        </p>
      )}
      {outdated && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("viewers.outdated", {
            defaultValue: "These results may be out of date. Run the pipeline to update them.",
          })}
        </p>
      )}
      {groups.length === 0 && (
        <p className="text-muted-foreground text-xs">
          {t("right_drawer.compare.empty", {
            defaultValue: "Wire models into a Validation node to compare them.",
          })}
        </p>
      )}
      {partial && (
        <p className={NOTE}>
          {t("right_drawer.compare.partial", {
            defaultValue:
              "This version shows the numbers of only one model of a Validation node with several models.",
          })}
        </p>
      )}
      {groups.length > 1 && (
        <div
          role="group"
          aria-label={t("right_drawer.compare.choose_group", { defaultValue: "Validation node" })}
          className="bg-surface-2 flex flex-wrap gap-0.5 self-start rounded-md p-0.5"
        >
          {groups.map((group, index) => {
            const active = group.id === shown?.id;
            const base = groupTitle(group, index);
            const repeated = groups.filter((other, i) => groupTitle(other, i) === base).length > 1;
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setViewState({ activeGroup: group.id });
                }}
                className={`focus-visible:outline-focus min-h-8 cursor-pointer rounded-sm px-2.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  active
                    ? "bg-surface text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {repeated ? `${base} ${String(index + 1)}` : base}
              </button>
            );
          })}
        </div>
      )}
      {groups.length > 1 && (
        <div className={NOTE}>
          <p>
            {t("right_drawer.compare.different_folds", {
              defaultValue: "Different folds, not comparable",
            })}
          </p>
          <Button className="text-xs" onClick={onWireIntoOne}>
            {t("right_drawer.compare.wire_one", { defaultValue: "Wire into one Validation" })}
          </Button>
        </div>
      )}
      {shown !== undefined &&
        (() => {
          const group = shown;
          const index = groups.indexOf(group);
          const only = group.rows.length === 1 ? group.rows[0] : undefined;
          const repeat = repeatFor([...new Set(group.rows.map((row) => row.validationNodeId))]);
          const ran = group.rows.some((row) => row.mainError !== null);
          const tables = [...new Set(group.rows.map((row) => `${row.taskType}|${row.yColumn}`))];
          const title = groupTitle(group, index);
          return (
            <section key={group.id} aria-label={title} className="flex min-w-0 flex-col gap-2">
              {!ran && (
                <p className="text-muted-foreground text-xs">
                  {t("right_drawer.compare.not_run", {
                    defaultValue: "Run the pipeline to compare these models.",
                  })}
                </p>
              )}
              {only !== undefined && (
                <div className={NOTE}>
                  <p>
                    {t("right_drawer.compare.one_model", {
                      defaultValue: "Duplicate this model to compare",
                    })}
                  </p>
                  <Button
                    className="text-xs"
                    onClick={() => {
                      onDuplicateModel(only.nodeId);
                    }}
                  >
                    {t("right_drawer.compare.duplicate", { defaultValue: "Duplicate model" })}
                  </Button>
                </div>
              )}
              {group.rows.length > MANY_MODELS && !group.rows.some((row) => row.hasTestSet) && (
                <p className={NOTE}>
                  {t("right_drawer.compare.confirm_test_set", {
                    defaultValue: "Confirm the winner on a test set.",
                  })}
                </p>
              )}
              {tables.map((key) => {
                const rows = group.rows.filter((row) => `${row.taskType}|${row.yColumn}` === key);
                const kind =
                  rows[0]?.taskType === "classification"
                    ? t("right_drawer.compare.classification", { defaultValue: "Classification" })
                    : t("right_drawer.compare.regression", { defaultValue: "Regression" });
                const y = rows[0]?.yColumn;
                return (
                  <ModelTable
                    key={key}
                    rows={rows}
                    caption={tables.length > 1 && y ? `${kind}: ${y}` : kind}
                    several={tables.length > 1}
                    onSelectNode={onSelectNode}
                  />
                );
              })}
              {ran && (
                <Button
                  className="self-start text-xs"
                  disabled={repeat === null}
                  title={
                    repeat === null
                      ? t("right_drawer.compare.repeat_unavailable", {
                          defaultValue: "Use a Repeated k-fold node to repeat these folds.",
                        })
                      : t("right_drawer.compare.repeat_hint")
                  }
                  onClick={() => {
                    repeat?.();
                  }}
                >
                  <Repeat aria-hidden size={14} />
                  {t("right_drawer.compare.repeat", {
                    defaultValue: "Repeat {{n}} times",
                    n: REPEATS,
                  })}
                </Button>
              )}
            </section>
          );
        })()}
    </div>
  );
}
