// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotOptions.tsx — the options above a plot: what data it shows comes first, how it
// looks is folded away under "Style".
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

export function PlotOptions({ data, style }: { data: ReactNode; style?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div
        role="group"
        aria-label={t("plots.options.data", { defaultValue: "Data" })}
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5"
      >
        {data}
      </div>
      {style !== undefined && (
        <details className="min-w-0">
          <summary className="text-muted-foreground hover:text-foreground focus-visible:outline-focus w-fit cursor-default rounded-sm py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2">
            {t("plots.options.style", { defaultValue: "Style" })}
          </summary>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4">{style}</div>
        </details>
      )}
    </div>
  );
}

export function OptionSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs">
      <label htmlFor={id} className="text-muted-foreground whitespace-nowrap">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 min-w-0 rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function OptionCheck({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="text-foreground flex min-h-8 items-center gap-1.5 text-xs">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="accent-primary focus-visible:outline-focus size-4 focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      {label}
    </label>
  );
}
