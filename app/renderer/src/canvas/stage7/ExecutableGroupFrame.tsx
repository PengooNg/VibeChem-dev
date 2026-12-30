// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/ExecutableGroupFrame.tsx — the dashed frame of a "Best of", "One of"
// or "All of" group around its members, or the group folded into a pill node (plan_phase7.md §6.7).
//
// Presentational. `groupLayout` says where the members go; `renderMember` draws them there, or the
// canvas puts its own nodes on those places and the frame only draws the lines between them.
import { SlidersHorizontal, Trophy, Ungroup } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { GROUP_ICONS } from "@/library/groupEntries";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { ARC_GAP, arcPath, CARD_HEIGHT, CARD_RADIUS, CARD_WIDTH, wirePath } from "../nodeGeometry";
import {
  canTie,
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
import { StatusBadge } from "./StatusBadge";
import type { Zoom } from "../cardLook";

export interface ExecutableGroupFrameProps {
  group: ExecutableGroup;
  folded: boolean;
  /** Click on the title folds the group; a double click or a pill of the folded one unfolds it. */
  onFoldedChange: (folded: boolean) => void;
  /** Pills of the folded group. */
  view: PillView;
  onViewChange: (view: PillView) => void;
  /** Whether the pills of the folded group are open now, for the layout of the neighbours. */
  onOpenChange?: (open: boolean) => void;
  /** How much the folded card shows (`cardLook.ts`). */
  zoom?: Zoom;
  /** Drawn size of each member, in order; a card by default. */
  memberSizes?: readonly { width: number; height: number }[];
  renderMember?: (member: GroupMember) => ReactNode;
  /** After a run: the member or chain that won, and the way to put it in place of the group. */
  winner?: { label: string; onUse: () => void };
  /** The groups of the pill under the pointer: what a test chooses for, or what a value is in. */
  highlightedGroupIds?: readonly string[];
  /** A pill of the folded group moved: the members in their new order. */
  onReorder?: (memberIds: string[]) => void;
  /** The pointer or the focus comes to a pill of the folded group, or leaves it. */
  onHoverMember?: (memberId: string, over: boolean) => void;
  /** Another part of the pipeline is being pointed out. */
  dimmed?: boolean;
  selected?: boolean;
  /** What is being dragged over the frame would join it, or may not. */
  dropTarget?: "joins" | "refused";
  /** Shows or hides the options of the group; left out for a kind without options. */
  onSettings?: () => void;
  settingsOpen?: boolean;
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

/** Room under the members where the arrows of the ties run, px. */
const TIE_DROP = 11;
/** An arrow leaves a card this far right of its middle and enters the next one as far left. */
const TIE_ASIDE = 14;

/**
 * Arrows under the members a "Best of" keeps in order. They run below the cards: these stand too close
 * for a wire between them, and tied ones need not be neighbours.
 */
function tieArrows({ ties = [], members }: ExecutableGroup, { members: places }: GroupLayout) {
  return ties.flatMap(([first, second]) => {
    const [from, to] = [first, second].map((id) => places[members.findIndex((m) => m.id === id)]);
    if (from === undefined || to === undefined) return [];
    const [x1, x2] = [from.left + from.width / 2 + TIE_ASIDE, to.left + to.width / 2 - TIE_ASIDE];
    const [y1, y2] = [from.top + from.height, to.top + to.height + 2];
    const y = Math.max(y1, y2) + TIE_DROP;
    const line = `M ${String(x1)} ${String(y1)} V ${String(y)} H ${String(x2)} V ${String(y2)}`;
    const head = `M ${String(x2 - 4)} ${String(y2 + 5)} L ${String(x2)} ${String(y2)} l 4 5`;
    return [{ id: `${first}>${second}`, d: `${line} ${head}` }];
  });
}

const HEADER_BUTTON =
  "nodrag text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2";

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
    // One unit, unless something inside it is still open.
    all_of: count > 1 ? combinations : t("canvas.exec_group.unit", { defaultValue: "1 unit" }),
  }[kind];

  const refused = count > MAX_COMBINATIONS;
  /** Not filled yet: the next thing to do, not an error. */
  const lacking = lacksMembers(group);
  let problem: string | undefined;
  if (lacking) {
    problem =
      kind === "all_of"
        ? t("canvas.exec_group.add_first", { defaultValue: "Drag blocks in here." })
        : t("canvas.exec_group.add_member", { defaultValue: "Drag two or more blocks in here." });
  } else if (refused) {
    problem = t("canvas.exec_group.too_many", {
      count,
      limit: MAX_COMBINATIONS,
      defaultValue:
        "{{count, number}} combinations; the limit is {{limit, number}}. Remove a block or some values to try.",
    });
    if (canTie(group)) {
      const hint = t("canvas.exec_group.tie_hint", {
        defaultValue: "Tie related steps with a wire to reduce combinations.",
      });
      problem = `${problem} ${hint}`;
    }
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
          title={name}
          summary={lacking ? undefined : countText}
          zoom={props.zoom ?? "near"}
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
          onOpenChange={props.onOpenChange}
          onPillsChange={
            props.onReorder === undefined
              ? undefined
              : (pills) => {
                  props.onReorder?.(pills.map((pill) => pill.id));
                }
          }
          fixedSet
          onHoverPill={({ pill }, over) => {
            props.onHoverMember?.(pill.id, over);
          }}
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
  const { dropTarget } = props;
  const isWrong = dropTarget === "refused" || (dropTarget === undefined && refused);
  const tint = isWrong
    ? "var(--state-error)"
    : dropTarget === "joins"
      ? "var(--focus)"
      : "var(--block-split)";
  const isStrong = highlighted || props.selected === true || dropTarget !== undefined;
  /** Share of the tint in the frame, %. */
  const fill = dropTarget !== undefined ? 14 : highlighted ? 12 : 6;
  return (
    <div
      {...shared}
      data-drop={dropTarget}
      className={cn("group/frame relative", fade)}
      style={{ width, height }}
    >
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
          fill={`color-mix(in oklab, ${tint} ${String(fill)}%, var(--bg))`}
          stroke={tint}
          strokeWidth={isStrong ? 2.4 : 1.4}
          // Solid while something is held over it: not told apart by colour alone (C6).
          strokeDasharray={dropTarget === "joins" ? undefined : "6 5"}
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
        {kind === "best_of" &&
          tieArrows(group, layout).map(({ id, d }) => (
            <path
              key={id}
              data-tie={id}
              d={d}
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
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
          className="text-foreground hover:bg-hover focus-visible:outline-focus h-8 cursor-pointer rounded-md px-2.5 text-xs font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2"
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
        {props.onSettings !== undefined && (
          <button
            type="button"
            aria-label={t("canvas.exec_group.settings", {
              name,
              defaultValue: "Settings of {{name}}",
            })}
            title={t("canvas.exec_group.settings", { name, defaultValue: "Settings of {{name}}" })}
            aria-expanded={props.settingsOpen === true}
            onClick={(event) => {
              event.stopPropagation();
              props.onSettings?.();
            }}
            className={cn(HEADER_BUTTON, "aria-expanded:bg-selected aria-expanded:text-foreground")}
          >
            <SlidersHorizontal aria-hidden size={14} />
          </button>
        )}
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
              HEADER_BUTTON,
              "transition-opacity duration-(--dur-1) group-hover/frame:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none",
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
      {members.length === 0 && (
        // The badge says the same: hidden from a screen reader, so that it is read once.
        <p
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute inset-x-3 top-9 bottom-4 grid place-items-center text-center text-xs"
        >
          {problem}
        </p>
      )}
      {status !== undefined && (
        <StatusBadge status={status} className="absolute -top-2.5 -right-2.5" />
      )}
      {status === undefined && result}
      {props.children}
    </div>
  );
}
