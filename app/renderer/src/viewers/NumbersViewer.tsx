// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/NumbersViewer.tsx — a compact grid of named numbers (UI_GUIDE.md §0 C3, C15).
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useAppPrefs } from "@/settings/appSettings";
import { usePersistentViewState } from "@/state/viewState";
import { Select } from "@/ui/Select";

import { ElementActions } from "./ElementActions";
import { formatMetric, toTsv } from "./format";
import { LEDGER_ROW } from "./TableViewer";
import type { NumberItem, NumbersData } from "./types";

const GRID = "grid grid-cols-[repeat(auto-fit,minmax(min(8.5rem,100%),1fr))] gap-x-4 gap-y-2";
const LEDGER = "overflow-hidden rounded-md border text-xs";

/** The numbers that answer the question first, with what they mean; the others on request. */
export function NumbersViewer({
  data,
  viewKey,
}: {
  data: NumbersData;
  viewKey?: string | undefined;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const [view, setView] = usePersistentViewState(viewKey, {
    picked: "",
    moreOpen: false,
  });
  const { picked, moreOpen } = view;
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

  const getTsv = () =>
    toTsv(
      [
        { id: "metric", label: t("viewers.numbers.metric", { defaultValue: "Metric" }) },
        { id: "value", label: t("viewers.numbers.value", { defaultValue: "Value" }) },
      ],
      items.map((item) => [
        item.unit ? `${item.label} (${item.unit})` : item.label,
        item.value === null ? "" : item.value,
      ]),
    );

  const tile = (item: NumberItem) => (
    <div key={item.id} className="min-w-0">
      <dt className="text-muted-foreground text-xs break-words">{item.label}</dt>
      <dd className="text-foreground font-mono text-base font-semibold break-words tabular-nums">
        {text(item)}
      </dd>
    </div>
  );
  /** A ledger line: the name left, the value flush right. */
  const line = (item: NumberItem) => (
    <div
      key={item.id}
      className={`flex items-baseline justify-between gap-3 px-2 py-[5px] ${LEDGER_ROW}`}
    >
      <dt className="text-muted-foreground min-w-0 break-words">{item.label}</dt>
      <dd className="text-foreground min-w-0 text-right font-mono break-words tabular-nums">
        {text(item)}
      </dd>
    </div>
  );

  return (
    <div data-element-key={viewKey} className="flex flex-col gap-2">
      {data.stale === true && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("metrics.outdated")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {variants.length > 0 && (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <label htmlFor={selectId} className="text-muted-foreground text-xs">
              {t("metrics.column_select")}
            </label>
            <Select
              id={selectId}
              value={picked}
              wrapperClassName="min-w-0 flex-1"
              onChange={(event) => {
                setView({ picked: event.target.value });
              }}
            >
              <option value="">{t("metrics.overall")}</option>
              {variants.map((v) => (
                <option key={v.label} value={v.label}>
                  {v.label}
                </option>
              ))}
            </Select>
          </div>
        )}
        <ElementActions
          className="ml-auto"
          getTsv={getTsv}
          copyLabel={t("viewers.numbers.copy", { defaultValue: "Copy numbers" })}
          copyHint={t("viewers.numbers.copy_hint", {
            defaultValue: "Copy these numbers as tab-separated values",
          })}
          elementKey={viewKey}
          title={t("viewers.numbers.label", { defaultValue: "Key numbers" })}
        />
      </div>
      <dl
        aria-label={t("viewers.numbers.label", { defaultValue: "Key numbers" })}
        className={lead.length > 0 ? GRID : LEDGER}
      >
        {first.map(lead.length > 0 ? tile : line)}
      </dl>
      {note !== undefined && <p className="text-foreground max-w-prose text-xs">{note}</p>}
      {more.length > 0 && (
        <details
          open={moreOpen}
          onToggle={(event) => {
            setView({ moreOpen: event.currentTarget.open });
          }}
        >
          <summary className="text-muted-foreground hover:text-foreground focus-visible:outline-focus min-h-8 w-fit cursor-pointer content-center rounded-sm text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2">
            {t("viewers.numbers.more")}
          </summary>
          <dl aria-label={t("viewers.numbers.more")} className={LEDGER}>
            {more.map(line)}
          </dl>
        </details>
      )}
    </div>
  );
}
