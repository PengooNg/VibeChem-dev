// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/PortShape.tsx — port type shapes (UI_GUIDE.md §6, DATA_MODEL.md §4.1 `shape_icon`).

/** Port types of DATA_MODEL.md §4.1. */
export type PortType =
  "Spectra" | "Table" | "Model" | "Transform" | "Folds" | "Results" | "ImageCube" | "Figure";

const PATHS: Record<PortType, string> = {
  Spectra: "M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
  Table: "M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
  Model: "M5 .8 9.2 5 5 9.2.8 5z",
  Transform: "M5 .8 9.2 5 5 9.2.8 5z", // `diamond_outline` (Quan, 2026-12-05): drawn hollow below
  Folds: "M5 1 9.2 8.8H.8z",
  Results: "M1.5 1.5h7v7h-7z",
  ImageCube: "M5 .8 8.8 3v4.2L5 9.2 1.2 7V3z",
  Figure: "M1.5 1.5h7v7h-7z", // `square_outline`: drawn hollow below
};

/** Width and height of a port shape in px; the canvas places shapes by it (BlockWidget). */
export const PORT_SIZE = 10;

interface PortShapeProps {
  type: PortType;
  /** Required input with no edge: hollow red ring (UI_GUIDE.md §6). */
  missing?: boolean;
  size?: number;
}

export function PortShape({ type, missing, size = PORT_SIZE }: PortShapeProps) {
  const hollow = missing === true || type === "Transform" || type === "Figure";
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 10 10"
      className={missing === true ? "text-state-error" : "text-muted-foreground"}
    >
      <path
        d={PATHS[type]}
        fill={hollow ? "var(--surface)" : "currentColor"}
        stroke="currentColor"
        strokeWidth={hollow ? 1.4 : 0}
      />
    </svg>
  );
}
