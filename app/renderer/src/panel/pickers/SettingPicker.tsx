// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/SettingPicker.tsx — the control of a setting whose values are in the
// data: columns, samples, sample groups, values of a column, positions and regions of the spectrum.
//
// What is offered comes from `PickerInputContext`. Only a setting for the user's own words is typed.
import { useTranslation } from "react-i18next";

import type { ParamSpec, ParamValues } from "@/inspector/schema";
import { FIELD } from "@/panel/FieldRow";
import { takesCombinedGroups } from "@/panel/paramUi";
import type { SpectrumGuide } from "@/panel/spectraPath";
import { formatValue, unitSymbol } from "@/plots/units";
import { cn } from "@/ui/utils";

import { strongestBand } from "./axisView";
import { ChoiceList, type Noun } from "./ChoiceList";
import { type PickerInput, usePickerInput } from "./pickerInput";
import { PositionOnSpectrum } from "./PositionOnSpectrum";
import { Proposal } from "./Proposal";
import { RegionsOnSpectrum } from "./RegionsOnSpectrum";
import {
  allowedColumns,
  blockOf,
  type Choice,
  choicesFrom,
  COLUMN_KINDS,
  columnLabel,
  columnRule,
  type InputColumn,
  namesIn,
  pickerOf,
  REPLICATE,
  rowChoices,
  rowLabels,
  trainAndTest,
  yesNo,
} from "./settingKinds";

export interface SettingPickerProps {
  /** Id of the control, for the field's label. */
  id: string;
  labelId: string;
  param: ParamSpec;
  value: unknown;
  allValues: ParamValues;
  /** Instead of the average spectrum of the input. */
  spectrum?: SpectrumGuide | null;
  hasError?: boolean;
  onPreview?: (value: unknown) => void;
  onCommit: (value: unknown) => void;
}

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

export function SettingPicker(props: SettingPickerProps) {
  const input = usePickerInput();
  const { id, labelId, param, value, hasError, onCommit, onPreview = () => undefined } = props;
  const spectrum = props.spectrum ?? input.spectrum;
  const kind = pickerOf(param);
  switch (kind) {
    case null:
      return null;
    case "regions":
      return (
        <RegionsOnSpectrum
          id={id}
          labelId={labelId}
          value={value}
          spectrum={spectrum}
          // Integration and the map keep one result per region.
          joined={!["explore.integrate", "plot.spectral_map"].includes(blockOf(param))}
          hasError={hasError}
          onPreview={onPreview}
          onCommit={onCommit}
        />
      );
    case "position":
      return <Position {...props} spectrum={spectrum} input={input} />;
    case "column":
      return <OneColumn {...props} input={input} />;
    case "columns":
      return <SeveralColumns {...props} input={input} />;
    case "value":
      return <OneValue {...props} input={input} />;
    default:
      return <SeveralValues {...props} kind={kind} input={input} />;
  }
}

type PickProps = SettingPickerProps & { input: PickerInput };

/** Nothing to choose from: no data is connected or has run, or it is too large to read here. */
const isTyped = ({ status }: PickerInput, choices: number) =>
  choices === 0 && (status === "none" || status === "not_run" || status === "failed");

/** The names are typed. */
function Typed({
  id,
  labelId,
  value,
  hasError,
  onCommit,
  one = false,
}: SettingPickerProps & { one?: boolean }) {
  const { t } = useTranslation();
  return (
    <input
      id={id}
      aria-labelledby={labelId}
      type="text"
      value={textOf(value)}
      aria-invalid={hasError}
      placeholder={
        one
          ? t("panel.pick.typed_one", { defaultValue: "Name of the column" })
          : t("panel.pick.typed")
      }
      onChange={(event) => {
        onCommit(event.target.value);
      }}
      className={cn(FIELD, "w-full cursor-text", hasError && "border-state-error")}
    />
  );
}

function Position({
  id,
  labelId,
  param,
  value,
  hasError,
  spectrum,
  input,
  onPreview = () => undefined,
  onCommit,
}: PickProps & { spectrum: SpectrumGuide | null }) {
  const ends = spectrum === null ? [] : [spectrum.axis[0], spectrum.axis.at(-1)];
  const [a = 0, b = 0] = ends;
  const outside = typeof value === "number" && (value < Math.min(a, b) || value > Math.max(a, b));
  // The schema's default (0, or 0 to 1) is no place on a real axis.
  const untouched = value === param.default && spectrum !== null && input.status !== "loading";
  const start =
    spectrum === null
      ? null
      : param.param_id === "start"
        ? Math.min(a, b)
        : param.param_id === "stop"
          ? Math.max(a, b)
          : // A second position (`y_wavelength`) beside the first would compare a band with itself.
            param.param_id === "y_wavelength"
            ? (a + b) / 2
            : strongestBand(spectrum);
  const needed = param.param_id === "stop" ? value !== start : outside;
  return (
    <>
      <PositionOnSpectrum
        id={id}
        labelId={labelId}
        value={typeof value === "number" ? value : 0}
        spectrum={spectrum}
        hasError={hasError}
        onPreview={onPreview}
        onCommit={onCommit}
      />
      {untouched && needed && start !== null && (
        <Proposal
          name={`${formatValue(start)} ${unitSymbol(spectrum.unit)}`.trim()}
          onUse={() => {
            onCommit(start);
          }}
        />
      )}
    </>
  );
}

