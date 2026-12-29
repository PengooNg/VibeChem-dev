// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ColumnMarks.tsx — the marks of the import table: a chip per column role and a
// glyph per data type. Only the roles a model works with (X, Y, factor) have a hue; the other roles
// are steps of grey down to Skip, and the data types have no colour at all (UI_GUIDE.md §5).
import type { ReactNode } from "react";

import type { ColumnRole, DataType } from "./importData";

const svg = (children: ReactNode, size = 14) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
    {children}
  </svg>
);

const TYPE_GLYPH: Readonly<Record<DataType, ReactNode>> = {
  numerical: (
    <path
      d="M1.5 11.5h2l1.8-5 2.2 7 2.2-6 1.8 4h3"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  ordinal: (
    <>
      <rect x={2} y={10} width={3} height={4} rx={0.5} />
      <rect x={6.5} y={6.5} width={3} height={7.5} rx={0.5} />
      <rect x={11} y={3} width={3} height={11} rx={0.5} />
    </>
  ),
  categorical: (
    <>
      <rect x={2} y={4} width={3.2} height={10} rx={0.7} />
      <rect x={6.4} y={4} width={3.2} height={10} rx={0.7} opacity={0.65} />
      <rect x={10.8} y={4} width={3.2} height={10} rx={0.7} opacity={0.35} />
    </>
  ),
  text: (
    <text x={8} y={12.2} textAnchor="middle" fontSize={11.5} fontWeight={600}>
      {/* i18n-ignore: a drawing */}
      Aa
    </text>
  ),
  datetime: (
    <g fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
      <rect x={2} y={3.5} width={12} height={10.5} rx={1.8} />
      <path d="M5 2v2.5M11 2v2.5M2 7h12" />
    </g>
  ),
};

export function TypeGlyph({ type }: { type: DataType }) {
  return (
    <span data-type-glyph={type} className="text-muted-foreground inline-flex">
      {svg(TYPE_GLYPH[type])}
    </span>
  );
}

/** What each chip says, and its fill. */
const ROLE: Readonly<Record<ColumnRole, { mark: ReactNode; fill: string }>> = {
  features: { mark: "X", fill: "var(--role-features)" },
  y: { mark: "Y", fill: "var(--role-y)" },
  factor: {
    mark: svg(
      <>
        <rect x={2} y={2} width={5} height={5} rx={1} />
        <rect x={9} y={2} width={5} height={5} rx={1} opacity={0.55} />
        <rect x={2} y={9} width={5} height={5} rx={1} opacity={0.55} />
        <rect x={9} y={9} width={5} height={5} rx={1} />
      </>,
      12,
    ),
    fill: "var(--role-factor)",
  },
  group_id: { mark: "×n", fill: "var(--role-replicate)" },
  sample_id: { mark: "ID", fill: "var(--role-id)" },
  info: { mark: "i", fill: "var(--role-info)" },
  skip: { mark: "—", fill: "var(--role-skip)" },
};

export function RoleChip({ role }: { role: ColumnRole }) {
  return (
    <span
      data-role-chip={role}
      className="inline-flex h-[19px] w-6 items-center justify-center rounded-[3.5px] font-mono text-[11px] leading-none font-medium"
      style={{
        background: ROLE[role].fill,
        color: role === "skip" ? "var(--role-skip-fg)" : "var(--role-fg)",
      }}
    >
      {ROLE[role].mark}
    </span>
  );
}
