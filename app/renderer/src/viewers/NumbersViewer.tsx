// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/NumbersViewer.tsx — a compact grid of named numbers (UI_GUIDE.md §0 C3, C15).
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppPrefs } from "@/settings/appSettings";

import { formatMetric } from "./format";
import type { NumberItem, NumbersData } from "./types";

const GRID = "grid grid-cols-[repeat(auto-fit,minmax(min(8.5rem,100%),1fr))] gap-x-4 gap-y-2";

/** The numbers that answer the question first, with what they mean; the others on request. */
export function NumbersViewer({ data }: { data: NumbersData }) {
  const { t } = useTranslation();
  const selectId = useId();
  const [picked, setPicked] = useState("");
  const { sig_figs, decimal_sign } = useAppPrefs();
  const variants = data.variants ?? [];
  const { items, note } = variants.find((v) => v.label === picked) ?? data;
  const lead = items.filter((item) => item.lead === true);
  // Without a leading number there is nothing to fold away.
  const [first, more] =
    lead.length === 0 ? [items, []] : [lead, items.filter((item) => item.lead !== true)];

  const text = ({ value, unit }: NumberItem) => {
    if (value === null) return t("metrics.undefined");
    const shown =
      typeof value === "number" ? formatMetric(value, sig_figs, decimal_sign === "comma") : value;
    return unit ? `${shown}\u2009${unit}` : shown;
  };

  const number = (item: NumberItem, large: boolean) => (
    <div key={item.id} className="min-w-0">
      <dt className="text-muted-foreground text-xs break-words">{item.label}</dt>
      <dd
        className={`text-foreground font-mono break-words tabular-nums ${large ? "text-base font-semibold" : "text-sm"}`}
      >
        {text(item)}
      </dd>
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      {data.stale === true && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("metrics.outdated")}
        </p>
      )}
      {variants.length > 0 && (
        <div className="flex items-center gap-2">
          <label htmlFor={selectId} className="text-muted-foreground text-xs">
            {t("metrics.column_select")}
          </label>
          <select
            id={selectId}
            value={picked}
            onChange={(event) => {
              setPicked(event.target.value);
            }}
            className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 min-w-0 flex-1 cursor-pointer rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <option value="">{t("metrics.overall")}</option>
            {variants.map((v) => (
              <option key={v.label} value={v.label}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <dl aria-label={t("viewers.numbers.label", { defaultValue: "Key numbers" })} className={GRID}>
        {first.map((item) => number(item, lead.length > 0))}
      </dl>
      {note !== undefined && <p className="text-foreground max-w-prose text-xs">{note}</p>}
      {more.length > 0 && (
        <details>
          <summary className="text-muted-foreground hover:text-foreground focus-visible:outline-focus min-h-8 w-fit cursor-pointer content-center rounded-sm text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2">
            {t("viewers.numbers.more")}
          </summary>
          <dl aria-label={t("viewers.numbers.more")} className={GRID}>
            {more.map((item) => number(item, false))}
          </dl>
        </details>
      )}
    </div>
  );
}
