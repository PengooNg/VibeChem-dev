// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.tsx — top-bar battery-style CPU / RAM / GPU meters
// (TASKS.md T4.09c; DATA_MODEL.md §8.6; UI_GUIDE.md §0 C1/C2/C3/C6/C7/C8/C13/C16, §5).
import * as Tooltip from "@radix-ui/react-tooltip";
import { useTranslation } from "react-i18next";

import { useShowTips } from "@/settings/appSettings";
import { useSystemUsage } from "@/state/run";

import { clampPercent, formatUsageTooltip, ramPercent } from "./format";

const WARNING_THRESHOLD = 90;

interface MeterBarProps {
  id: string;
  label: string;
  percent: number | null;
  tooltip: string;
  highSuffix: string;
  ariaLabel: string;
}

function MeterBar({ id, label, percent, tooltip, highSuffix, ariaLabel }: MeterBarProps) {
  const high = percent !== null && percent > WARNING_THRESHOLD;
  const ratio = percent === null ? 0 : Math.max(0, Math.min(1, percent / 100));
  const display = percent === null ? "—" : `${String(percent)}%`;
  const accessibleName = high ? `${ariaLabel} (${highSuffix})` : ariaLabel;
  // The tooltip breaks the usage down; it stays shut while the student tips are off.
  const tips = useShowTips((s) => s.showStudentTips);

  return (
    <Tooltip.Root key={String(tips)} {...(tips ? {} : { open: false })}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          data-testid={id}
          data-warning={high ? "true" : "false"}
          aria-label={accessibleName}
          className="hover:bg-surface-2 focus-visible:outline-focus inline-flex h-8 min-w-8 cursor-default items-center gap-1.5 rounded-sm px-1.5 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <span className="text-muted-foreground text-[11px] font-medium whitespace-nowrap">
            {label}
          </span>
          <span className="inline-flex items-center" aria-hidden="true">
            <span
              className={`bg-surface-2 relative inline-flex h-2.5 w-6 overflow-hidden rounded-[2px] border p-px ${
                high ? "border-state-warning" : "border-node-border"
              }`}
            >
              <span
                className={`h-full w-full origin-left rounded-[1px] transition-transform duration-(--dur-1) ease-(--ease-out) motion-reduce:transition-none ${
                  high ? "bg-state-warning" : "bg-muted-foreground"
                }`}
                style={{ transform: `scaleX(${String(ratio)})` }}
              />
            </span>
            <span
              className={`h-1.5 w-[2px] rounded-r-[1px] ${
                high ? "bg-state-warning" : "bg-node-border"
              }`}
            />
          </span>
          <span
            className={`w-[4ch] text-right font-mono text-[11px] leading-none tabular-nums ${
              high ? "text-state-warning font-semibold" : "text-muted-foreground"
            }`}
          >
            {display}
          </span>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          collisionPadding={8}
          className="bg-surface text-foreground border-border z-(--z-tooltip) max-w-xl rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums shadow-float"
        >
          {tooltip}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function ResourceMeter() {
  const { t } = useTranslation();
  const usage = useSystemUsage((s) => s.usage);
  const tooltip = formatUsageTooltip(usage, t);
  const highSuffix = t("meter.high_suffix");

  const cpuPct = usage === null ? null : clampPercent(usage.cpu_percent);
  const ramPct = usage === null ? null : ramPercent(usage.ram_used_bytes, usage.ram_total_bytes);
  const gpus = usage?.gpus ?? [];

  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>
      <div
        role="group"
        aria-label={t("meter.group_label")}
        data-testid="resource-meter"
        className="flex shrink-0 items-center gap-0.5"
      >
        <MeterBar
          id="meter-cpu"
          label={t("meter.cpu")}
          percent={cpuPct}
          tooltip={tooltip}
          highSuffix={highSuffix}
          ariaLabel={
            cpuPct === null
              ? t("meter.aria_waiting", { label: t("meter.cpu") })
              : t("meter.aria_value", { label: t("meter.cpu"), percent: cpuPct })
          }
        />
        <MeterBar
          id="meter-ram"
          label={t("meter.ram")}
          percent={ramPct}
          tooltip={tooltip}
          highSuffix={highSuffix}
          ariaLabel={
            ramPct === null
              ? t("meter.aria_waiting", { label: t("meter.ram") })
              : t("meter.aria_value", { label: t("meter.ram"), percent: ramPct })
          }
        />
        {gpus.map((gpu, idx) => {
          const gpuLabel =
            gpus.length > 1 ? t("meter.gpu_indexed", { index: idx + 1 }) : t("meter.gpu");
          const gpuPct = clampPercent(gpu.util_percent);
          return (
            <MeterBar
              key={`${gpu.name}-${String(idx)}`}
              id={`meter-gpu-${String(idx)}`}
              label={gpuLabel}
              percent={gpuPct}
              tooltip={tooltip}
              highSuffix={highSuffix}
              ariaLabel={t("meter.aria_value", { label: gpuLabel, percent: gpuPct })}
            />
          );
        })}
      </div>
    </Tooltip.Provider>
  );
}
