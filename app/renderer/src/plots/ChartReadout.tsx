// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ChartReadout.tsx — the read-out over every chart. It keeps the room of its longest
// text, so the chart under it never moves (UI_GUIDE.md §0 C16).
//
// Whose point it is and where stand on the first line, what is read there on the next.
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useAppPrefs } from "@/settings/appSettings";
import { withComma } from "@/viewers/format";

import type { ReadoutData, Reading } from "./readout";

interface ChartReadoutProps {
  /** `null` while the pointer is on no point. */
  readout: ReadoutData | null;
  /** The most values a read-out of this chart has. */
  values?: number | undefined;
  /** Shown while the pointer is on no point; the default says that the chart can be read. */
  hint?: string;
}

/** One value with its name. Two fit on a line however long the names are, which are cut instead. */
function Pair({ reading: [name, value], from }: { reading: Reading; from?: boolean }) {
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  return (
    <div className="flex max-w-[calc(50%-0.5rem)] min-w-0 items-baseline gap-1.5">
      {from === true && <ArrowRight aria-hidden size={12} className="shrink-0 self-center" />}
      <dt title={name} className="truncate">
        {name}
      </dt>{" "}
      <dd className="text-foreground shrink-0 font-mono tabular-nums">
        {comma ? withComma(value) : value}
      </dd>
    </div>
  );
}

export function ChartReadout({ readout, values = 2, hint }: ChartReadoutProps) {
  const { t } = useTranslation();
  const [where, ...read] = readout?.values ?? [];
  const isAfter = (i: number) =>
    read[i - 1]?.[0] === t("viewers.spectra.before") && read[i]?.[0] === t("viewers.spectra.after");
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
          <div className="flex min-w-0 items-baseline gap-x-4">
            {readout.name !== undefined && readout.name !== "" && (
              <p title={readout.name} className="text-foreground min-w-0 truncate font-semibold">
                {readout.name}
              </p>
            )}
            {where !== undefined && (
              <dl className="flex min-w-1/2 flex-1">
                <Pair reading={where} />
              </dl>
            )}
          </div>
          {read.length > 0 && (
            <dl className="flex flex-wrap gap-x-4">
              {read.map((reading, i) => (
                <Pair key={i} reading={reading} from={isAfter(i)} />
              ))}
            </dl>
          )}
        </>
      )}
    </div>
  );
}
