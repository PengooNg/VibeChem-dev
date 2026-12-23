// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/Biplot.tsx — scores as points and the longest loadings as arrows (Stage 8).
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ExplorationChart } from "./ExplorationChart";
import { OptionCheck, OptionSelect, PlotOptions } from "./PlotOptions";
import { type BiplotData, biplotSpec } from "./stage8Specs";

/** More arrows than this hide the points. */
const ARROWS = [0, 6, 12, 24] as const;

export interface BiplotProps {
  data: BiplotData;
  /** `false` hides the option row, when the parent has its own controls. */
  showOptions?: boolean | undefined;
}

export function Biplot({ data, showOptions = true }: BiplotProps) {
  const { t } = useTranslation();
  const [arrows, setArrows] = useState(12);
  const [colourGroups, setColourGroups] = useState(true);
  const spec = useMemo(
    () => biplotSpec(data, { arrows, colourGroups }, t),
    [data, arrows, colourGroups, t],
  );
  if (spec.x.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>;
  }
  const grouped = data.points.some((point) => point.group !== undefined);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {showOptions && (
        <PlotOptions
          data={
            <OptionSelect
              label={t("plots.options.arrows", { defaultValue: "Longest loadings shown" })}
              value={String(arrows)}
              options={ARROWS.map((count) => ({ value: String(count), label: String(count) }))}
              onChange={(next) => {
                setArrows(Number(next));
              }}
            />
          }
          style={
            grouped ? (
              <OptionCheck
                label={t("plots.options.colour_groups", { defaultValue: "Colour by group" })}
                checked={colourGroups}
                onChange={setColourGroups}
              />
            ) : undefined
          }
        />
      )}
      <ExplorationChart spec={spec} />
    </div>
  );
}
