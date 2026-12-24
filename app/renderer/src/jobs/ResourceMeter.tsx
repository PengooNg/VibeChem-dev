// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.tsx — the CPU · RAM (· GPU) chip of the top bar
// (plan_phase7.md §2.2; DATA_MODEL.md §8.6). A click shows the usage, the cores and the runs.
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";

import { useShowTips } from "@/settings/appSettings";
import { useSystemUsage } from "@/state/run";

import { clampPercent, formatUsageTooltip, ramPercent, usageLines } from "./format";
import { JobsPanel } from "./JobsPanel";

const WARNING_THRESHOLD = 90;

export function ResourceMeter() {
  const { t } = useTranslation();
  const usage = useSystemUsage((s) => s.usage);
  const tips = useShowTips((s) => s.showStudentTips);
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);

  const gpus = usage?.gpus ?? [];
  const parts = [
    {
      id: "meter-cpu",
      label: t("meter.cpu"),
      percent: usage === null ? null : clampPercent(usage.cpu_percent),
    },
    {
      id: "meter-ram",
      label: t("meter.ram"),
      percent: usage === null ? null : ramPercent(usage.ram_used_bytes, usage.ram_total_bytes),
    },
    ...gpus.map((gpu, i) => ({
      id: `meter-gpu-${String(i)}`,
      label: gpus.length > 1 ? t("meter.gpu_indexed", { index: i + 1 }) : t("meter.gpu"),
      percent: clampPercent(gpu.util_percent),
    })),
  ].map((part) => ({ ...part, high: part.percent !== null && part.percent > WARNING_THRESHOLD }));
  // U18: one button with one name, which says what the chip shows.
  const name = parts
    .map(({ label, percent, high }) => {
      if (percent === null) return t("meter.aria_waiting", { label });
      const value = t("meter.aria_value", { label, percent });
      return high ? `${value} (${t("meter.high_suffix")})` : value;
    })
    .join(" · ");

  return (
    <Dialog.Root modal={false} open={open} onOpenChange={setOpen}>
      <div data-testid="resource-meter" className="relative shrink-0">
        <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>
          <Tooltip.Root open={tip && tips && !open} onOpenChange={setTip}>
            <Tooltip.Trigger asChild>
              <Dialog.Trigger
                aria-label={`${t("meter.group_label")}: ${name}`}
                className="hover:bg-surface-2 focus-visible:outline-focus text-muted-foreground h-8 cursor-pointer rounded-md border px-2 text-xs whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {parts.map(({ id, label, percent, high }, i) => (
                  <Fragment key={id}>
                    {i > 0 && " · "}
                    <span
                      data-testid={id}
                      data-warning={high}
                      className={high ? "text-state-warning font-semibold" : undefined}
                    >
                      {label} {/* 4ch holds "100%": a new value never moves the bar (C16). */}
                      <span
                        aria-hidden={percent === null ? true : undefined}
                        className={`inline-block text-right font-mono tabular-nums ${
                          percent === null ? "w-auto px-0.5" : "w-[4ch]"
                        }`}
                      >
                        {percent === null ? "—" : `${String(percent)}%`}
                      </span>
                    </span>
                  </Fragment>
                ))}
              </Dialog.Trigger>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                sideOffset={6}
                collisionPadding={8}
                className="bg-surface text-foreground border-border z-(--z-tooltip) max-w-xl rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums shadow-float"
              >
                {formatUsageTooltip(usage, t)}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </Tooltip.Provider>
        <Dialog.Content
          aria-describedby={undefined}
          data-layer="float"
          className="bg-surface text-foreground shadow-float absolute top-full right-0 z-(--z-popover) mt-1 max-h-[70vh] w-[min(28rem,calc(100vw-6rem))] overflow-y-auto rounded-lg border p-1 outline-none"
        >
          <div className="flex flex-col gap-1 p-2 text-xs">
            <Dialog.Title className="font-semibold">{t("meter.group_label")}</Dialog.Title>
            <ul className="text-muted-foreground font-mono tabular-nums">
              {usageLines(usage, t).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
          <JobsPanel />
        </Dialog.Content>
      </div>
    </Dialog.Root>
  );
}
