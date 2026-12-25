// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/ChoiceList.tsx — several samples, groups, values or columns, picked
// from what the data has. The value stays the comma-separated text the block takes.
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { type ClipboardEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { FIELD, FOCUS } from "@/panel/FieldRow";
import { cn } from "@/ui/utils";

import { type Choice, pastedItems } from "./settingKinds";
import { CHIP, LINK_BUTTON } from "./styles";

/** Up to so many choices all stand in the panel; more are searched in a list. */
const FEW = 12;
/** Rows added to a long list at a time. */
const PAGE = 100;
/** Chosen names shown while the list is closed. */
const MAX_CHIPS = 6;
/** Pasted names that were not found, written out. */
const MAX_NAMED = 5;

export interface ToggleChipsProps {
  labelId?: string;
  choices: readonly Choice[];
  selected: readonly string[];
  onChange: (selected: string[]) => void;
}

/** Every choice as a button that is pressed or not. */
export function ToggleChips({ labelId, choices, selected, onChange }: ToggleChipsProps) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
      {choices.map(({ value, label }) => {
        const on = selected.includes(value);
        // The comma separates names, so such a name cannot be stored.
        const unusable = value.includes(",");
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            disabled={unusable}
            title={unusable ? t("panel.pick.comma") : undefined}
            onClick={() => {
              onChange(on ? selected.filter((v) => v !== value) : [...selected, value]);
            }}
            className={cn(CHIP, on && "border-primary bg-surface-2 text-primary")}
          >
            {on && <Check aria-hidden size={12} className="shrink-0" />}
            <span className="min-w-0 break-words">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export type Noun = "samples" | "points" | "groups" | "values" | "columns";

export interface ChoiceListProps {
  /** Id of the button that opens a long list, for the field's label. */
  id: string;
  labelId: string;
  noun: Noun;
  choices: readonly Choice[];
  /** The stored names; one the data does not have is kept and marked. */
  selected: readonly string[];
  /** What none chosen means, beside the button. */
  none?: ReactNode;
  onChange: (selected: string[]) => void;
}

export function ChoiceList({
  id,
  labelId,
  noun,
  choices,
  selected,
  none,
  onChange,
}: ChoiceListProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [unknown, setUnknown] = useState<readonly string[]>([]);

  const labels = new Map(choices.map((c) => [c.value, c.label]));
  const gone = selected
    .filter((value) => !labels.has(value))
    .map((value) => ({ value, label: t("panel.column.missing", { name: value }) }));
  const all = [...gone, ...choices];
  if (all.length <= FEW) {
    return (
      <div className="flex flex-col gap-1">
        <ToggleChips labelId={labelId} choices={all} selected={selected} onChange={onChange} />
        {selected.length === 0 && none !== undefined && (
          <p className="text-muted-foreground text-xs">{none}</p>
        )}
      </div>
    );
  }

  const chosen = new Set(selected);
  const wanted = search.trim().toLowerCase();
  const found = all.filter((c) => c.label.toLowerCase().includes(wanted));
  const usable = found.filter((c) => !c.value.includes(","));
  const allFound = usable.length > 0 && usable.every((c) => chosen.has(c.value));

  const onPaste = (event: ClipboardEvent) => {
    const items = pastedItems(event.clipboardData.getData("text"));
    if (items.length < 2) return; // one name is searched for
    event.preventDefault();
    const byName = new Map(choices.map((c) => [c.label.toLowerCase(), c.value]));
    const values = items.map((item) => byName.get(item.toLowerCase()));
    setSearch("");
    setUnknown(items.filter((_, i) => values[i] === undefined));
    onChange([...new Set([...selected, ...values.filter((v) => v !== undefined)])]);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          id={id}
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            setOpen(!open);
          }}
          className={cn(
            "hover:bg-surface-2 inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border pr-3 pl-2 text-xs font-medium",
            FOCUS,
          )}
        >
          {open ? <ChevronDown aria-hidden size={16} /> : <ChevronRight aria-hidden size={16} />}
          {t(`panel.pick.choose_${noun}`)}
        </button>
        {selected.length === 0 ? (
          <span className="text-muted-foreground text-xs">{none}</span>
        ) : (
          <>
            <span role="status" className="text-xs tabular-nums">
              {t(`panel.pick.selected_${noun}`, { count: selected.length })}
            </span>
            <button
              type="button"
              onClick={() => {
                setUnknown([]);
                onChange([]);
              }}
              className={LINK_BUTTON}
            >
              {t("panel.pick.clear")}
            </button>
          </>
        )}
      </div>

      {!open && selected.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {selected.slice(0, MAX_CHIPS).map((value) => {
            const name = labels.get(value) ?? t("panel.column.missing", { name: value });
            return (
              <li key={value} className="max-w-full">
                <button
                  type="button"
                  aria-label={t("panel.pick.remove", { name })}
                  title={t("panel.pick.remove", { name })}
                  onClick={() => {
                    onChange(selected.filter((v) => v !== value));
                  }}
                  className={CHIP}
                >
                  <span className="min-w-0 truncate">{name}</span>
                  <X aria-hidden size={12} className="text-muted-foreground shrink-0" />
                </button>
              </li>
            );
          })}
          {selected.length > MAX_CHIPS && (
            <li className="text-muted-foreground self-center text-xs tabular-nums">
              {t("panel.pick.others", { count: selected.length - MAX_CHIPS })}
            </li>
          )}
        </ul>
      )}

      <div id={listId} hidden={!open} className={cn("flex-col gap-1", open && "flex")}>
        {open && (
          <>
            <input
              type="search"
              aria-label={t("panel.pick.search")}
              placeholder={t("panel.pick.search")}
              value={search}
              onPaste={onPaste}
              onChange={(event) => {
                setUnknown([]);
                setLimit(PAGE);
                setSearch(event.target.value);
              }}
              className={cn(FIELD, "w-full cursor-text")}
            />
            {unknown.length > 0 && (
              <p role="status" className="text-state-warning text-xs">
                {t("panel.pick.not_found", {
                  count: unknown.length,
                  names: unknown.slice(0, MAX_NAMED).join(", "),
                })}
              </p>
            )}
            {found.length === 0 ? (
              <p className="text-muted-foreground text-xs">{t("panel.pick.nothing")}</p>
            ) : (
              <div role="group" aria-labelledby={labelId} className="flex flex-col">
                <CheckRow
                  label={t("panel.pick.select_shown")}
                  checked={allFound}
                  partly={!allFound && usable.some((c) => chosen.has(c.value))}
                  className="border-b"
                  onChange={(on) => {
                    const shown = new Set(usable.map((c) => c.value));
                    onChange(
                      on
                        ? [...new Set([...selected, ...shown])]
                        : selected.filter((v) => !shown.has(v)),
                    );
                  }}
                />
                <div className="max-h-48 overflow-y-auto">
                  {found.slice(0, limit).map((c) => (
                    <CheckRow
                      key={c.value}
                      label={c.label}
                      checked={chosen.has(c.value)}
                      disabledWhy={c.value.includes(",") ? t("panel.pick.comma") : undefined}
                      onChange={(on) => {
                        onChange(
                          on ? [...selected, c.value] : selected.filter((v) => v !== c.value),
                        );
                      }}
                    />
                  ))}
                  {found.length > limit && (
                    <button
                      type="button"
                      onClick={() => {
                        setLimit(limit + PAGE);
                      }}
                      className={cn(LINK_BUTTON, "px-2")}
                    >
                      {t("panel.pick.more")}
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** A check box whose whole row can be clicked. */
function CheckRow({
  label,
  checked,
  partly = false,
  disabledWhy,
  className,
  onChange,
}: {
  label: string;
  checked: boolean;
  partly?: boolean;
  disabledWhy?: string;
  className?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      title={disabledWhy}
      className={cn(
        "hover:bg-surface-2 flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-xs",
        disabledWhy !== undefined && "cursor-not-allowed opacity-45",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabledWhy !== undefined}
        ref={(box) => {
          if (box !== null) box.indeterminate = partly;
        }}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className={cn("accent-primary size-4 shrink-0", FOCUS)}
      />
      <span className="min-w-0 truncate" title={label}>
        {label}
      </span>
    </label>
  );
}
