// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.tsx — the quiet "CPU 15% RAM 66%" of the top bar
// (plan_phase7.md §2.2; DATA_MODEL.md §8.6). It stands out only while the memory is almost full: a
// busy CPU is what a run is for. A click shows the details, the cores to use and the runs.
import * as Dialog from "@radix-ui/react-dialog";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";

import { useSystemUsage } from "@/state/run";

import { clampPercent, ramPercent, usageRows } from "./format";
import { CoresControl, JobsPanel } from "./JobsPanel";

const ALMOST_FULL = 90;

export function ResourceMeter() {
  const { t } = useTranslation();
  const usage = useSystemUsage((s) => s.usage);
  const [open, setOpen] = useState(false);

  const cpu = usage === null ? null : clampPercent(usage.cpu_percent);
  const ram = usage === null ? null : ramPercent(usage.ram_used_bytes, usage.ram_total_bytes);
  const full = ram !== null && ram > ALMOST_FULL;
  const parts = [
    { id: "meter-cpu", label: t("meter.cpu"), percent: cpu, high: false },
    { id: "meter-ram", label: t("meter.ram"), percent: ram, high: full },
  ];
  // U18: one button with one name, which holds what it shows (WCAG 2.5.3).
  const shown = parts
    .map(({ label, percent }) => `${label} ${percent === null ? "—" : `${String(percent)}%`}`)
    .join(" ");
  const note =
    usage === null ? ` (${t("meter.waiting")})` : full ? ` (${t("meter.high_suffix")})` : "";

  return (
    <Dialog.Root modal={false} open={open} onOpenChange={setOpen}>
      <div data-testid="resource-meter" className="relative shrink-0">
        <Dialog.Trigger
          aria-label={`${t("meter.group_label")}: ${shown}${note}`}
          title={full ? `${t("meter.ram")}: ${t("meter.high_suffix")}` : t("meter.group_label")}
          className={`hover:bg-surface-2 focus-visible:outline-focus h-8 cursor-pointer space-x-2 rounded-md border px-2 text-xs whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 ${
            full ? "border-state-warning" : "border-transparent"
          }`}
        >
          {parts.map(({ id, label, percent, high }, i) => (
            <Fragment key={id}>
              {i > 0 && " "}
              <span
                data-testid={id}
                data-warning={high}
                className={high ? "text-state-warning font-semibold" : "text-muted-foreground"}
              >
                {label} {/* 4ch holds "100%": a new value never moves the bar (C16). */}
                <span className="inline-block w-[4ch] text-right font-mono tabular-nums">
                  {percent === null ? "—" : `${String(percent)}%`}
                </span>
              </span>
            </Fragment>
          ))}
        </Dialog.Trigger>
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault(); // it is opened to read: no control in it is chosen yet
            (event.currentTarget as HTMLElement).focus();
          }}
          data-layer="float"
          className="bg-surface text-foreground shadow-float absolute top-full right-0 z-(--z-popover) mt-1 max-h-[70vh] w-[min(24rem,calc(100vw-6rem))] overflow-y-auto rounded-lg border p-1 outline-none"
        >
          <div className="flex flex-col gap-2 p-2 text-xs">
            <Dialog.Title className="font-semibold">{t("meter.group_label")}</Dialog.Title>
            {usage === null ? (
              <p className="text-muted-foreground">{t("meter.waiting")}</p>
            ) : (
              <dl className="flex flex-col gap-1 tabular-nums">
                {usageRows(usage, t).map(({ label, value }, i) => (
                  <div key={i} className="flex justify-between gap-4">
                    <dt className="text-muted-foreground min-w-0 break-words">{label}</dt>
                    <dd className="shrink-0">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <CoresControl />
          </div>
          <JobsPanel />
        </Dialog.Content>
      </div>
    </Dialog.Root>
  );
}
