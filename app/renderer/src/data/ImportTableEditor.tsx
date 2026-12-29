// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportTableEditor.tsx — the first rows of the file as the editor of its
// column roles: a role per column (by colour and word), what the column holds, and the spectral
// columns folded into one with a line per row.
import { Calendar, Hash, Tag, ToggleLeft, Trash2, Type, type LucideIcon } from "lucide-react";
import { type CSSProperties, memo, type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import {
  axisLabel,
  type ColumnRole,
  type ColumnType,
  columnType,
  countColumns,
  type Draft,
  effectiveRole,
  NUMERIC_ROLES,
  type Range,
  removeRange,
  setRoles,
  SINGLE_ROLES,
} from "./importData";

/** Roles as the menus list them. */
const MENU_ROLES = [
  "features",
  "y",
  "class_label",
  "sample_id",
  "group_id",
  "factor",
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
  class_label: "var(--block-explore)",
  info: "var(--block-deploy)",
  skip: "var(--border)",
};

/** What a column holds, with an icon beside the word as an extra cue. */
const TYPE_ICON: Readonly<Record<ColumnType, LucideIcon>> = {
  number: Hash,
  category: Tag,
  text: Type,
  boolean: ToggleLeft,
  date: Calendar,
};

/** One colour per data type, for its pill badge. */
const TYPE_COLOUR: Readonly<Record<ColumnType, string>> = {
  number: "var(--block-data)",
  category: "var(--block-explore)",
  text: "var(--block-deploy)",
  boolean: "var(--block-split)",
  date: "var(--block-transfer)",
};

/** A tinted pill in the colour of a token: `--role` or `--dtype`. */
const tinted = (token: string, variable = "--role"): CSSProperties =>
  ({
    [variable]: token,
    color: `var(${variable})`,
    borderColor: `color-mix(in oklab, var(${variable}) 35%, var(--surface))`,
    backgroundColor: `color-mix(in oklab, var(${variable}) 12%, var(--surface))`,
  }) as CSSProperties;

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
  const paths = useMemo(
    () =>
      new Map(
        cells.filter((c) => c.folded).map((c) => [c.from, sparklines(rows, c.from, c.to)] as const),
      ),
    [cells, rows],
  );
  const extra = useMemo(
    () =>
      ranges.slice(1).map((range) => ({
        range,
        paths: sparklines(rows, range.from, range.to),
        bands: bandsOf([range], range.from, range.to),
      })),
    [ranges, rows],
  );

  const span = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const nameAt = (index: number) => axisLabel(columns[index]?.name ?? "");
  const label = ({ from, to }: Cell) =>
    from === to ? nameAt(from) : `${nameAt(from)} … ${nameAt(to)}`;
  const roleOf = (cell: Cell): ColumnRole => {
    if (!cell.folded) return effectiveRole(draft, cell.from);
    const indices = span(cell.from, cell.to);
    return indices.map((i) => effectiveRole(draft, i)).find((r) => r !== "skip") ?? "skip";
  };
  const primary = ranges.length > 1 ? ranges[0] : undefined;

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
        title={t(`import.role_tip.${role}`)}
        disabled={
          (count > 1 && SINGLE_ROLES.includes(role)) || (NUMERIC_ROLES.includes(role) && !numeric)
        }
      >
        {role === "features"
          ? t("import.column_role.features", { defaultValue: "Variables (X)" })
          : t(`import.column_role.${role}`)}
      </option>
    ));

  const roleSelect = (cell: Cell) => {
    const indices = span(cell.from, cell.to);
    const role = roleOf(cell);
    return (
      <span className="inline-flex items-center gap-1.5">
        <span
          aria-hidden
          data-role-dot
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: ROLE_COLOUR[role] }}
        />
        <select
          aria-label={label(cell)}
          title={t(`import.role_tip.${role}`)}
          value={role}
          style={{ "--role": ROLE_COLOUR[role] } as CSSProperties}
          className={cn(
            "text-foreground focus-visible:outline-focus h-8 cursor-pointer rounded-md border px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2",
            "border-(--role) bg-[color-mix(in_oklab,var(--role)_14%,var(--surface))]",
            role === "skip" && "bg-surface-2 text-muted-foreground",
          )}
          onChange={(event) => {
            assign(indices, event.target.value);
          }}
        >
          {roleOptions(indices.length, columnType(preview, cell.from) === "number")}
        </select>
      </span>
    );
  };

  /** What a column holds, in one line, and what is wrong with it, if anything. */
  const facts = ({ from, to, folded }: Cell) => {
    const type = columnType(preview, from);
    const TypeIcon = TYPE_ICON[type];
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
      type === "number" && stat !== undefined && stat.min !== null && stat.max !== null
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
        <span
          data-type-badge={type}
          className="inline-flex w-fit items-center gap-1 rounded-full border px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium"
          style={tinted(TYPE_COLOUR[type], "--dtype")}
        >
          <TypeIcon aria-hidden size={11} className="shrink-0" />
          <span>{typeName(type)}</span>
        </span>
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

  const button =
    "text-foreground hover:bg-surface-2 focus-visible:outline-focus min-h-8 w-fit cursor-pointer rounded-md border px-2 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2";

  return (
    <section aria-label={t("import.columns")} className="flex min-h-64 flex-col gap-1.5">
      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-2 text-xs">
        <h3 className="mr-2 font-semibold">{t("import.columns")}</h3>
        {selected.size > 0 && (
          <>
            <select
              aria-label={t("import.table.set_selected", {
                count: selected.size,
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
              <td className="bg-surface-2 border-b" />
              {cells.map((cell) => {
                const name = label(cell);
                const role = roleOf(cell);
                const showsPrimary =
                  primary !== undefined &&
                  role === "features" &&
                  cell.from <= primary.from &&
                  cell.to >= primary.from;
                return (
                  <th
                    key={cell.from}
                    scope="col"
                    title={cell.folded ? name : columns[cell.from]?.name}
                    style={{ borderTopColor: ROLE_COLOUR[role] }}
                    className={cn(
                      "border-t-[3px] border-b border-l px-2 py-1 text-left align-top",
                      selected.has(cell.from)
                        ? "bg-[color-mix(in_oklab,var(--focus)_15%,var(--surface))]"
                        : "bg-surface-2",
                    )}
                    onClick={(event) => {
                      if (event.shiftKey) select(cell, true);
                    }}
                  >
                    <label className="flex min-h-8 cursor-pointer items-center gap-2">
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
                        className={cn(
                          "max-w-40 truncate font-semibold",
                          isAxisValue(columns[cell.from]?.name ?? "") && "tabular-nums",
                        )}
                      >
                        {name}
                      </span>
                    </label>
                    {showsPrimary && primary !== undefined && (
                      <span
                        data-primary-range
                        className="mt-1 inline-flex w-fit items-center rounded-full border px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium"
                        style={tinted(ROLE_COLOUR.features)}
                      >
                        {primary.name}
                      </span>
                    )}
                    {roleSelect(cell)}
                    <div className="mt-1">{facts(cell)}</div>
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
              {ranges.slice(1).map((range) => (
                <th
                  key={`range-${String(range.id)}`}
                  scope="col"
                  data-range-preview={range.id}
                  style={{ borderTopColor: ROLE_COLOUR.features }}
                  className="bg-surface-2 border-t-[3px] border-b border-l px-2 py-1 text-left align-top"
                >
                  <div className="flex min-h-8 items-center gap-2">
                    <span className="max-w-28 truncate font-semibold">{range.name}</span>
                    <button
                      type="button"
                      aria-label={t("import.ranges.remove", { name: range.name })}
                      title={t("import.ranges.remove", { name: range.name })}
                      className="text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2"
                      onClick={() => {
                        onChange((d) => removeRange(d, range.id));
                      }}
                    >
                      <Trash2 aria-hidden size={14} />
                    </button>
                  </div>
                  <div className="mt-1 flex flex-col items-start gap-0.5">
                    <span
                      className="inline-flex w-fit items-center gap-1 rounded-full border px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium"
                      style={tinted(ROLE_COLOUR.features)}
                    >
                      {t("import.column_role.features", { defaultValue: "Variables (X)" })}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {nameAt(range.from)} … {nameAt(range.to)}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {t("import.ranges.variables", {
                        count: countColumns(preview, range.from, range.to),
                      })}
                    </span>
                  </div>
                </th>
              ))}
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
                {extra.map(({ range, paths: rangePaths, bands }) => (
                  <td key={`range-${String(range.id)}`} className="border-b border-l px-2 py-1">
                    <Sparkline
                      path={rangePaths[r] ?? ""}
                      bands={bands}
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
