// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportPanel.tsx — the import screen: the suggested column roles of a
// picked file, correctable before the import. A docked panel in the Inspector's place, never a
// modal (UI_GUIDE.md §0 C11).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Schemas } from "@/api/client";
import { Button } from "@/ui/Button";

import {
  closeImport,
  COLUMN_ROLES,
  type ColumnRole,
  commitImport,
  importErrorText,
  type Pending,
  setRole,
  type Settings,
  suggestedColumns,
} from "./importData";

const FIELD =
  "bg-surface text-foreground focus-visible:outline-focus h-8 w-full min-w-0 rounded-md border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2";

const AXIS_UNITS: readonly Schemas["Roles"]["axis_unit"][] = ["nm", "cm-1", "um", "index"];
/** The signal kinds named in DATA_MODEL.md §4. */
const SIGNAL_UNITS = ["absorbance", "reflectance", "transmittance", "counts", "arbitrary"];

export function ImportPanel({ pending }: { pending: Pending }) {
  const { t } = useTranslation();
  const titleId = useId();
  const { preview } = pending;
  const spectral = preview.suggested_roles.spectral_columns;
  const [settings, setSettings] = useState<Settings>(() => ({
    name: pending.name,
    columns: suggestedColumns(preview.suggested_roles),
    from: spectral?.from ?? "",
    to: spectral?.to ?? "",
    axisUnit: AXIS_UNITS.find((u) => u === spectral?.axis_unit) ?? "index",
    signalUnit: "absorbance",
  }));
  const change = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
  };
  const queryClient = useQueryClient();
  const commit = useMutation({
    mutationFn: () => commitImport(pending, settings),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["datasets", pending.projectId] });
    },
  });

  const text = (field: "name" | "from" | "to", label: string) => (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">
      {label}
      <input
        autoFocus={field === "name"} // the panel opens on a button press: move the keyboard into it
        className={field === "name" ? FIELD : `${FIELD} font-mono tabular-nums`}
        value={settings[field]}
        onChange={(event) => {
          change({ [field]: event.target.value });
        }}
      />
    </label>
  );

  return (
    <aside
      aria-labelledby={titleId}
      className="bg-surface z-(--z-panel) flex h-full w-80 shrink-0 flex-col border-l"
    >
      <div className="border-b p-3">
        <h2 id={titleId} className="text-sm font-semibold">
          {t("import.title")}
        </h2>
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("import.shape", { rows: preview.n_rows, columns: preview.n_columns })}
        </p>
      </div>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          commit.mutate();
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
          {preview.warnings.map((w) => (
            <p key={w.code} role="status" className="text-state-warning text-xs tabular-nums">
              {t(`import.warnings.${w.code}`, { ...w.params, defaultValue: w.code })}
            </p>
          ))}
          {spectral === null && (
            <p role="alert" className="text-state-error text-xs">
              {t("import.no_spectra")}
            </p>
          )}
          {text("name", t("import.name"))}
          {settings.columns.length > 0 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-xs font-semibold">{t("import.columns")}</legend>
              {settings.columns.map((column) => (
                <label
                  key={column.name}
                  className="grid grid-cols-[minmax(0,1fr)_12rem] items-center gap-2 text-xs"
                >
                  <span className="truncate font-mono" title={column.name}>
                    {column.name}
                  </span>
                  <select
                    aria-label={column.name}
                    className={FIELD}
                    value={column.role}
                    onChange={(event) => {
                      const role = event.target.value as ColumnRole;
                      change({ columns: setRole(settings.columns, column.name, role) });
                    }}
                  >
                    {COLUMN_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {t(`import.role.${role}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
          )}
          {spectral !== null && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-xs font-semibold">{t("import.spectra")}</legend>
              <p className="text-muted-foreground text-xs tabular-nums">
                {t("import.spectra_found", {
                  total: spectral.count,
                  from: spectral.from,
                  to: spectral.to,
                })}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {text("from", t("import.from"))}
                {text("to", t("import.to"))}
              </div>
              {(settings.from.trim() !== spectral.from || settings.to.trim() !== spectral.to) && (
                <p role="status" className="text-state-warning text-xs">
                  {t("import.range_changed")}
                </p>
              )}
              <label className="flex flex-col gap-1 text-xs font-medium">
                {t("import.axis_unit")}
                <select
                  className={FIELD}
                  value={settings.axisUnit}
                  onChange={(event) => {
                    change({ axisUnit: event.target.value as Settings["axisUnit"] });
                  }}
                >
                  {AXIS_UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {t(`import.axis.${unit}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                {t("import.signal_unit")}
                <select
                  className={FIELD}
                  value={settings.signalUnit}
                  onChange={(event) => {
                    change({ signalUnit: event.target.value });
                  }}
                >
                  {SIGNAL_UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {t(`plots.signal_${unit}`)}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
          )}
        </div>
        <div className="flex flex-col gap-2 border-t p-3">
          {commit.error !== null && (
            <p role="alert" className="text-state-error text-xs tabular-nums">
              {importErrorText(commit.error, t)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={closeImport} disabled={commit.isPending}>
              {t("import.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={spectral === null || settings.name.trim() === "" || commit.isPending}
            >
              {t("import.submit")}
            </Button>
          </div>
        </div>
      </form>
    </aside>
  );
}
