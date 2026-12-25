// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/ExecutableGroupFrame.tsx — the dashed frame of a "Best of", "One of"
// or "All of" group around its members, or the group folded into a pill node (plan_phase7.md §6.7).
//
// Presentational. `groupLayout` says where the members go; `renderMember` draws them there, or the
// canvas puts its own nodes on those places and the frame only draws the lines between them.
import { Trophy, Ungroup } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { GROUP_ICONS } from "@/library/groupEntries";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { ARC_GAP, arcPath, CARD_HEIGHT, CARD_RADIUS, CARD_WIDTH, wirePath } from "../nodeGeometry";
import {
  countGroupCombinations,
  type ExecutableGroup,
  groupLayout,
  type GroupLayout,
  type GroupMember,
  lacksMembers,
  MAX_COMBINATIONS,
} from "./groupCombinations";
import type { NodeStatus } from "./nodeStatus";
import { PillNodeShell, type PillView } from "./PillNodeShell";

export interface ExecutableGroupFrameProps {
  group: ExecutableGroup;
  folded: boolean;
  /** Click on the title folds the group; a double click or a pill of the folded one unfolds it. */
  onFoldedChange: (folded: boolean) => void;
  /** Pills of the folded group. */
  view: PillView;
  onViewChange: (view: PillView) => void;
  /** Drawn size of each member, in order; a card by default. */
  memberSizes?: readonly { width: number; height: number }[];
  renderMember?: (member: GroupMember) => ReactNode;
  /** After a run: the member or chain that won, and the way to put it in place of the group. */
  winner?: { label: string; onUse: () => void };
  /** The groups a Validation pill under the pointer chooses for. */
  highlightedGroupIds?: readonly string[];
  /** Another part of the pipeline is being pointed out. */
  dimmed?: boolean;
  selected?: boolean;
  /** Take the frame away and leave its blocks; the button shows under the pointer. */
  onUngroup?: () => void;
  children?: ReactNode;
}

/** The lines inside the frame: a fork to and from each option, or the wires of a fixed order. */
function links(kind: ExecutableGroup["kind"], { width, height, members }: GroupLayout): string[] {
  const middle = height / 2;
  const centre = (top: number) => top + CARD_HEIGHT / 2; // arcs are on the card, not on its pills
  if (kind === "one_of") {
    return members.flatMap(({ left, top, width: w }) => {
      const y = String(centre(top));
      const [from, right] = [left / 2, left + w];
      const back = (right + width) / 2;
      return [
        `M 0 ${String(middle)} C ${String(from)} ${String(middle)}, ${String(from)} ${y}, ${String(left)} ${y}`,
        `M ${String(right)} ${y} C ${String(back)} ${y}, ${String(back)} ${String(middle)}, ${String(width)} ${String(middle)}`,
      ];
    });
  }
  if (kind === "all_of") {
    return members.slice(1).map((to, i) => {
      const from = members[i] ?? to;
      return wirePath(
        from.left + from.width + ARC_GAP,
        centre(from.top),
        to.left - ARC_GAP,
        centre(to.top),
      );
    });
  }
  return [];
}

