// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/TableViewer.tsx — any table result: search, sort by a column, copy for a
// spreadsheet. Only part of a big table is in the page; search, sort and copy use every row given.
import { ArrowDown, ArrowUp, Check, Copy, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppPrefs } from "@/settings/appSettings";
import { Button } from "@/ui/Button";

import { copyText, formatNumber, isMissing, toTsv, withComma } from "./format";
import type { TableCell, TableData } from "./types";

/** Rows added to the page at a time. */
const PAGE = 100;
/** A table of up to this many rows is seen at a glance and needs no search. */
const SHORT = 10;
/** Columns shown; the copy holds all of them. */
const MAX_COLUMNS = 40;
/** How long the copy button says what happened, ms. */
const COPIED_MS = 2000;
/** Bars of the small histogram of a number column. */
const BINS = 12;
/**
 * A row of the striped ledger, for the result tables and number lists. Hover and selection are
 * `!important`: the night stripe is more specific and would hide them.
 */
export const LEDGER_ROW =
  "even:bg-surface-2/60 dark:even:bg-[#1d1d21] hover:bg-hover! aria-selected:bg-selected!";

type Sort = { column: number; descending: boolean } | null;

function cellText(cell: TableCell | undefined, digits: number, comma: boolean): string {
  if (cell === undefined || isMissing(cell)) return "–";
  return typeof cell === "number" ? formatNumber(cell, digits, comma) : String(cell);
}

/** Numbers by value, text in natural order; a missing value stays last in both directions. */
function compare(a: TableCell | undefined, b: TableCell | undefined, descending: boolean): number {
  const missing = Number(isMissing(a)) - Number(isMissing(b));
  if (missing !== 0 || isMissing(a)) return missing;
  const order =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true });
  return descending ? -order : order;
}

