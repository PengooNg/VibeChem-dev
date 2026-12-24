// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportTableEditor.tsx — the first rows of the file as the editor of its
// column roles: a role per column (by colour and word), what the column holds, and the spectral
// columns folded into one with a line per row.
import { Calendar, Hash, Tag, ToggleLeft, Type, type LucideIcon } from "lucide-react";
import { type CSSProperties, memo, type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import {
  type ColumnRole,
  type ColumnType,
  columnType,
  countColumns,
  type Draft,
  effectiveRole,
  type Range,
  setRoles,
  SINGLE_ROLES,
} from "./importData";

/** Roles as the menus list them; `y` stands for both kinds of target (number or class). */
const MENU_ROLES = [
  "sample_id",
  "group_id",
  "factor",
  "features",
  "y",
  "info",
  "skip",
] as const satisfies readonly ColumnRole[];

/** Existing Day and Night colours (ui/tokens.css), one per role; the word beside them says the same. */
const ROLE_COLOUR: Readonly<Record<ColumnRole, string>> = {
  sample_id: "var(--block-data)",
  group_id: "var(--block-split)",
  factor: "var(--block-select)",
  features: "var(--block-preprocess)",
  y: "var(--block-model)",
  class_label: "var(--block-model)",
  info: "var(--block-deploy)",
  skip: "var(--border)",
};

const TYPE_ICON: Readonly<Record<ColumnType, LucideIcon>> = {
  number: Hash,
  category: Tag,
  text: Type,
  boolean: ToggleLeft,
  date: Calendar,
};

/** Neighbouring columns of one role that fold: any run of features, else a long run of axis values. */
const FOLD_FEATURES = 2;
const FOLD_OTHERS = 8;
/** Columns an unfolded run shows at first, and adds each time. */
const PAGE = 50;
/** Columns of the table on screen at first, and added each time: thousands would stall the window. */
const COLUMN_PAGE = 200;

/** One column of the table on screen: a file column, or a run of them folded into one. */
interface Cell {
  from: number;
  to: number;
  folded: boolean;
  /** First column of a run that can fold: its key, for the Fold button. */
  run?: string;
  /** Set on the last shown column of an unfolded run that has more. */
  hidden?: number;
}

const isAxisValue = (name: string) => name.trim() !== "" && Number.isFinite(Number(name));

/** The table's columns: runs that can fold are one cell, unless `open` has the number they show. */
function layoutCells(
  { columns }: Pick<Draft, "columns">,
  open: Readonly<Record<string, number>>,
): Cell[] {
  const cells: Cell[] = [];
  let from = 0;
  while (from < columns.length) {
    const first = columns[from];
    const features = first?.role === "features";
    const foldable = features || isAxisValue(first?.name ?? "");
    let to = from;
    for (let next = columns[to + 1]; foldable; next = columns[to + 1]) {
      if (next?.role !== first?.role || next === undefined) break;
      if (!features && !isAxisValue(next.name)) break;
      to += 1;
    }
    const length = to - from + 1;
    // The last column names a run: skipping its first ones must not close it.
    const key = String(to);
    if (length < (features ? FOLD_FEATURES : FOLD_OTHERS)) {
      for (let i = from; i <= to; i += 1) cells.push({ from: i, to: i, folded: false });
    } else if (open[key] === undefined) {
      cells.push({ from, to, folded: true, run: key });
    } else {
      const shown = Math.min(length, open[key]);
      for (let i = from; i < from + shown; i += 1) {
        cells.push({
          from: i,
          to: i,
          folded: false,
          ...(i === from ? { run: key } : {}),
          ...(i === from + shown - 1 && shown < length ? { hidden: length - shown } : {}),
        });
      }
    }
    from = to + 1;
  }
  return cells;
}

const VIEW = { width: 120, height: 20, pad: 2 };
/** Points drawn per line at most: more than the pixels of the cell would not show. */
const MAX_POINTS = 240;

/** One SVG path per row, all on the same scale; a missing value breaks the line. */
function sparklines(rows: readonly (readonly string[])[], from: number, to: number) {
  const step = Math.max(1, Math.ceil((to - from + 1) / MAX_POINTS));
  const values = rows.map((row) => {
    const line: number[] = [];
    for (let i = from; i <= to; i += step) {
      const cell = (row[i] ?? "").trim();
      line.push(cell === "" ? Number.NaN : Number(cell.replace(",", ".")));
    }
    return line;
  });
  let [min, max] = [Infinity, -Infinity];
  for (const value of values.flat()) {
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const { width, height, pad } = VIEW;
  return values.map((line) => {
    let pen = "M";
    let path = "";
    line.forEach((value, i) => {
      if (!Number.isFinite(value)) {
        pen = "M";
        return;
      }
      const x = line.length > 1 ? (i / (line.length - 1)) * width : width / 2;
      const share = max > min ? (value - min) / (max - min) : 0.5;
      path += `${pen}${x.toFixed(1)} ${(height - pad - share * (height - 2 * pad)).toFixed(1)}`;
      pen = "L";
    });
    return path;
  });
}

/** One row's spectrum, with the imported ranges shaded behind it. */
const Sparkline = memo(function Sparkline({
  path,
  bands,
  label,
}: {
  path: string;
  /** `start,width;…` in view units: text, so that an unchanged one does not draw again. */
  bands: string;
  label: string;
}) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(VIEW.width)} ${String(VIEW.height)}`}
      preserveAspectRatio="none"
      className="block h-5 w-full min-w-28"
    >
      {bands.split(";").map((band, i) => {
        const [x, width] = band.split(",");
        return width === undefined ? null : (
          <rect
            key={i}
            x={x}
            width={width}
            height={VIEW.height}
            fill="var(--block-preprocess)"
            opacity={0.12}
          />
        );
      })}
      <path
        d={path}
        fill="none"
        stroke="var(--block-preprocess)"
        strokeWidth={1.4}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

const bandsOf = (ranges: readonly Range[], from: number, to: number): string => {
  const unit = VIEW.width / Math.max(1, to - from);
  return ranges
    .filter((r) => r.from <= to && r.to >= from)
    .map((r) => {
      const [start, end] = [Math.max(r.from, from), Math.min(r.to, to)];
      return `${((start - from) * unit).toFixed(1)},${((end - start) * unit).toFixed(1)}`;
    })
    .join(";");
};

const round = (value: number) => Number(value.toPrecision(6));

export function ImportTableEditor({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (change: (draft: Draft) => Draft) => void;
}) {
  const { t } = useTranslation();
  const { preview, columns, ranges } = draft;
  const [open, setOpen] = useState<Readonly<Record<string, number>>>({});
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [shown, setShown] = useState(COLUMN_PAGE);
  const all = useMemo(() => layoutCells({ columns }, open), [columns, open]);
  const cells = useMemo(() => all.slice(0, shown), [all, shown]);
  const rows = preview.preview_rows;
  const paths = useMemo(
    () =>
      new Map(
        cells.filter((c) => c.folded).map((c) => [c.from, sparklines(rows, c.from, c.to)] as const),
      ),
    [cells, rows],
  );

  const span = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const label = ({ from, to }: Cell) =>
    from === to
      ? (columns[from]?.name ?? "")
      : `${columns[from]?.name ?? ""} … ${columns[to]?.name ?? ""}`;

  /** Select a column, or with Shift everything from the last one clicked to it. */
  const select = (cell: Cell, shift: boolean) => {
    const on = !selected.has(cell.from);
    const picked =
      shift && anchor !== null
        ? span(Math.min(anchor, cell.from), Math.max(anchor, cell.to))
        : span(cell.from, cell.to);
    const next = new Set(selected);
    for (const i of picked) {
      if (on || shift) next.add(i);
      else next.delete(i);
    }
    setSelected(next);
    setAnchor(cell.from);
  };
  const assign = (indices: readonly number[], value: string) => {
    onChange((d) => setRoles(d, indices, value === "y" ? "target" : (value as ColumnRole)));
  };

  const roleName = (role: ColumnRole): string =>
    ({
      sample_id: t("import.column_role.sample_id", { defaultValue: "ID" }),
      group_id: t("import.column_role.group_id", { defaultValue: "Replicate" }),
      factor: t("import.column_role.factor", { defaultValue: "Factor" }),
      features: t("import.column_role.features", { defaultValue: "Features (X)" }),
      y: t("import.column_role.target", { defaultValue: "Target (Y)" }),
      class_label: t("import.column_role.target", { defaultValue: "Target (Y)" }),
      info: t("import.column_role.info", { defaultValue: "Info" }),
      skip: t("import.column_role.skip", { defaultValue: "Skip" }),
    })[role];
  const typeName = (type: ColumnType): string =>
    ({
      number: t("import.type.number", { defaultValue: "number" }),
      category: t("import.type.category", { defaultValue: "category" }),
      text: t("import.type.text", { defaultValue: "text" }),
      boolean: t("import.type.boolean", { defaultValue: "yes/no" }),
      date: t("import.type.date", { defaultValue: "date" }),
    })[type];

  /** The options that fit one column, or several at once. */
  const roleOptions = (count: number, numeric: boolean) =>
    MENU_ROLES.map((role) => (
      <option
        key={role}
        value={role}
        disabled={(count > 1 && SINGLE_ROLES.includes(role)) || (role === "features" && !numeric)}
      >
        {roleName(role)}
      </option>
    ));

  const roleSelect = (cell: Cell) => {
    const indices = span(cell.from, cell.to);
    const role = cell.folded
      ? (indices.map((i) => effectiveRole(draft, i)).find((r) => r !== "skip") ?? "skip")
      : effectiveRole(draft, cell.from);
    return (
      <select
        aria-label={label(cell)}
        value={role}
        style={{ "--role": ROLE_COLOUR[role] } as CSSProperties}
        className={cn(
          "text-foreground focus-visible:outline-focus h-8 w-full min-w-28 cursor-pointer rounded-md border px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2",
          "border-(--role) bg-[color-mix(in_oklab,var(--role)_14%,var(--surface))]",
          role === "skip" && "bg-surface-2 text-muted-foreground",
        )}
        onChange={(event) => {
          assign(indices, event.target.value);
        }}
      >
        {/* The Target option carries the role in use, so the menu shows it for a class too. */}
        {role === "class_label" ? (
          <option value="class_label">{roleName("class_label")}</option>
        ) : null}
        {roleOptions(indices.length, columnType(preview, cell.from) === "number").filter(
          (option) => !(role === "class_label" && option.key === "y"),
        )}
      </select>
    );
  };

  const stats = ({ from, to, folded }: Cell) => {
    const type = columnType(preview, from);
    const Icon = TYPE_ICON[type];
    const role = effectiveRole(draft, from);
    const own = preview.column_stats?.slice(from, to + 1) ?? [];
    const [stat] = own;
    const lost = own.reduce((sum, s) => sum + s.n_missing, 0);
    const share = (100 * lost) / Math.max(1, preview.n_rows * own.length);
    const problems = folded ? [] : (stat?.problems ?? []);
    const repeated =
      role === "sample_id" && stat !== undefined && stat.duplicate_count > 0
        ? stat.duplicate_count
        : 0;
    return (
      <div className="flex flex-col gap-0.5 font-normal">
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <Icon aria-hidden size={12} className="shrink-0" />
          {folded
            ? t("import.table.folded", {
                type: typeName(type),
                total: countColumns(preview, from, to),
                defaultValue: "{{type}} × {{total}}",
              })
            : typeName(type)}
        </span>
        {!folded && stat !== undefined && (
          <span className="text-muted-foreground whitespace-nowrap tabular-nums">
            {type === "number" && stat.min !== null && stat.max !== null
              ? `${String(round(stat.min))} – ${String(round(stat.max))}`
              : t("import.table.levels", {
                  count: stat.n_unique,
                  defaultValue_one: "{{count, number}} value",
                  defaultValue_other: "{{count, number}} values",
                })}
          </span>
        )}
        {own.length > 0 && (
          <span
            className={cn(
              "whitespace-nowrap tabular-nums",
              lost > 0 ? "text-state-warning" : "text-muted-foreground",
            )}
          >
            {t("import.table.missing", {
              // Never "0 %" for a column that does miss values.
              percent: lost > 0 && share < 0.1 ? "<0.1" : String(Number(share.toFixed(1))),
              defaultValue: "{{percent}}% missing",
            })}
          </span>
        )}
        {repeated > 0 && (
          <span
            title={t("import.problem.duplicate_ids", {
              defaultValue: "The same ID is in more than one row.",
            })}
            className="border-state-warning text-state-warning w-fit rounded-sm border px-1 whitespace-nowrap tabular-nums"
          >
            {t("import.table.duplicate_ids", {
              count: repeated,
              defaultValue_one: "{{count, number}} duplicate ID",
              defaultValue_other: "{{count, number}} duplicate IDs",
            })}
          </span>
        )}
        {problems
          .filter((problem) => problem !== "duplicate_ids")
          .map((problem) => (
            <span
              key={problem}
              className="border-state-warning text-state-warning w-fit rounded-sm border px-1 whitespace-nowrap"
            >
              {t(`import.problem.${problem}`, { defaultValue: problem.replaceAll("_", " ") })}
            </span>
          ))}
        {(role === "y" || role === "class_label") && !folded && (
          <button
            type="button"
            disabled={role === "class_label" && type !== "number"}
            className="text-foreground focus-visible:outline-focus hover:bg-surface-2 min-h-8 w-fit cursor-pointer rounded-md border px-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
            onClick={() => {
              onChange((d) => setRoles(d, [from], role === "y" ? "class_label" : "y"));
            }}
          >
            {role === "y"
              ? t("import.table.use_as_class", { defaultValue: "Use as class" })
              : t("import.table.use_as_number", { defaultValue: "Use as number" })}
          </button>
        )}
      </div>
    );
  };

  const button =
    "text-foreground hover:bg-surface-2 focus-visible:outline-focus min-h-8 w-fit cursor-pointer rounded-md border px-2 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-8 flex-wrap items-center gap-2 text-xs">
        {selected.size === 0 ? (
          <span className="text-muted-foreground">
            {t("import.table.select_hint", {
              defaultValue: "Tick columns to give several the same role. Shift-click ticks a run.",
            })}
          </span>
        ) : (
          <>
            <select
              aria-label={t("import.table.set_selected", {
                count: selected.size,
                defaultValue: "Set {{count, number}} selected to …",
              })}
              value=""
              className="bg-surface text-foreground focus-visible:outline-focus h-8 cursor-pointer rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
              onChange={(event) => {
                assign([...selected], event.target.value);
                setSelected(new Set());
              }}
            >
              <option value="" disabled>
                {t("import.table.set_selected", {
                  count: selected.size,
                  defaultValue: "Set {{count, number}} selected to …",
                })}
              </option>
              {roleOptions(
                selected.size,
                [...selected].some((i) => columnType(preview, i) === "number"),
              )}
            </select>
            <button
              type="button"
              className={button}
              onClick={() => {
                setSelected(new Set());
              }}
            >
              {t("import.table.clear_selection", { defaultValue: "Clear" })}
            </button>
          </>
        )}
      </div>
      {/* tabIndex: a scroll area must be reachable from the keyboard. */}
      <div
        role="region"
        tabIndex={0}
        aria-label={t("import.preview")}
        className="focus-visible:outline-focus max-h-[50vh] overflow-auto rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <table className="min-w-full border-separate border-spacing-0 text-xs">
          <thead className="sticky top-0">
            <tr>
              <th scope="row" className="bg-surface-2 border-b px-2 py-1 text-left font-medium">
                {t("import.table.role", { defaultValue: "Role" })}
              </th>
              {cells.map((cell) => {
                const name = label(cell);
                return (
                  <th
                    key={cell.from}
                    className={cn(
                      "border-b border-l px-1.5 py-1 text-left",
                      selected.has(cell.from)
                        ? "bg-[color-mix(in_oklab,var(--focus)_15%,var(--surface))]"
                        : "bg-surface-2",
                    )}
                  >
                    <div className="flex items-center gap-1">
                      <label className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          aria-label={t("import.table.select_column", {
                            name,
                            defaultValue: "Select {{name}}",
                          })}
                          checked={selected.has(cell.from)}
                          className="accent-primary focus-visible:outline-focus size-4 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
                          onChange={(event) => {
                            select(cell, (event.nativeEvent as unknown as MouseEvent).shiftKey);
                          }}
                        />
                      </label>
                      {roleSelect(cell)}
                    </div>
                  </th>
                );
              })}
            </tr>
            <tr>
              <th
                scope="row"
                className="bg-surface border-b px-2 py-1 text-left align-top font-medium"
              >
                {t("import.table.type", { defaultValue: "Type" })}
              </th>
              {cells.map((cell) => {
                const name = label(cell);
                return (
                  <th
                    key={cell.from}
                    scope="col"
                    title={name}
                    className={cn(
                      "border-b border-l px-2 py-1 text-left align-top",
                      selected.has(cell.from)
                        ? "bg-[color-mix(in_oklab,var(--focus)_15%,var(--surface))]"
                        : "bg-surface",
                    )}
                    onClick={(event) => {
                      if (event.shiftKey) select(cell, true);
                    }}
                  >
                    <span
                      className={cn(
                        "block max-w-40 truncate font-semibold",
                        isAxisValue(columns[cell.from]?.name ?? "") && "font-mono tabular-nums",
                      )}
                    >
                      {cell.folded ? `∿ ${name}` : name}
                    </span>
                    {stats(cell)}
                    {cell.run !== undefined && (
                      <button
                        type="button"
                        aria-expanded={!cell.folded}
                        className={cn(button, "mt-1")}
                        onClick={() => {
                          const key = cell.run ?? "";
                          setOpen((now) =>
                            cell.folded
                              ? { ...now, [key]: PAGE }
                              : Object.fromEntries(Object.entries(now).filter(([k]) => k !== key)),
                          );
                        }}
                      >
                        {cell.folded
                          ? t("import.table.expand", { defaultValue: "Expand" })
                          : t("import.table.fold", { defaultValue: "Fold" })}
                      </button>
                    )}
                    {cell.hidden !== undefined && (
                      <button
                        type="button"
                        className={cn(button, "mt-1")}
                        onClick={() => {
                          setOpen((now) => {
                            const key = Object.keys(now).find(
                              (k) => Number(k) === cell.from + (cell.hidden ?? 0),
                            );
                            return key === undefined
                              ? now
                              : { ...now, [key]: (now[key] ?? 0) + PAGE };
                          });
                        }}
                      >
                        {t("import.table.show_more", {
                          count: cell.hidden,
                          defaultValue: "Show more ({{count, number}} hidden)",
                        })}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th
                  scope="row"
                  className="text-muted-foreground bg-surface border-b px-2 py-1 text-right font-mono font-normal tabular-nums"
                >
                  {r + 1}
                </th>
                {cells.map((cell) => {
                  const left = effectiveRole(draft, cell.from) === "skip";
                  if (cell.folded) {
                    return (
                      <td key={cell.from} className="border-b border-l px-2 py-1">
                        <Sparkline
                          path={paths.get(cell.from)?.[r] ?? ""}
                          bands={bandsOf(ranges, cell.from, cell.to)}
                          label={t("import.table.spectrum", {
                            row: r + 1,
                            range: label(cell),
                            defaultValue: "Spectrum of row {{row}}, {{range}}",
                          })}
                        />
                      </td>
                    );
                  }
                  return (
                    <td
                      key={cell.from}
                      title={row[cell.from]}
                      className={cn(
                        "max-w-40 truncate border-b border-l px-2 py-1",
                        columnType(preview, cell.from) === "number" && "font-mono tabular-nums",
                        left && "bg-surface-2 text-muted-foreground",
                      )}
                    >
                      {row[cell.from]}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {all.length > cells.length && (
        <button
          type="button"
          className={button}
          onClick={() => {
            setShown((n) => n + COLUMN_PAGE);
          }}
        >
          {t("import.table.show_more", {
            count: all.length - cells.length,
            defaultValue: "Show more ({{count, number}} hidden)",
          })}
        </button>
      )}
    </div>
  );
}
