// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ChartReadout.tsx — the read-out over every chart. It keeps the room of its longest
// text, so the chart under it never moves (UI_GUIDE.md §0 C16).
import { useTranslation } from "react-i18next";

import { useAppPrefs } from "@/settings/appSettings";
import { withComma } from "@/viewers/format";

import type { ReadoutData } from "./readout";

interface ChartReadoutProps {
  /** `null` while the pointer is on no point. */
  readout: ReadoutData | null;
  /** The most values a read-out of this chart has. */
  values?: number | undefined;
  /** Shown while the pointer is on no point; the default says that the chart can be read. */
  hint?: string;
}

export function ChartReadout({ readout, values = 2, hint }: ChartReadoutProps) {
  const { t } = useTranslation();
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  return (
    <div
      data-readout
      aria-live="polite"
      style={{ minHeight: `${String(1 + Math.ceil(values / 2))}lh` }}
      className="text-muted-foreground min-w-0 text-xs"
    >
      {readout === null ? (
        <p>{hint ?? t("plots.exploration.hover_hint")}</p>
      ) : (
        <>
          {readout.name !== undefined && readout.name !== "" && (
            <p title={readout.name} className="text-foreground min-h-[1lh] truncate font-medium">
              {readout.name}
            </p>
          )}
          {/* Two fixed columns: a value that grows moves nothing, and the rows fit the room above. */}
          <dl className="grid grid-cols-[repeat(2,minmax(0,14rem))] gap-x-4 gap-y-0.5">
            {readout.values.map(([name, value], i) => (
              <div key={i} className="flex min-w-0 items-baseline gap-1.5">
                <dt title={name} className="truncate">
                  {name}
                </dt>{" "}
                <dd className="text-foreground shrink-0 font-mono tabular-nums">
                  {comma ? withComma(value) : value}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}