export function ExecutableGroupFrame(props: ExecutableGroupFrameProps) {
  const { t } = useTranslation();
  const { group, folded, winner } = props;
  const { kind, members } = group;
  const count = countGroupCombinations(group);
  const name = {
    best_of: t("canvas.exec_group.best_of", { defaultValue: "Best of" }),
    one_of: t("canvas.exec_group.one_of", { defaultValue: "One of" }),
    all_of: t("canvas.exec_group.all_of", { defaultValue: "All of" }),
  }[kind];
  const combinations = t("canvas.exec_group.combinations", {
    count,
    defaultValue_one: "{{count, number}} combination",
    defaultValue_other: "{{count, number}} combinations",
  });
  const countText = {
    best_of: combinations,
    one_of: t("canvas.exec_group.options", {
      count,
      defaultValue_one: "{{count, number}} option",
      defaultValue_other: "{{count, number}} options",
    }),
    all_of: undefined, // nothing to try
  }[kind];

  const refused = count > MAX_COMBINATIONS;
  /** Not filled yet: the next thing to do, not an error. */
  const lacking = lacksMembers(group);
  let problem: string | undefined;
  if (lacking) {
    problem = t("canvas.exec_group.add_member", {
      defaultValue: "Drag two or more blocks in here.",
    });
  } else if (refused) {
    problem = t("canvas.exec_group.too_many", {
      count,
      limit: MAX_COMBINATIONS,
      defaultValue:
        "{{count, number}} combinations; the limit is {{limit, number}}. Remove a block or some values to try.",
    });
  }
  const status: NodeStatus | undefined =
    problem === undefined ? undefined : { kind: "locked", text: problem };

  const highlighted = props.highlightedGroupIds?.includes(group.id) === true;
  const shared = {
    "data-testid": "exec-group",
    "data-kind": kind,
    "data-highlighted": highlighted,
    "data-dimmed": props.dimmed === true,
  };
  const fade = cn(
    "transition-opacity duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none",
    props.dimmed === true && !highlighted && "opacity-40",
  );
  const result = winner !== undefined && (
    <div className="bg-surface border-node-border absolute top-full left-1/2 flex w-max max-w-72 -translate-x-1/2 items-center gap-2 rounded-lg border py-1 pr-1 pl-2 text-xs">
      <Trophy aria-hidden size={14} className="text-state-done shrink-0" />
      <span
        data-winner
        title={t("canvas.exec_group.winner", {
          name: winner.label,
          defaultValue: "Best after the last run: {{name}}",
        })}
        className="min-w-0 truncate font-medium"
      >
        {winner.label}
      </span>
      <Button
        className="nodrag"
        aria-label={t("canvas.exec_group.use_winner", {
          name: winner.label,
          defaultValue: "Use this: {{name}}",
        })}
        onClick={(event) => {
          event.stopPropagation();
          winner.onUse();
        }}
      >
        {t("canvas.exec_group.use_this", { defaultValue: "Use this" })}
      </Button>
    </div>
  );

  const Icon = GROUP_ICONS[kind];
  if (folded) {
    return (
      <div {...shared} data-folded className={cn("relative w-max", fade)}>
        <PillNodeShell
          title={countText === undefined ? name : `${name} (${countText})`}
          icon={<Icon size={22} strokeWidth={1.5} className="text-(--block-split)" />}
          pills={members.map((m) => ({
            id: m.id,
            type: "value",
            label: m.label,
            value: (m.tries ?? 1) > 1 ? `×${String(m.tries)}` : undefined,
            status: m.status,
          }))}
          view={props.view}
          onViewChange={props.onViewChange}
          onOpenPanel={() => {
            props.onFoldedChange(false);
          }}
          status={status}
          selected={props.selected}
        >
          {props.children}
        </PillNodeShell>
        {winner !== undefined && <div className="relative h-3">{result}</div>}
      </div>
    );
  }

  const layout = groupLayout(
    kind,
    members.map((_, i) => props.memberSizes?.[i] ?? { width: CARD_WIDTH, height: CARD_HEIGHT }),
  );
  const { width, height } = layout;
  const tint = problem === undefined || lacking ? "var(--block-split)" : "var(--state-error)";
  return (
    <div {...shared} className={cn("group/frame relative", fade)} style={{ width, height }}>
      <svg
        aria-hidden
        width={width}
        height={height}
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        <rect
          data-frame
          width={width}
          height={height}
          rx={CARD_RADIUS}
          fill={`color-mix(in oklab, ${tint} 6%, var(--bg))`}
          stroke={tint}
          strokeWidth={highlighted || props.selected === true ? 2.4 : 1.4}
          strokeDasharray="6 5"
        />
        {(["left", "right"] as const).map((side) => (
          <path
            key={side}
            d={arcPath(side, width, height)}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth={2}
          />
        ))}
        {links(kind, layout).map((d, i) => (
          <path
            key={i}
            data-link
            d={d}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth={kind === "all_of" ? 1.6 : 1.2}
          />
        ))}
      </svg>
      <div className="absolute inset-x-0 top-0 flex h-9 items-center justify-between gap-1 px-1">
        <button
          type="button"
          title={t("canvas.exec_group.fold", { name, defaultValue: "Fold {{name}}" })}
          aria-expanded
          onClick={(event) => {
            event.stopPropagation();
            props.onFoldedChange(true);
          }}
          className="text-foreground hover:bg-surface-2 focus-visible:outline-focus h-8 cursor-pointer rounded-md px-2.5 text-xs font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          {name}
        </button>
        <span
          data-count
          className={cn(
            "min-w-0 flex-1 truncate text-right text-xs tabular-nums",
            refused ? "text-state-error" : "text-muted-foreground",
          )}
        >
          {!lacking && countText}
        </span>
        {props.onUngroup !== undefined && (
          <button
            type="button"
            aria-label={t("canvas.exec_group.ungroup", {
              name,
              defaultValue: "Ungroup {{name}}",
            })}
            title={t("canvas.exec_group.ungroup", { name, defaultValue: "Ungroup {{name}}" })}
            onClick={(event) => {
              event.stopPropagation();
              props.onUngroup?.();
            }}
            className={cn(
              "nodrag text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-opacity duration-(--dur-1) group-hover/frame:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:-outline-offset-2 motion-reduce:transition-none",
              props.selected !== true && "opacity-0",
            )}
          >
            <Ungroup aria-hidden size={14} />
          </button>
        )}
      </div>
      {props.renderMember !== undefined &&
        members.map((member, i) => {
          const place = layout.members[i];
          return (
            <div
              key={member.id}
              className="absolute"
              style={{ left: place?.left, top: place?.top }}
            >
              {props.renderMember?.(member)}
            </div>
          );
        })}
      {status !== undefined && (
        <p
          role="status"
          className={cn(
            "absolute top-full right-0 left-0 mt-1 text-xs",
            refused ? "text-state-error" : "text-muted-foreground",
          )}
        >
          {status.text}
        </p>
      )}
      {status === undefined && result}
      {props.children}
    </div>
  );
}
