// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/CombinedGroupPicker.tsx — the `group_column` of a grouping block: one
// metadata column, or several combined into one label (plan_phase7.md §7.6, DATA_MODEL.md §4.2).
//
// The value stays the block's own comma-separated text. The chips and the text box both edit it, so
// a column can be named before any data is connected.
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

/** The replicate groups of the dataset, in the place of a column name. */
const REPLICATE = "__replicate__";

export interface CombinedGroupPickerProps {
  /** Id of the text box, for the field's label. */
  id: string;
  /** Comma-separated column names, e.g. `"Cultivar, Farm"` or `"__replicate__, Farm"`. */
  value: string;
  availableColumns: readonly string[];
  hasReplicates?: boolean;
  hasError?: boolean;
  onChange: (next: string) => void;
}

export function CombinedGroupPicker({
  id,
  value,
  availableColumns,
  hasReplicates = false,
  hasError = false,
  onChange,
}: CombinedGroupPickerProps) {
  const { t } = useTranslation();
  const selected = [...new Set(value.split(",").map((name) => name.trim()))].filter(
    (name) => name !== "",
  );
  const nameOf = (name: string) =>
    name === REPLICATE
      ? t("inspector.group_picker.replicate", { defaultValue: "Replicate" })
      : name;
  const choices = [
    ...(hasReplicates ? [REPLICATE] : []),
    ...new Set(availableColumns.filter((name) => name !== REPLICATE)),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {choices.length > 0 && (
        <div
          role="group"
          aria-label={t("inspector.group_picker.columns", { defaultValue: "Group by columns" })}
          className="flex flex-wrap gap-1.5"
        >
          {choices.map((name) => {
            const on = selected.includes(name);
            // The comma separates names, so such a column cannot be written in the value.
            const unusable = name.includes(",");
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                disabled={unusable}
                title={
                  unusable
                    ? t("inspector.group_picker.comma", {
                        defaultValue: "A column with a comma in its name cannot be used here.",
                      })
                    : undefined
                }
                onClick={() => {
                  onChange(
                    (on ? selected.filter((n) => n !== name) : [...selected, name]).join(", "),
                  );
                }}
                className={cn(
                  "hover:bg-surface-2 focus-visible:outline-focus inline-flex min-h-8 max-w-full min-w-8 cursor-pointer items-center justify-center gap-1 rounded-md border px-2 text-xs transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45",
                  on && "border-primary bg-surface-2 text-primary font-medium",
                )}
              >
                {on && <Check aria-hidden size={12} className="shrink-0" />}
                <span className="min-w-0 break-words">{nameOf(name)}</span>
              </button>
            );
          })}
        </div>
      )}
      <input
        id={id}
        type="text"
        value={value}
        aria-invalid={hasError}
        aria-describedby={`${id}-preview`}
        placeholder={t("inspector.group_picker.placeholder", {
          defaultValue: "Column names, separated by commas",
        })}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(
          "bg-surface text-foreground focus-visible:outline-focus h-8 w-full cursor-text rounded-md border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2",
          hasError && "border-state-error",
        )}
      />
      <p id={`${id}-preview`} className="text-muted-foreground text-xs">
        {selected.length === 0 ? (
          t("inspector.group_picker.none", { defaultValue: "No column chosen yet." })
        ) : (
          <>
            {t("inspector.group_picker.preview", { defaultValue: "Groups:" })}{" "}
            <span
              data-testid="group-preview"
              className="bg-surface-2 text-foreground inline-block max-w-full rounded-sm border px-1.5 py-0.5 break-words"
            >
              {selected.map(nameOf).join(" × ")}
            </span>
          </>
        )}
      </p>
    </div>
  );
}
