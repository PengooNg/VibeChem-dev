// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ResultMetrics.tsx — the validation metrics of a `Results` output
// (DATA_MODEL.md §4.2; names METHODS.md §8; UI_GUIDE.md §0 C3, C15).
import { useTranslation } from "react-i18next";

import type { Schemas } from "@/api/client";
import { formatValue } from "@/plots/units";

/** Display order: the error a user looks for first. A name not listed follows, as sent. */
const ORDER = [
  "rmsecv",
  "r2cv",
  "bias_cv",
  "secv",
  "rpd_cv",
  "rpiq_cv",
  "slope_cv",
  "intercept_cv",
  "press",
  "n_lv",
  "accuracy_cv",
  "sensitivity_cv",
  "specificity_cv",
  "auc_cv",
  "sensitivity_w_cv",
  "specificity_w_cv",
  "auc_w_cv",
  "sensitivity_micro_cv",
  "specificity_micro_cv",
  "auc_micro_cv",
  "class_ratio_cv",
];
/** Values in the units of Y; the others are ratios, counts or (PRESS) squared. */
const IN_Y_UNITS = new Set(["rmsecv", "bias_cv", "secv", "intercept_cv"]);

const rank = (name: string) => {
  const at = ORDER.indexOf(name);
  return at === -1 ? ORDER.length : at;
};

interface ResultMetricsProps {
  results: Schemas["ResultsSummary"];
  /** The block changed or failed since these numbers were computed. */
  outdated: boolean;
}

export function ResultMetrics({ results, outdated }: ResultMetricsProps) {
  const { t } = useTranslation();
  const names = Object.keys(results.metrics).sort((a, b) => rank(a) - rank(b));
  const text = (name: string) => {
    const value = results.metrics[name];
    if (value === null || value === undefined) return t("metrics.undefined");
    const number = formatValue(value, 3).replaceAll("-", "−");
    return results.y_unit && IN_Y_UNITS.has(name) ? `${number}\u2009${results.y_unit}` : number;
  };
  return (
    <div className="flex flex-col gap-1">
      {outdated && <p className="text-muted-foreground text-xs">{t("metrics.outdated")}</p>}
      <dl
        aria-label={t("metrics.title")}
        className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-2 text-xs"
      >
        {names.map((name) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">
              {t(`metrics.names.${name}`, { defaultValue: name })}
            </dt>
            <dd className="text-foreground text-right font-mono tabular-nums">{text(name)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
