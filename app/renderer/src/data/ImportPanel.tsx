// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportPanel.tsx — the import screen: the suggested column roles of a
// picked file, correctable before the import. A docked panel in the Inspector's place, never a
// modal (UI_GUIDE.md §0 C11).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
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
  useImport,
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

  // R127 (b): Esc closes like Cancel, and either gives focus back to the element that opened the
  // import (remembered when it opened), else to the Import button — never to `body`.
  const panel = useRef<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const returnFocus = useCallback(() => {
    const back =
      opener.current ??
      document.querySelector<HTMLElement>(
        `[aria-label="${t("import.button").replaceAll('"', '\\"')}"]`,
      );
    back?.focus();
  }, [t]);
  const cancel = useCallback(() => {
    closeImport();
    returnFocus();
  }, [returnFocus]);
  useEffect(() => {
    // Remembered once, when the import opens: the autofocus lands inside the panel itself and the
    // opener is the element outside it (the Import button) that started the import.
    const active = document.activeElement;
    opener.current =
      useImport.getState().opener ??
      (active instanceof HTMLElement &&
      active !== document.body &&
      panel.current !== null &&
      !panel.current.contains(active)
        ? active
        : null);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [cancel]);

  const leftOutColumns = (() => {
    if (spectral === null) return [] as string[];
    const cols = preview.columns ?? [];
    const fromIdx = cols.indexOf(settings.from.trim());
    const toIdx = cols.indexOf(settings.to.trim());
    const origFrom = cols.indexOf(spectral.from);
    const origTo = cols.indexOf(spectral.to);
    if (fromIdx < 0 || toIdx < 0 || origFrom < 0 || origTo < 0) return [] as string[];
    const [lo, hi] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
    const [oLo, oHi] = origFrom <= origTo ? [origFrom, origTo] : [origTo, origFrom];
    const out: string[] = [];
    for (let i = oLo; i <= oHi; i++) {
      if (i < lo || i > hi) {
        const name = cols[i];
        if (name !== undefined) out.push(name);
      }
    }
    return out;
  })();
  const queryClient = useQueryClient();
  const commit = useMutation({
    mutationFn: () => commitImport(pending, settings),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["datasets", pending.projectId] });
      returnFocus(); // the panel closed with the import: the opener gets focus back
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
      ref={panel}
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
          {(preview.columns?.length ?? 0) > 0 && (preview.preview_rows?.length ?? 0) > 0 && (
            <section className="flex flex-col gap-1.5">
              <h3 className="text-xs font-semibold">{t("import.preview")}</h3>
              <div className="max-h-40 overflow-auto rounded-md border">
                <table className="min-w-full border-collapse text-xs">
                  <thead className="bg-surface-2 sticky top-0">
                    <tr>
                      {(preview.columns ?? []).slice(0, 12).map((name, idx) => (
                        <th
                          key={`${String(idx)}-${name}`}
                          className={`max-w-24 truncate border-b px-2 py-1 text-left font-medium ${
                            name.trim() !== "" && Number.isFinite(Number(name))
                              ? "font-mono tabular-nums"
                              : ""
                          }`}
                          title={name}
                        >
                          {name}
                        </th>
                      ))}
                      {(preview.columns?.length ?? 0) > 12 && (
                        <th className="border-b px-2 py-1 text-left font-medium">…</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {(preview.preview_rows ?? []).slice(0, 8).map((row, i) => (
                      <tr key={i} className="odd:bg-surface">
                        {row.slice(0, 12).map((cell, j) => (
                          <td
                            key={j}
                            className="max-w-24 truncate border-b px-2 py-1 font-mono tabular-nums"
                            title={cell}
                          >
                            {cell}
                          </td>
                        ))}
                        {row.length > 12 && <td className="border-b px-2 py-1">…</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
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
                <p role="status" className="text-state-warning text-xs tabular-nums">
                  {leftOutColumns.length > 0
                    ? t("import.range_changed_columns", {
                        columns: leftOutColumns.slice(0, 8).join(", "),
                        more: leftOutColumns.length > 8 ? ` +${leftOutColumns.length - 8}` : "",
                      })
                    : t("import.range_changed")}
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
            <Button onClick={cancel} disabled={commit.isPending}>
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
