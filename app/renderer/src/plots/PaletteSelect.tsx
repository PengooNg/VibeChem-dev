// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PaletteSelect.tsx — the palette of any plot that colours by a variable, and what
// is remembered of the choice.
import { useTranslation } from "react-i18next";

import { usePersistentViewState } from "@/state/viewState";

import { type PaletteName, palettesForKind, resolveSpectraPalette } from "./palette";
import { OptionSelect } from "./PlotOptions";

/** Groups of their own, or a scale of numbers. */
export type ColourKind = "categorical" | "continuous";

const LABELS: Record<PaletteName, string> = {
  viridis: "Viridis",
  plasma: "Plasma",
  cividis: "Cividis",
  rdbu: "RdBu",
  okabe_ito: "Okabe–Ito",
  tableau10: "Tableau 10",
  greys: "Greys",
};

export function PaletteSelect({
  kind,
  value,
  onChange,
}: {
  kind: ColourKind | undefined;
  value: PaletteName;
  onChange: (palette: PaletteName) => void;
}) {
  const { t } = useTranslation();
  return (
    <OptionSelect
      label={t("plots.viewer.palette", { defaultValue: "Palette" })}
      value={value}
      options={palettesForKind(kind).map((name) => ({
        value: name,
        label: t(`plots.viewer.palettes.${name}`, { defaultValue: LABELS[name] }),
      }))}
      onChange={(next) => {
        onChange(next as PaletteName);
      }}
    />
  );
}

/**
 * The palette of a plot that colours by `kind`, and its choice; `null` without colours to choose. `given`
 * is the palette in the settings of a plot block: a new one there ends the choice made here.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the state of the choice above
export function usePalette(
  viewKey: string | undefined,
  kind: ColourKind | undefined,
  given?: PaletteName,
) {
  const [{ choice }, setView] = usePersistentViewState(
    viewKey === undefined ? undefined : `${viewKey}:palette`,
    { choice: null as { kind: ColourKind; given: string; palette: PaletteName } | null },
  );
  const from = given ?? "";
  const chosen = choice?.kind === kind && choice?.given === from ? choice.palette : given;
  // Only a ramp can be a scale.
  const fits = chosen !== undefined && palettesForKind(kind).includes(chosen);
  const palette = resolveSpectraPalette(kind, fits ? chosen : undefined);
  const select =
    kind === undefined ? null : (
      <PaletteSelect
        kind={kind}
        value={palette}
        onChange={(next) => {
          setView({ choice: { kind, given: from, palette: next } });
        }}
      />
    );
  return { palette, select };
}
