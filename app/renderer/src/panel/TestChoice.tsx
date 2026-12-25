// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/TestChoice.tsx — how a test of a Validation block divides the samples: the
// kind of folds, or how the test set is drawn (plan_phase7.md §6.3).
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { FIELD, FOCUS } from "./FieldRow";
import { NumberField } from "./NumberControls";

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
  /** For `by_group`: the column that names the groups; without one the replicates are the groups. */
  group_column?: string;
}

export interface FoldChoice {
  scheme: FoldScheme;
  /** For `from_column`. */
  column: string;
}

function Labelled(props: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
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
          className={cn(FIELD, "w-full cursor-pointer")}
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
  label?: string;
  /** What no column means; by default that one must be chosen. */
  none?: string;
  columns: readonly string[];
  value: string;
  onChange: (column: string) => void;
}) {
  const { t } = useTranslation();
  const none =
    props.none ?? t("panel.validation.choose_column", { defaultValue: "Choose a column" });
  // A column the data no longer has stays visible instead of looking like another one.
  const names = [...new Set([props.value, ...props.columns])].filter((name) => name !== "");
  return (
    <Select
      label={props.label ?? t("panel.validation.column", { defaultValue: "Column" })}
      value={props.value}
      options={[["", none], ...names.map((name) => [name, name] as const)]}
      onChange={props.onChange}
    />
  );
}

/** Moves freely; the new share counts when the slider is let go. An exact one can be typed. */
function ShareSlider({ share, onChange }: { share: number; onChange: (share: number) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<number | null>(null);
  /** A typed number that is no share of the samples stays in the field, marked. */
  const [refused, setRefused] = useState<number | null>(null);
  const stored = Number((share * 100).toPrecision(10));
  const percent = draft ?? stored;
  const label = t("panel.validation.share", { defaultValue: "Share held out" });
  const save = (next: number) => {
    setRefused(null);
    if (next !== stored) onChange(Number((next / 100).toPrecision(10)));
  };
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    save(draft);
  };
  return (
    <Labelled label={label}>
      {(id) => (
        <>
          <span className="flex h-8 items-center gap-2">
            <input
              id={id}
              type="range"
              min={5}
              max={80}
              step={1}
              value={percent}
              aria-valuetext={`${String(percent)} %`}
              onChange={(event) => {
                setRefused(null);
                setDraft(Number(event.target.value));
              }}
              onPointerUp={commit}
              onPointerCancel={commit}
              onKeyUp={commit}
              onBlur={commit}
              className={cn("accent-primary h-8 min-w-0 flex-1 cursor-pointer", FOCUS)}
            />
            <NumberField
              aria-label={label}
              value={refused ?? percent}
              hasError={refused !== null}
              unit="%"
              className="w-[9ch] shrink-0 text-right"
              onCommit={(next) => {
                if (next === null) return;
                if (next > 0 && next < 100) save(next);
                else setRefused(next);
              }}
            />
          </span>
          {refused !== null && (
            <p role="alert" className="text-state-error text-xs">
              {t(`errors.block.param_invalid_reason.${refused <= 0 ? "below_min" : "above_max"}`)}
            </p>
          )}
        </>
      )}
    </Labelled>
  );
}

/** The test set, or a share of the samples. */
export function TestSetSettings({
  choice,
  columns,
  onChange,
}: {
  choice: TestSetChoice;
  /** Metadata columns to choose from. */
  columns: readonly string[];
  onChange: (choice: TestSetChoice) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Select
        label={t("panel.validation.test_method")}
        value={choice.method}
        options={(Object.keys(TEST_METHODS) as TestMethod[]).map((method) => [
          method,
          t(method === "from_column" ? "panel.validation.from_column" : TEST_METHODS[method]),
        ])}
        onChange={(method) => {
          onChange({ ...choice, method });
        }}
      />
      {choice.method === "from_column" ? (
        <ColumnSelect
          columns={columns}
          value={choice.column}
          onChange={(column) => {
            onChange({ ...choice, column });
          }}
        />
      ) : (
        <>
          {choice.method === "by_group" && (
            <ColumnSelect
              label={t("panel.validation.group_column", { defaultValue: "Group column" })}
              none={t("panel.column.replicate", { defaultValue: "Replicate" })}
              columns={columns}
              value={choice.group_column ?? ""}
              onChange={(group_column) => {
                onChange({ ...choice, group_column });
              }}
            />
          )}
          <ShareSlider
            share={choice.share}
            onChange={(share) => {
              onChange({ ...choice, share });
            }}
          />
        </>
      )}
    </>
  );
}

export function FoldSettings({
  choice,
  columns,
  onChange,
}: {
  choice: FoldChoice;
  columns: readonly string[];
  onChange: (choice: FoldChoice) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Select
        label={t("panel.validation.scheme")}
        value={choice.scheme}
        options={(Object.keys(FOLD_SCHEMES) as FoldScheme[]).map((scheme) => [
          scheme,
          t(FOLD_SCHEMES[scheme] ?? "panel.validation.from_column"),
        ])}
        onChange={(scheme) => {
          onChange({ ...choice, scheme });
        }}
      />
      {choice.scheme === "from_column" && (
        <ColumnSelect
          columns={columns}
          value={choice.column}
          onChange={(column) => {
            onChange({ ...choice, column });
          }}
        />
      )}
    </>
  );
}
