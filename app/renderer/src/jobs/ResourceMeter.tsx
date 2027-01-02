// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.tsx — the "CPU 15% RAM 66%" pill of the top bar, each with a
// small bar (plan_phase7.md §2.2; DATA_MODEL.md §8.6). A bar turns amber when busy; the pill stands
// out when the CPU or memory is almost full. A click shows the details, the cores to use and the runs.
import * as Popover from "@radix-ui/react-popover";
import { Fragment, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useSystemUsage } from "@/state/run";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";

import { clampPercent, ramPercent, usageRows } from "./format";
import { CoresControl, JobsPanel } from "./JobsPanel";

const WARNING_THRESHOLD = 90;
/** From here on a bar is amber. */
const BUSY_THRESHOLD = 75;

export function ResourceMeter() {
  const { t } = useTranslation();
  const usage = useSystemUsage((s) => s.usage);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOutsidePointerDown(open, [trigger, content], () => {
    setOpen(false);
  });
  const isTriggerOrPage = (target: EventTarget | null): boolean =>
    !(target instanceof Node) ||
    target === document.body ||
    target === document.documentElement ||
    target === document ||
    trigger.current?.contains(target) === true;

  const cpu = usage === null ? null : clampPercent(usage.cpu_percent);
  const ram = usage === null ? null : ramPercent(usage.ram_used_bytes, usage.ram_total_bytes);
  const gpus = usage?.gpus ?? [];
  const parts = [
    { id: "meter-cpu", label: t("meter.cpu"), percent: cpu },
    { id: "meter-ram", label: t("meter.ram"), percent: ram },
    ...gpus.map((gpu, i) => ({
      id: `meter-gpu-${String(i)}`,
      label:
        gpus.length > 1
          ? t("meter.gpu_indexed", { index: i + 1, defaultValue: "GPU {{index}}" })
          : t("meter.gpu", { defaultValue: "GPU" }),
      percent: clampPercent(gpu.util_percent),
    })),
  ].map((part) => ({
    ...part,
    high: part.percent !== null && part.percent > WARNING_THRESHOLD,
  }));
  const warn = parts.some((part) => part.high);
  // U18: one button with one name, which holds what it shows (WCAG 2.5.3).
  const shown = parts
    .map(({ label, percent }) => `${label} ${percent === null ? "—" : `${String(percent)}%`}`)
    .join(" ");
  const note =
    usage === null ? ` (${t("meter.waiting")})` : warn ? ` (${t("meter.high_suffix")})` : "";

  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
      <div data-testid="resource-meter" className="relative shrink-0">
        <Popover.Trigger asChild>
          <button
            ref={trigger}
            type="button"
            aria-label={`${t("meter.group_label")}: ${shown}${note}`}
            title={
              warn ? `${t("meter.group_label")}: ${t("meter.high_suffix")}` : t("meter.group_label")
            }
            className={`bg-surface hover:bg-hover focus-visible:outline-focus h-8 min-h-[32px] cursor-pointer space-x-2.5 rounded-[7px] border px-2.5 text-xs whitespace-nowrap shadow-(--shadow-control) focus-visible:outline-2 focus-visible:outline-offset-2 ${
              warn ? "border-state-warning" : "border-border"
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
                  {/* 22 × 4 px: the same number, to be seen without reading. */}
                  <span
                    aria-hidden
                    data-meter-bar
                    className="bg-slider-track ml-1.5 inline-block h-1 w-[22px] overflow-hidden rounded-full align-middle"
                  >
                    <span
                      className={`block h-full ${
                        percent !== null && percent >= BUSY_THRESHOLD
                          ? "bg-state-warning"
                          : "bg-primary"
                      }`}
                      style={{ width: `${String(percent ?? 0)}%` }}
                    />
                  </span>
                </span>
              </Fragment>
            ))}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            ref={content}
            aria-labelledby={titleId}
            onInteractOutside={(event) => {
              // A click on the trigger toggles the panel; on macOS a mouse click can leave focus on
              // the trigger or the page body. That is not a dismissal, or the click opens and closes
              // (or closes and reopens) in one gesture.
              const target = event.target;
              const original = event.detail.originalEvent;
              const onTrigger =
                target instanceof Node && trigger.current?.contains(target) === true;
              if (isTriggerOrPage(target) && (original.type !== "pointerdown" || onTrigger)) {
                event.preventDefault();
              }
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault(); // it is opened to read: no control in it is chosen yet
              (event.currentTarget as HTMLElement).focus();
            }}
            data-layer="float"
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            className="popover-pop bg-surface text-foreground shadow-float z-(--z-popover) max-h-(--radix-popover-content-available-height) w-[min(24rem,calc(100vw-1rem))] overflow-y-auto rounded-lg border p-1 outline-none"
          >
            <div className="flex flex-col gap-2 p-2 text-xs">
              <h3 id={titleId} className="font-semibold">
                {t("meter.group_label")}
              </h3>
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
          </Popover.Content>
        </Popover.Portal>
      </div>
    </Popover.Root>
  );
}
