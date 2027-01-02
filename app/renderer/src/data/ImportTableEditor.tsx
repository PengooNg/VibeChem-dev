// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportTableEditor.tsx — the first rows of the file as the editor of its
// column roles: what each column holds (its data type) above what it is used for (its role), and the
// spectral columns folded into one with a line per row. A skipped column is grey from top to bottom.
import { Trash2 } from "lucide-react";
import { memo, type MouseEvent, type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Select, type SelectProps } from "@/ui/Select";
import { cn } from "@/ui/utils";

import { RoleChip, TypeGlyph } from "./ColumnMarks";
import {
  allowsType,
  autoDataType,
  autoNameRange,
  axisLabel,
  type ColumnRole,
  columnType,
  countColumns,
  DATA_TYPES,
  type DataType,
  dataTypeOf,
  type Draft,
  effectiveRole,
  featureRun,
  holdsNumbers,
  NUMERIC_ROLES,
  type Range,
  removeRange,
  setDataType,
  setRangeRole,
  setRoles,
  SINGLE_ROLES,
} from "./importData";

/** Roles as the menus list them: what a model works with, then the rest. */
const MENU_ROLES = [
  "features",
  "y",
  "factor",
  "group_id",
  "sample_id",
  "info",
  "skip",
] as const satisfies readonly ColumnRole[];

/** The thin line over a column, in exactly the colour of its role chip (`ColumnMarks`). */
const ROLE_LINE: Readonly<Record<ColumnRole, string>> = {
  features: "var(--role-features)",
  y: "var(--role-y)",
  factor: "var(--role-factor)",
  group_id: "var(--role-replicate)",
  sample_id: "var(--role-id)",
  info: "var(--role-info)",
  skip: "var(--role-skip)",
};

/** What a skipped column looks like: its text and its lines step back, its role stays readable. */
const DIMMED = "opacity-70 dark:opacity-60"; // the least that keeps 4.5:1 on --surface-2

/**
 * One line of a heading: a 24 px place for the mark, then the words. The data type and the role
 * share it, so that their words start at the same pixel.
 */
function MarkRow({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <span data-mark-row className="relative flex h-8 w-full items-center">
      <span
        aria-hidden
        className="pointer-events-none absolute left-1.5 z-10 inline-flex w-6 justify-center"
      >
        {mark}
      </span>
      {children}
    </span>
  );
}
/** Where the words start in a `MarkRow`. */
const MARK_TEXT = "h-8 w-full pl-9 text-xs font-medium";

/** A list of choices with the app's own arrow: the browser's moves the words. */
function MarkSelect({ mark, ...select }: { mark: ReactNode } & Omit<SelectProps, "size">) {
  return (
    <MarkRow mark={mark}>
      <Select
        wrapperClassName="w-full"
        className={cn(MARK_TEXT, "hover:bg-hover disabled:hover:bg-surface")}
        {...select}
      />
    </MarkRow>
  );
}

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

type Span = Pick<Range, "from" | "to">;

/**
 * One SVG path per row: the columns of `crop`, on the scales of the whole `run` they are cut from. So
 * the curve gets longer or shorter as an end of the range moves, and the rest of it stays in place.
 * A missing value breaks the line.
 */
