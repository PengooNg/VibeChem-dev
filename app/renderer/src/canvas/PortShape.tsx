// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/PortShape.tsx — port type shapes (UI_GUIDE.md §6, DATA_MODEL.md §4.1 `shape_icon`).

/** Port types of DATA_MODEL.md §4.1. */
export type PortType =
  "Spectra" | "Table" | "Model" | "Transform" | "Folds" | "Results" | "ImageCube";

/** Candidates for the `Transform` shape (DATA_MODEL.md §4.7 point 1), chosen by Quan in T4.04g. */
export type TransformShape = "outline" | "dot" | "half";

const PATHS: Record<Exclude<PortType, "Transform">, string> = {
  Spectra: "M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
  Table: "M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
  Model: "M5 .8 9.2 5 5 9.2.8 5z",
  Folds: "M5 1 9.2 8.8H.8z",
  Results: "M1.5 1.5h7v7h-7z",
  ImageCube: "M5 .8 8.8 3v4.2L5 9.2 1.2 7V3z",
};
const DIAMOND = PATHS.Model;

interface PortShapeProps {
  type: PortType;
  transformShape?: TransformShape;
  /** Required input with no edge: hollow red ring (UI_GUIDE.md §6). */
  missing?: boolean;
  size?: number;
}

export function PortShape({
  type,
  transformShape = "outline",
  missing,
  size = 10,
}: PortShapeProps) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 10 10"
      className={missing === true ? "text-state-error" : "text-muted-foreground"}
    >
      {type === "Transform" ? (
        <>
          <path d={DIAMOND} fill="var(--surface)" stroke="currentColor" strokeWidth={1.4} />
          {transformShape === "dot" && <circle cx={5} cy={5} r={1.4} fill="currentColor" />}
          {transformShape === "half" && <path d="M5 .8 .8 5 5 9.2z" fill="currentColor" />}
        </>
      ) : (
        <path
          d={PATHS[type]}
          fill={missing === true ? "var(--surface)" : "currentColor"}
          stroke="currentColor"
          strokeWidth={missing === true ? 1.4 : 0}
        />
      )}
    </svg>
  );
}