/** The finite numbers of a column in equal bins; `null` when they have no spread to show. */
function histogramOf(rows: TableData["rows"], column: number) {
  const values: number[] = [];
  let [min, max] = [Infinity, -Infinity];
  for (const row of rows) {
    const value = row[column];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    values.push(value);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const span = max - min;
  // Empty, constant, or so wide that the width itself overflows.
  if (!(span > 0) || !Number.isFinite(span)) return null;
  const counts = new Array<number>(BINS).fill(0);
  for (const value of values) {
    const bin = Math.min(BINS - 1, Math.floor(((value - min) / span) * BINS));
    counts[bin] = (counts[bin] ?? 0) + 1;
  }
  return { counts, n: values.length, min, max };
}

function Spark({
  name,
  histogram: { counts, n, min, max },
}: {
  name: string;
  histogram: NonNullable<ReturnType<typeof histogramOf>>;
}) {
  const { t } = useTranslation();
  const { sig_figs, decimal_sign } = useAppPrefs();
  const number = (value: number) => formatNumber(value, sig_figs, decimal_sign === "comma");
  const top = Math.max(...counts);
  const label = t("viewers.plot.histogram_summary", {
    defaultValue: "Histogram of {{x}}: {{n}} values from {{from}} to {{to}}.",
    x: name,
    n: number(n),
    from: number(min),
    to: number(max),
  });
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(BINS)} 1`}
      preserveAspectRatio="none"
      className="fill-muted-foreground block h-5 w-full px-2 pb-1"
    >
      <title>{label}</title>
      {counts.map((count, i) => (
        <rect key={i} x={i + 0.1} width={0.8} y={1 - count / top} height={count / top} />
      ))}
    </svg>
  );
}

export function TableViewer({ data }: { data: TableData }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(null);
  const [limit, setLimit] = useState(PAGE);
  const [copy, setCopy] = useState<"done" | "failed" | null>(null);
  // What is shown follows the number preferences; the copy keeps full precision and points.
  const { sig_figs, decimal_sign } = useAppPrefs();
  const comma = decimal_sign === "comma";
  const query = useDeferredValue(search).trim().toLowerCase();
  const columns = data.columns.slice(0, MAX_COLUMNS);
  /** The header of a number column sits right, like its values. */
  const numeric = useMemo(
    () =>
      data.columns
        .slice(0, MAX_COLUMNS)
        .map((_, i) => typeof data.rows.find((row) => !isMissing(row[i]))?.[i] === "number"),
    [data],
  );

  const histograms = useMemo(
    () =>
      data.columns
        .slice(0, MAX_COLUMNS)
        .map((column, i) => (column.histogram === true ? histogramOf(data.rows, i) : null)),
    [data],
  );

  const rows = useMemo(() => {
    const found =
      query === ""
        ? data.rows
        : data.rows.filter((row) =>
            row
              .slice(0, MAX_COLUMNS)
              .some(
                (cell) =>
                  !isMissing(cell) &&
                  (String(cell).toLowerCase().includes(query) ||
                    cellText(cell, sig_figs, comma).includes(query)),
              ),
          );
    return sort === null
      ? found
      : [...found].sort((a, b) => compare(a[sort.column], b[sort.column], sort.descending));
  }, [data.rows, query, sort, sig_figs, comma]);

  useEffect(() => {
    if (copy === null) return;
    const timer = window.setTimeout(() => {
      setCopy(null);
    }, COPIED_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copy]);

  const total = data.rows.length;
  const count = (n: number) => formatNumber(n, sig_figs, comma);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {(total > SHORT || search.trim() !== "") && (
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setLimit(PAGE);
            }}
            aria-label={t("viewers.table.search", { defaultValue: "Search the table" })}
            placeholder={t("viewers.table.search", { defaultValue: "Search the table" })}
            className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 min-w-24 flex-1 rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          />
        )}
        <span
          role="status"
          className="text-muted-foreground text-xs whitespace-nowrap tabular-nums"
        >
          {query === "" || rows.length === total
            ? ""
            : t("viewers.table.rows_filtered", {
                defaultValue: "Rows: {{shown}} of {{n}}",
                shown: count(rows.length),
                n: count(total),
              })}
        </span>
        <Button
          className="px-2 text-xs"
          title={t("viewers.table.copy_hint", {
            defaultValue: "Copy these rows for a spreadsheet",
          })}
          onClick={() => {
            setCopy(copyText(toTsv(data.columns, rows)) ? "done" : "failed");
          }}
        >
          {copy === "done" ? (
            <Check aria-hidden size={14} />
          ) : copy === "failed" ? (
            <X aria-hidden size={14} />
          ) : (
            <Copy aria-hidden size={14} />
          )}
          <span aria-live="polite">
            {copy === "done"
              ? t("viewers.table.copied", { defaultValue: "Copied" })
              : copy === "failed"
                ? t("viewers.table.copy_failed", { defaultValue: "Could not copy" })
                : t("viewers.table.copy", { defaultValue: "Copy" })}
          </span>
        </Button>
      </div>
      {data.totalRows !== undefined && data.totalRows > total && (
        <p className="text-muted-foreground text-xs">
          {t("viewers.table.truncated_rows", {
            defaultValue: "Only the first {{shown}} of {{n}} rows are loaded.",
            shown: count(total),
            n: count(data.totalRows),
          })}
        </p>
      )}
      {data.columns.length > MAX_COLUMNS && (
        <p className="text-muted-foreground text-xs">
          {t("viewers.table.truncated_columns", {
            defaultValue:
              "Showing the first {{shown}} of {{n}} columns. Copy includes all of them.",
            shown: count(MAX_COLUMNS),
            n: count(data.columns.length),
          })}
        </p>
      )}
      {/* Focusable, so the keyboard can scroll it (WCAG 2.1.1). */}
      <div
        role="region"
        aria-label={t("viewers.table.label", { defaultValue: "Table" })}
        tabIndex={0}
        className="focus-visible:outline-focus max-h-[45vh] overflow-auto rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              {columns.map((column, index) => {
                const active = sort?.column === index;
                const label = column.unit ? `${column.label} (${column.unit})` : column.label;
                const histogram = histograms[index];
                return (
                  <th
                    key={column.id}
                    scope="col"
                    // The histogram inside must not become part of the column's name.
                    aria-label={histogram ? label : undefined}
                    aria-sort={!active ? undefined : sort.descending ? "descending" : "ascending"}
                    className={`bg-surface-2 sticky top-0 z-[2] h-[34px] border-b p-0 align-top font-semibold whitespace-nowrap ${
                      numeric[index] ? "text-right" : "text-left"
                    }`}
                  >
                    <button
                      type="button"
                      title={label}
                      onClick={() => {
                        setSort({ column: index, descending: active && !sort.descending });
                      }}
                      className={`hover:text-primary focus-visible:outline-focus flex min-h-8 w-full cursor-pointer items-center gap-1 px-2 focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                        numeric[index] ? "flex-row-reverse" : ""
                      }`}
                    >
                      <span className="max-w-[16ch] truncate">{label}</span>
                      {/* The arrow keeps its room, so sorting never moves a column. */}
                      <span aria-hidden className="size-3 shrink-0">
                        {active &&
                          (sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                      </span>
                    </button>
                    {histogram && <Spark name={label} histogram={histogram} />}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((row, at) => (
              <tr key={at} className={LEDGER_ROW}>
                {columns.map((column, index) => {
                  const cell = row[index];
                  return (
                    <td
                      key={column.id}
                      title={
                        isMissing(cell)
                          ? undefined
                          : comma && typeof cell === "number"
                            ? withComma(String(cell))
                            : String(cell)
                      }
                      // The column's side, so a missing value stays under the digits.
                      className={`max-w-[18ch] truncate px-2 py-[5px] tabular-nums ${
                        numeric[index] ? "font-numbers text-right text-[13px]" : ""
                      }`}
                    >
                      {cellText(cell, sig_figs, comma)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="text-muted-foreground p-3 text-xs">
            {total === 0
              ? t("viewers.table.empty", { defaultValue: "This table has no rows." })
              : t("viewers.table.no_match", { defaultValue: "No row matches your search." })}
          </p>
        )}
        {rows.length > limit && (
          <Button
            className="m-2 text-xs"
            onClick={() => {
              setLimit((n) => n + PAGE);
            }}
          >
            {t("viewers.table.more", {
              defaultValue: "Show {{n}} more",
              n: count(Math.min(PAGE, rows.length - limit)),
            })}
          </Button>
        )}
      </div>
    </div>
  );
}
