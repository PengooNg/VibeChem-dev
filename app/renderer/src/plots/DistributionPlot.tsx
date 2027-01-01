// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/DistributionPlot.tsx — box, violin, histogram, distribution, bar or line plot of one
// table (Stage 8). The parent may own the options, e.g. as the settings of a block.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { DecodedTable } from "@/api/client";
import { usePersistentViewState } from "@/state/viewState";
import { plotColumnLabel } from "@/viewers/columns";

import { ExplorationChart } from "./ExplorationChart";
import { groupingColumns, numericColumns } from "./explorationData";
import { OptionCheck, OptionSelect, PlotOptions } from "./PlotOptions";
import {
  DISTRIBUTION_KINDS,
  distributionKindLabel,
  type DistributionKind,
  type DistributionOptions,
  distributionSpec,
} from "./stage8Specs";

export interface DistributionPlotProps {
  table: DecodedTable;
  /** Unit of a column, `""` when it has none. */
  unitFor?: ((column: string) => string) | undefined;
  /** What to show; a column the table does not have falls back to the first that fits. */
  options?: Partial<DistributionOptions> | undefined;
  /** Every change of an option, with all options. */
  onOptionsChange?: ((options: DistributionOptions) => void) | undefined;
  /** `false` hides the option row, when the parent has its own controls. */
  showOptions?: boolean | undefined;
  viewKey?: string | undefined;
}

type Check = "outliers" | "density" | "errorBars" | "colourGroups";

const noUnit = (): string => "";

export function DistributionPlot({
  table,
  unitFor = noUnit,
  options,
  onOptionsChange,
  showOptions = true,
  viewKey,
}: DistributionPlotProps) {
  const { t } = useTranslation();
  const [{ changed }, setView] = usePersistentViewState(viewKey, {
    changed: {} as Partial<DistributionOptions>,
  });
  const numeric = useMemo(() => numericColumns(table).map((c) => c.name), [table]);
  const groups = useMemo(() => groupingColumns(table).map((c) => c.name), [table]);

  const { kind, value, group, x, style } = { ...options, ...changed };
  const shown = useMemo<DistributionOptions>(() => {
    const known = (name: string | undefined, fallback: string): string =>
      name !== undefined && numeric.includes(name) ? name : fallback;
    const first = numeric[0] ?? "";
    return {
      kind: kind ?? "box",
      value: known(value, numeric.find((name) => name !== x && name !== "row_index") ?? first),
      group: group != null && groups.includes(group) ? group : null,
      x: known(x, first),
      style: style ?? {},
    };
  }, [kind, value, group, x, style, numeric, groups]);
  const spec = useMemo(
    () => distributionSpec(table, shown, unitFor, t),
    [table, shown, unitFor, t],
  );

  if (numeric.length === 0 || table.numRows === 0) {
    return <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>;
  }

  const set = (part: Partial<DistributionOptions>): void => {
    // With a parent that owns the options, its next `options` prop brings the change back.
    if (options === undefined || onOptionsChange === undefined) {
      setView((prev) => ({ changed: { ...prev.changed, ...part } }));
    }
    onOptionsChange?.({ ...shown, ...part });
  };
  const columns = numeric.map((name) => ({ value: name, label: plotColumnLabel(name, t) }));
  const check = (key: Check, label: string, byDefault = true) => (
    <OptionCheck
      key={key}
      label={label}
      checked={shown.style[key] ?? byDefault}
      onChange={(on) => {
        set({ style: { ...shown.style, [key]: on } });
      }}
    />
  );
  const colourGroups =
    shown.group !== null &&
    check(
      "colourGroups",
      t("plots.options.colour_groups", { defaultValue: "Colour by group" }),
      false,
    );
  const styles: Record<DistributionKind, React.ReactNode> = {
    box: [
      check("outliers", t("plots.options.outliers", { defaultValue: "Show outliers" })),
      colourGroups,
    ],
    violin: colourGroups || undefined,
    histogram: check("density", t("plots.options.density", { defaultValue: "Show density curve" })),
    distribution: undefined,
    bar: [
      check("errorBars", t("plots.options.error_bars", { defaultValue: "Show ± SD" })),
      colourGroups,
    ],
    line: undefined,
  };

  return (
    <div
      data-distribution={shown.kind}
      data-element-key={viewKey}
      className="flex min-w-0 flex-col gap-1.5"
    >
      {showOptions && (
        <PlotOptions
          data={
            <>
              <OptionSelect
                label={t("plots.exploration.plot_type")}
                value={shown.kind}
                options={DISTRIBUTION_KINDS.map((option) => ({
                  value: option,
                  label: distributionKindLabel(option, t),
                }))}
                onChange={(next) => {
                  set({ kind: next as DistributionKind });
                }}
              />
              {shown.kind === "line" && (
                <OptionSelect
                  label={t("plots.exploration.x_column")}
                  value={shown.x}
                  options={columns}
                  onChange={(next) => {
                    set({ x: next });
                  }}
                />
              )}
              <OptionSelect
                label={t("plots.exploration.value_column")}
                value={shown.value}
                options={columns}
                onChange={(next) => {
                  set({ value: next });
                }}
              />
              {shown.kind !== "histogram" && (
                <OptionSelect
                  label={t("plots.exploration.group_column")}
                  value={shown.group ?? ""}
                  options={[
                    { value: "", label: t("plots.exploration.no_group") },
                    ...groups.map((name) => ({ value: name, label: plotColumnLabel(name, t) })),
                  ]}
                  onChange={(next) => {
                    set({ group: next === "" ? null : next });
                  }}
                />
              )}
            </>
          }
          style={styles[shown.kind]}
        />
      )}
      <ExplorationChart
        spec={spec}
        viewKey={viewKey === undefined ? undefined : `${viewKey}:chart`}
      />
    </div>
  );
}