function sparklines(rows: readonly (readonly string[])[], run: Span, crop: Span) {
  const step = Math.max(1, Math.ceil((run.to - run.from + 1) / MAX_POINTS));
  const grid: number[] = [];
  for (let i = run.from; i < run.to; i += step) grid.push(i);
  grid.push(run.to);
  const valueAt = (row: readonly string[], i: number) => {
    const cell = (row[i] ?? "").trim();
    return cell === "" ? Number.NaN : Number(cell.replace(",", "."));
  };
  let [min, max] = [Infinity, -Infinity];
  for (const row of rows) {
    for (const i of grid) {
      const value = valueAt(row, i);
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  // The ends of the crop are drawn where they are, also between two points of the grid.
  const inside = grid.filter((i) => i > crop.from && i < crop.to);
  const points = [...new Set([crop.from, ...inside, crop.to])];
  const { width, height, pad } = VIEW;
  return rows.map((row) => {
    let pen = "M";
    let path = "";
    points.forEach((i) => {
      const value = valueAt(row, i);
      if (!Number.isFinite(value)) {
        pen = "M";
        return;
      }
      const x = run.to > run.from ? ((i - run.from) / (run.to - run.from)) * width : width / 2;
      const share = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0.5;
      path += `${pen}${x.toFixed(1)} ${(height - pad - share * (height - 2 * pad)).toFixed(1)}`;
      pen = "L";
    });
    return path;
  });
}

/** One row's spectrum. */
const Sparkline = memo(function Sparkline({
  path,
  label,
  skipped = false,
}: {
  path: string;
  label: string;
  /** Its columns are left out: a grey line. */
  skipped?: boolean;
}) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(VIEW.width)} ${String(VIEW.height)}`}
      preserveAspectRatio="none"
      className={cn("block h-5 w-full min-w-28", skipped && "opacity-40")}
    >
      <path
        d={path}
        fill="none"
        stroke={skipped ? "var(--text-muted)" : "var(--block-preprocess)"}
        strokeWidth={1.4}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

/*
 * Every column heading has the same four rows, so that they line up across the table: its name (28 px),
 * its data type and its role (32 px each), then what it holds. The heading keeps the normal spacing
 * unit in Compact density too: a control keeps it anyway, and a row without one would come out lower.
 */
const HEAD_CELL =
  "min-w-40 border-t-2 border-b border-l px-2 py-1 text-left align-top [--space-unit:4px]";
const NAME_ROW = "flex h-7 items-center gap-2";

/** A value as short as it is still useful: `2.61001` → `2.61`, `12345.6` → `12346`. */
const short = (value: number) =>
  String(Math.abs(value) >= 1000 ? Math.round(value) : Number(value.toPrecision(4)));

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
  // The first range cuts the spectrum it lies in; every other range has a column of its own.
  const { from: cropFrom, to: cropTo } = ranges[0] ?? { from: -1, to: -1 };
  const folded = useMemo(
    () =>
      new Map(
        cells
          .filter((c) => c.folded)
          .map((c) => {
            const cut = cropFrom >= c.from && cropFrom <= c.to;
            const crop = cut ? { from: cropFrom, to: Math.min(cropTo, c.to) } : c;
            return [c.from, { crop, paths: sparklines(rows, c, crop) }] as const;
          }),
      ),
    [cells, rows, cropFrom, cropTo],
  );
  const extra = useMemo(
    () =>
      ranges.slice(1).map((range) => {
        const [from, to] = featureRun({ columns }, range.from);
        return { range, paths: sparklines(rows, { from, to }, range) };
      }),
    [columns, ranges, rows],
  );

  const span = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const nameAt = (index: number) => axisLabel(columns[index]?.name ?? "");
  const label = ({ from, to }: Span) =>
    from === to ? nameAt(from) : `${nameAt(from)} … ${nameAt(to)}`;
  const roleOf = (cell: Cell): ColumnRole => {
    if (!cell.folded) return effectiveRole(draft, cell.from);
    const indices = span(cell.from, cell.to);
    return indices.map((i) => effectiveRole(draft, i)).find((r) => r !== "skip") ?? "skip";
  };
  const [primary] = ranges;
  /** While its name field is empty, the range has its automatic name. */
  const primaryName =
    primary?.name.trim() === "" ? autoNameRange(draft, primary.id).ranges[0]?.name : primary?.name;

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
  const assign = (indices: readonly number[], role: string) => {
    onChange((d) => setRoles(d, indices, role as ColumnRole));
  };
  const typeName = (type: DataType): string => t(`import.type.${type}`);
  const roleName = (role: ColumnRole): string =>
    role === "factor"
      ? t("import.column_role.factor", { defaultValue: "Factor" })
      : t(`import.column_role.${role}`);

  /** The options that fit one column, or several at once. */
  const roleOptions = (count: number, numeric: boolean) =>
    MENU_ROLES.map((role) => (
      <option
        key={role}
        value={role}
        title={t(`import.role_tip.${role}`)}
        disabled={
          (count > 1 && SINGLE_ROLES.includes(role)) || (NUMERIC_ROLES.includes(role) && !numeric)
        }
      >
        {roleName(role)}
      </option>
    ));

  const typeSelect = (cell: Cell, role: ColumnRole, nameOverride?: string) => {
    const indices = span(cell.from, cell.to);
    const type = dataTypeOf(draft, cell.from);
    // A spectrum folded into one column stays a spectrum: one column of it can be told apart alone.
    const spectrum = indices.length > 1 && role === "features";
    return (
      <MarkSelect
        mark={
          <span className={cn("inline-flex", role === "skip" && DIMMED)}>
            <TypeGlyph type={type} />
          </span>
        }
        aria-label={t("import.table.type_of", { name: nameOverride ?? label(cell) })}
        title={t(`import.type_tip.${type}`)}
        value={type}
        disabled={role === "skip"}
        onChange={(event) => {
          const next = event.target.value as DataType;
          onChange((d) => setDataType(d, indices, next));
        }}
      >
        {DATA_TYPES.map((option) => (
          <option
            key={option}
            value={option}
            title={t(`import.type_tip.${option}`)}
            disabled={
              !allowsType(preview, cell.from, option) ||
              (spectrum && option !== "numerical" && option !== "ordinal")
            }
          >
            {typeName(option)}
          </option>
        ))}
      </MarkSelect>
    );
  };

  const roleSelect = (
    cell: Cell,
    role: ColumnRole,
    nameOverride?: string,
    onRoleChange?: (next: ColumnRole) => void,
  ) => {
    const indices = span(cell.from, cell.to);
    return (
      <MarkSelect
        mark={<RoleChip role={role} />}
        aria-label={nameOverride ?? label(cell)}
        title={t(`import.role_tip.${role}`)}
        value={role}
        onChange={(event) => {
          const next = event.target.value as ColumnRole;
          if (onRoleChange !== undefined) onRoleChange(next);
          else assign(indices, next);
        }}
      >
        {roleOptions(indices.length, holdsNumbers(draft, cell.from))}
      </MarkSelect>
    );
  };

  /** The values of a column in one line, and what is wrong with them, if anything. */
  const facts = ({ from, to, folded }: Cell) => {
    const role = effectiveRole(draft, from);
    const own = preview.column_stats?.slice(from, to + 1) ?? [];
    const [stat] = own;
    const empty = own.reduce((sum, s) => sum + s.n_missing, 0);
    const cells = preview.n_rows * own.length;
    const pct = cells > 0 ? (empty / cells) * 100 : 0;
    const missingPct =
      pct > 0
        ? t("import.table.missing_pct", {
            pct: short(pct),
            defaultValue: "{{pct}}% missing",
          })
        : null;
    const range =
      dataTypeOf(draft, from) === "numerical" &&
      stat !== undefined &&
      stat.min !== null &&
      stat.max !== null
        ? `${short(stat.min)} – ${short(stat.max)}`
        : null;
    // Repeated IDs, an empty column and gaps in Y are said above the table, with what to do.
    const problems = [
      ...(empty > 0 && empty < preview.n_rows * own.length && role !== "y"
        ? [t("import.table.empty", { count: empty })]
        : []),
      ...(!folded && stat?.problems.includes("constant") === true
        ? [t("import.table.constant")]
        : []),
    ];
    return (
      <div className="flex flex-col gap-0.5 font-normal whitespace-nowrap tabular-nums">
        <span className="text-muted-foreground min-h-4">
          {folded
            ? t("import.table.folded", { count: countColumns(preview, from, to) })
            : stat === undefined || stat.n_unique === 0 || role === "sample_id"
              ? null
              : (range ?? t("import.table.levels", { count: stat.n_unique }))}
        </span>
        {missingPct !== null && (
          <span data-missing-pct className="text-muted-foreground">
            {missingPct}
          </span>
        )}
        {role !== "skip" &&
          problems.map((problem) => (
            <span key={problem} className="text-state-warning">
              {problem}
            </span>
          ))}
      </div>
    );
  };

  /** The ends of a range and how many columns it has, then what is wrong in them. */
  const rangeFacts = ({ from, to }: Span) => (
    <>
      <span className="text-muted-foreground block font-normal whitespace-nowrap tabular-nums">
        {label({ from, to })}
      </span>
      {facts({ from, to, folded: true })}
    </>
  );

  const button =
    "bg-surface text-foreground hover:bg-hover hover:border-node-border focus-visible:outline-focus min-h-8 w-fit cursor-pointer rounded-md border px-2 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2";

  return (
    <section aria-label={t("import.columns")} className="flex min-h-64 flex-col gap-1.5">
      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-2 text-xs">
        <h3 className="mr-2 font-semibold">{t("import.columns")}</h3>
        {selected.size > 0 && (
          <>
            <Select
              aria-label={t("import.table.set_selected", {
                count: selected.size,
              })}
              value=""
              onChange={(event) => {
                assign([...selected], event.target.value);
                setSelected(new Set());
              }}
            >
              <option value="" disabled>
                {t("import.table.set_selected", {
                  count: selected.size,
                })}
              </option>
              {roleOptions(
                selected.size,
                [...selected].some((i) => holdsNumbers(draft, i)),
              )}
            </Select>
            <button
              type="button"
              className={button}
              onClick={() => {
                setSelected(new Set());
              }}
            >
              {t("import.table.clear_selection")}
            </button>
          </>
        )}
      </div>
      {/* tabIndex: a scroll area must be reachable from the keyboard. */}
      <div
        role="region"
        tabIndex={0}
        aria-label={t("import.preview")}
        className="focus-visible:outline-focus min-h-0 overflow-auto rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <table className="min-w-full border-separate border-spacing-0 text-xs">
          <thead className="sticky top-0">
            <tr>
              {/* What each line of a heading is; its lines are as high as theirs. */}
              <th
                scope="col"
                className="bg-surface-2 text-muted-foreground w-px border-t-2 border-b border-t-transparent px-2 py-1 text-left align-top text-xs font-semibold tracking-wide whitespace-nowrap uppercase [--space-unit:4px]"
              >
                <div className={NAME_ROW}>
                  {t("import.table.row_column", { defaultValue: "Column" })}
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex h-8 items-center">
                    {t("import.table.row_data_type", { defaultValue: "Data type" })}
                  </div>
                  <div className="flex h-8 items-center">
                    {t("import.table.row_role", { defaultValue: "Role" })}
                  </div>
                </div>
                <div className="mt-1">
                  {t("import.table.row_summary", { defaultValue: "Summary" })}
                </div>
              </th>
              {cells.map((cell) => {
                const name = label(cell);
                const role = roleOf(cell);
                const skipped = role === "skip";
                const auto = dataTypeOf(draft, cell.from) === autoDataType(preview, cell.from);
                // The first range has no column of its own: the one it lies in speaks for it.
                const own =
                  primary !== undefined &&
                  role === "features" &&
                  cell.from <= primary.from &&
                  cell.to >= primary.from
                    ? primary
                    : undefined;
                const range = cell.folded ? own : undefined;
                return (
                  <th
                    key={cell.from}
                    scope="col"
                    title={cell.folded ? name : columns[cell.from]?.name}
                    data-skipped={skipped || undefined}
                    style={{ borderTopColor: ROLE_LINE[role] }}
                    className={cn(
                      HEAD_CELL,
                      selected.has(cell.from)
                        ? "bg-[color-mix(in_oklab,var(--focus)_15%,var(--surface))]"
                        : "bg-surface-2",
                    )}
                    onClick={(event) => {
                      if (event.shiftKey) select(cell, true);
                    }}
                  >
                    <label className={cn(NAME_ROW, "cursor-pointer")}>
                      <input
                        type="checkbox"
                        aria-label={t("import.table.select_column", { name })}
                        title={t("import.table.select_hint")}
                        checked={selected.has(cell.from)}
                        className="accent-primary focus-visible:outline-focus size-4 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
                        onChange={(event) => {
                          select(cell, (event.nativeEvent as unknown as MouseEvent).shiftKey);
                        }}
                        onClick={(event) => {
                          event.stopPropagation(); // the header must not select it again
                        }}
                      />
                      <span
                        data-primary-range={range === undefined ? undefined : true}
                        className={cn(
                          "max-w-40 truncate font-semibold",
                          isAxisValue(columns[cell.from]?.name ?? "") && "tabular-nums",
                          skipped && DIMMED,
                        )}
                      >
                        {range === undefined ? name : primaryName}
                      </span>
                      {auto && (
                        <span
                          data-auto-type
                          title={t("import.table.auto_tip")}
                          className={cn(
                            "bg-surface text-muted-foreground ml-auto shrink-0 rounded-md border px-1.5 text-xs leading-4 font-normal",
                            skipped && cn(DIMMED, "text-foreground"),
                          )}
                        >
                          {t("import.table.auto")}
                        </span>
                      )}
                    </label>
                    <div className="flex flex-col gap-1">
                      {typeSelect(cell, role)}
                      {roleSelect(cell, role)}
                    </div>
                    <div className={cn("mt-1", skipped && cn(DIMMED, "[&_*]:text-foreground"))}>
                      {range === undefined
                        ? facts(cell)
                        : rangeFacts({ from: range.from, to: Math.min(range.to, cell.to) })}
                    </div>
                    {/* Unfolded, its column keeps its own name: the range is named down here. */}
                    {!cell.folded && ranges.length > 1 && own !== undefined && (
                      <span data-primary-range className="mt-0.5 block font-medium">
                        {own.name}
                      </span>
                    )}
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
                        {cell.folded ? t("import.table.expand") : t("import.table.fold")}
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
                        })}
                      </button>
                    )}
                  </th>
                );
              })}
              {ranges.slice(1).map((range) => {
                const rangeCell: Cell = { from: range.from, to: range.to, folded: true };
                return (
                  <th
                    key={`range-${String(range.id)}`}
                    scope="col"
                    data-range-preview={range.id}
                    style={{ borderTopColor: ROLE_LINE.features }}
                    className={cn(HEAD_CELL, "bg-surface-2")}
                  >
                    <div className={NAME_ROW}>
                      <span className="max-w-28 truncate font-semibold">{range.name}</span>
                      <button
                        type="button"
                        aria-label={t("import.ranges.remove", { name: range.name })}
                        title={t("import.ranges.remove", { name: range.name })}
                        // 28 px to fit the name row, 32 px to hit.
                        className="text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus relative ml-auto inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md after:absolute after:-inset-0.5 focus-visible:outline-2 focus-visible:outline-offset-2"
                        onClick={() => {
                          onChange((d) => removeRange(d, range.id));
                        }}
                      >
                        <Trash2 aria-hidden size={14} />
                      </button>
                    </div>
                    <div className="flex flex-col gap-1">
                      {typeSelect(rangeCell, "features", range.name)}
                      {roleSelect(rangeCell, "features", range.name, (nextRole) => {
                        onChange((d) => setRangeRole(d, range.id, nextRole));
                      })}
                    </div>
                    <div className="mt-1">{rangeFacts(range)}</div>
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
                  const skipped = roleOf(cell) === "skip";
                  // Not in use, said to a screen reader too; its own words stay in the heading.
                  const off = skipped ? { "aria-disabled": true } : {};
                  if (cell.folded) {
                    return (
                      <td
                        key={cell.from}
                        {...off}
                        className={cn("border-b border-l px-2 py-1", skipped && "bg-surface-2")}
                      >
                        <Sparkline
                          skipped={skipped}
                          path={folded.get(cell.from)?.paths[r] ?? ""}
                          label={t("import.table.spectrum", {
                            row: r + 1,
                            range: label(folded.get(cell.from)?.crop ?? cell),
                          })}
                        />
                      </td>
                    );
                  }
                  return (
                    <td
                      key={cell.from}
                      title={row[cell.from]}
                      {...off}
                      className={cn(
                        "max-w-40 truncate border-b border-l px-2 py-1",
                        columnType(preview, cell.from) === "number" && "font-mono tabular-nums",
                        skipped && "bg-surface-2 text-muted-foreground",
                      )}
                    >
                      {/* The cell keeps its lines; only what it holds steps back. */}
                      {skipped ? (
                        <span className="opacity-45">{row[cell.from]}</span>
                      ) : (
                        row[cell.from]
                      )}
                    </td>
                  );
                })}
                {extra.map(({ range, paths }) => (
                  <td key={`range-${String(range.id)}`} className="border-b border-l px-2 py-1">
                    <Sparkline
                      path={paths[r] ?? ""}
                      label={t("import.table.spectrum", {
                        row: r + 1,
                        range: range.name,
                      })}
                    />
                  </td>
                ))}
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
          })}
        </button>
      )}
    </section>
  );
}
