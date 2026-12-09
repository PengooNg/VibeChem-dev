// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraPlot.tsx — lines-only plot for the skeleton panels; goes with them in T4.08b.
import { useMemo } from "react";

import type { Spectra } from "@/api/client";

import { SpectraViewer } from "./SpectraViewer";

interface SpectraPlotProps {
  spectra: Spectra;
  xLabel: string;
  yLabel: string;
}

export function SpectraPlot({ spectra, yLabel }: SpectraPlotProps) {
  // The skeleton data is NIR in nm; its x label is the viewer's.
  const preview = useMemo(() => ({ mode: "lines" as const, ...spectra }), [spectra]);
  return <SpectraViewer preview={preview} xUnit="nm" yLabel={yLabel} />;
}
