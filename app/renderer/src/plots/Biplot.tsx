// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/Biplot.tsx — scores as points and the longest loadings as arrows (Stage 8).
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { usePersistentViewState } from "@/state/viewState";

import { ExplorationChart } from "./ExplorationChart";
import { OptionCheck, OptionSelect, PlotOptions } from "./PlotOptions";
import { type BiplotData, biplotSpec } from "./stage8Specs";

/** More arrows than this hide the points. */
const ARROWS = [0, 6, 12, 24] as const;

export interface BiplotProps {
  data: BiplotData;
  /** `false` hides the option row, when the parent has its own controls. */
  showOptions?: boolean | undefined;
  viewKey?: string | undefined;
}

export function Biplot({ data, showOptions = true, viewKey }: BiplotProps) {
  const { t } = useTranslation();
  const [view, setView] = usePersistentViewState(viewKey, {
    arrows: 12,
    colourGroups: true,
  });
  const { arrows, colourGroups } = view;
  const spec = useMemo(
    () => biplotSpec(data, { arrows, colourGroups }, t),
    [data, arrows, colourGroups, t],
  );
  if (spec.x.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>;
  }
  const grouped = data.points.some((point) => point.group !== undefined);
  return (
    <div data-element-key={viewKey} className="flex min-w-0 flex-col gap-1.5">
      {showOptions && (
        <PlotOptions
          data={
            <OptionSelect
              label={t("plots.options.arrows", { defaultValue: "Longest loadings shown" })}
              value={String(arrows)}
              options={ARROWS.map((count) => ({ value: String(count), label: String(count) }))}
              onChange={(next) => {
                setView({ arrows: Number(next) });
              }}
            />
          }
          style={
            grouped ? (
              <OptionCheck
                label={t("plots.options.colour_groups", { defaultValue: "Colour by group" })}
                checked={colourGroups}
                onChange={(checked) => {
                  setView({ colourGroups: checked });
                }}
              />
            ) : undefined
          }
        />
      )}
      <ExplorationChart
        spec={spec}
        viewKey={viewKey === undefined ? undefined : `${viewKey}:chart`}
      />
    </div>
  );
}