/** Names the data does not have stay, marked: the setting still holds them. */
function useColumnName() {
  const { t } = useTranslation();
  return (name: string, known: boolean) =>
    known ? columnLabel(name, t) : t("panel.column.missing", { name });
}

function OneColumn(props: PickProps) {
  const { id, param, value, allValues, hasError, input, onCommit } = props;
  const { t } = useTranslation();
  const nameOf = useColumnName();
  const rule = columnRule(param, allValues);
  const columns = allowedColumns(rule, input.columns);
  const name = textOf(value);
  const [first, second] = columns;
  // The block takes the first one by itself, so that one is shown.
  const shown = name === "" && rule.empty === "first" ? (first?.name ?? "") : name;
  const only = rule.empty === "choose" && second === undefined && name === "" ? first : undefined;
  // Until the values are read, a column of words may still be among the columns of numbers.
  const sure = only !== undefined && (!rule.numeric || only.numeric === true);
  if (isTyped(input, columns.length)) return <Typed {...props} one />;

  // One position of the spectrum may be written `1100` for the column `1100.0`.
  const inTable = (column: string) =>
    columns.some((c) => c.name === column) ||
    [column, `${column}.0`].some((c) => input.table?.[c] !== undefined);
  const known = inTable(shown) || namesIn(shown).every(inTable);
  const kinds = COLUMN_KINDS.filter((kind) => columns.some((c) => c.kind === kind));
  const options = (some: readonly InputColumn[]) =>
    some.map((c) => (
      <option key={c.name} value={c.name}>
        {columnLabel(c.name, t)}
      </option>
    ));
  const empty = { choose: "none", none: "off", auto: "auto", first: "none", all: "none" } as const;
  const select = (
    <select
      id={id}
      value={shown}
      disabled={columns.length === 0 && shown === ""}
      aria-invalid={hasError}
      onChange={(event) => {
        onCommit(event.target.value);
      }}
      className={cn(
        FIELD,
        "w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-60",
        hasError && "border-state-error",
      )}
    >
      {(rule.empty !== "first" || columns.length === 0) && (
        <option value="">
          {columns.length === 0 && input.status === "ready"
            ? t("panel.column.no_fit")
            : t(`panel.column.${empty[rule.empty]}`)}
        </option>
      )}
      {shown !== "" && !columns.some((c) => c.name === shown) && (
        <option value={shown}>
          {known
            ? namesIn(shown, inTable)
                .map((n) => columnLabel(n, t))
                .join(" \u00d7 ")
            : nameOf(shown, input.columns.length === 0)}
        </option>
      )}
      {kinds.length < 2
        ? options(columns)
        : kinds.map((kind) => (
            <optgroup key={kind} label={t(`panel.column.kind.${kind}`)}>
              {options(columns.filter((c) => c.kind === kind))}
            </optgroup>
          ))}
    </select>
  );
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {select}
      {/* The data could not be read, so a column may be missing from the list. */}
      {input.status === "failed" && <Typed {...props} id={`${id}-typed`} one />}
      {sure && (
        <Proposal
          name={columnLabel(only.name, t)}
          onUse={() => {
            onCommit(only.name);
          }}
        />
      )}
    </div>
  );
}

function SeveralColumns(props: PickProps) {
  const { id, labelId, param, value, allValues, input, onCommit } = props;
  const { t } = useTranslation();
  const nameOf = useColumnName();
  const rule = columnRule(param, allValues);
  const columns = allowedColumns(rule, input.columns);
  const selected = namesIn(textOf(value), (name) => columns.some((c) => c.name === name));
  const joined = takesCombinedGroups(param) || blockOf(param) === "data.select";
  const [first, second] = columns;
  const only =
    rule.empty === "choose" && selected.length === 0 && second === undefined ? first : undefined;
  if (isTyped(input, columns.length)) return <Typed {...props} />;
  if (columns.length === 0 && selected.length === 0) {
    return (
      <select id={id} disabled className={cn(FIELD, "w-full cursor-not-allowed opacity-60")}>
        <option>
          {t(input.status === "ready" ? "panel.column.no_fit" : "panel.pick.choose_columns")}
        </option>
      </select>
    );
  }
  const none =
    rule.empty === "all"
      ? t("panel.column.all_y")
      : rule.empty === "auto"
        ? t("panel.column.auto")
        : rule.empty === "none"
          ? t("panel.column.off")
          : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <ChoiceList
        id={id}
        labelId={labelId}
        noun="columns"
        choices={columns.map(({ name }) => ({ value: name, label: nameOf(name, true) }))}
        selected={selected}
        none={none}
        onChange={(next) => {
          onCommit(next.join(", "));
        }}
      />
      {input.status === "failed" && <Typed {...props} id={`${id}-typed`} />}
      {joined && selected.length > 1 && (
        <p className="text-muted-foreground text-xs">
          {t("panel.column.joined", {
            names: selected.map((name) => columnLabel(name, t)).join(" \u00d7 "),
          })}
        </p>
      )}
      {only !== undefined && (!rule.numeric || only.numeric === true) && (
        <Proposal
          name={columnLabel(only.name, t)}
          onUse={() => {
            onCommit(only.name);
          }}
        />
      )}
    </div>
  );
}

/** The labels of the rows in the column that the setting `value` belongs to. */
function OneValue(props: PickProps) {
  const { id, param, value, allValues, hasError, input, onCommit } = props;
  const { t } = useTranslation();
  const column = textOf(allValues["column"]);
  const names = namesIn(column, () => true);
  const labels = (input.table && rowLabels(input.table, names)) ?? [];
  const words = input.table && rowLabels(input.table, names, undefined, yesNo(t));
  const choices = choicesFrom(labels, words ?? undefined);
  const stored = textOf(value).trim();
  const known = choices.some((c) => c.value === stored);
  const pair = known ? null : trainAndTest(labels);
  const fitting = pair === null ? null : param.param_id === "test_value" ? pair.test : pair.train;
  if (input.status === "failed") return <Typed {...props} />;
  const select = (
    <select
      id={id}
      value={stored}
      disabled={choices.length === 0}
      aria-invalid={hasError}
      onChange={(event) => {
        onCommit(event.target.value);
      }}
      className={cn(
        FIELD,
        "w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-60",
        hasError && "border-state-error",
      )}
    >
      {!known && (
        <option value={stored}>
          {choices.length === 0
            ? column === "" && input.status === "ready"
              ? t("panel.pick.column_first")
              : stored
            : t("panel.column.missing", { name: stored })}
        </option>
      )}
      {choices.map((c) => (
        <option key={c.value} value={c.value}>
          {c.label}
        </option>
      ))}
    </select>
  );
  if (fitting === null) return select;
  return (
    <>
      {select}
      <Proposal
        name={choices.find((c) => c.value === fitting)?.label ?? fitting}
        onUse={() => {
          onCommit(fitting);
        }}
      />
    </>
  );
}

function SeveralValues(props: PickProps & { kind: "samples" | "rows" | "groups" | "values" }) {
  const { id, labelId, value, allValues, kind, input, onCommit } = props;
  const { t } = useTranslation();
  const { table, classColumn } = input;
  if (input.status === "failed") return <Typed {...props} />;

  let choices: Choice[] = [];
  let noun: Noun = "samples";
  let column = "";
  if (table !== null && kind === "rows") {
    choices = rowChoices(table);
    if (table["sample_id"] === undefined) noun = "points";
  } else if (table !== null && kind === "samples") {
    choices = choicesFrom(rowLabels(table, ["sample_id"]) ?? []);
  } else if (kind === "groups") {
    noun = "groups";
    const by = allValues["group_by"];
    column =
      by === "metadata"
        ? textOf(allValues["group_column"])
        : by === "classes"
          ? "class"
          : REPLICATE;
  } else if (kind === "values") {
    noun = "values";
    column = textOf(allValues["filter_column"]);
  }
  if (table !== null && column !== "") {
    const names = namesIn(column, (name) => table[name] !== undefined);
    choices = choicesFrom(
      rowLabels(table, names, classColumn) ?? [],
      rowLabels(table, names, classColumn, yesNo(t)) ?? undefined,
    );
  }
  const selected = namesIn(textOf(value));
  if (choices.length === 0 && selected.length === 0) {
    return (
      <select id={id} disabled className={cn(FIELD, "w-full cursor-not-allowed opacity-60")}>
        <option>
          {column === "" && (noun === "groups" || noun === "values")
            ? t("panel.pick.column_first")
            : t(input.status === "ready" ? "panel.pick.no_groups" : `panel.pick.choose_${noun}`)}
        </option>
      </select>
    );
  }
  const none =
    kind === "rows"
      ? t("panel.pick.drag")
      : kind === "groups"
        ? undefined
        : t("panel.pick.all_samples");
  return (
    <ChoiceList
      id={id}
      labelId={labelId}
      noun={noun}
      // Before the names are read, a stored one is not called missing.
      choices={table === null ? selected.map((v) => ({ value: v, label: v })) : choices}
      selected={selected}
      none={none}
      onChange={(next) => {
        onCommit(next.join(", "));
      }}
    />
  );
}
