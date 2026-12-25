// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/PillNodeShell.tsx — a block card and the pills under it, in one
// outline that morphs between folded and open (plan_phase7.md §6.3, §6.4).
//
// Presentational. Until the first click the pills open while the pointer rests on the node; a click
// then folds or opens them for good, a double click opens them and the panel. Without pills it is a
// plain card. The canvas node puts its port handles in `children`.
import { Plus } from "lucide-react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { SPRING_MORPH } from "@/ui/motion";
import { cn } from "@/ui/utils";

import { Glyph } from "../glyphs/Glyph";
import { GLYPHS } from "../glyphs/glyphs";
import { CARD_HEIGHT } from "../nodeGeometry";
import { type NodeStatus, worstStatus } from "./nodeStatus";
import {
  applyPillKey,
  countVisiblePills,
  type FlatPill,
  flattenPills,
  type Pill,
  PILL_HEIGHT,
  pillKeyAction,
  takesInner,
} from "./pillLayout";
import { PILL_INSET, rowsHeight, shellOutline, shellSeams, shellWidth } from "./pillShape";
import { StatusBadge } from "./StatusBadge";
import { glyphSize, type Zoom } from "@/canvas/cardLook";
import { CardText } from "@/canvas/CardText";
import { truncateMiddle } from "@/canvas/truncateMiddle";

export interface ShellPill extends Pill {
  label: string;
  /** Short text on the right: what the test measures, or the values tried. */
  value?: string;
  status?: NodeStatus;
  /** The pill is running: how many of its parts are done. */
  progress?: { done: number; total: number };
  inner?: ShellPill;
}

/** "auto" until the first click: the pointer opens and closes the pills. */
export type PillView = "auto" | "folded" | "open";

export interface PillNodeShellProps {
  title: string;
  /** Glyph of the block; `icon` draws something else. */
  glyph?: string;
  icon?: ReactNode;
  pills: readonly ShellPill[];
  view: PillView;
  onViewChange: (view: PillView) => void;
  /** Whether the pills are open now, for the layout of the neighbours. */
  onOpenChange?: (open: boolean) => void;
  /** Opens the Block panel, at a pill if one is given. */
  onOpenPanel: (pillId?: string) => void;
  /** Pills moved, nested or removed with the keyboard. */
  onPillsChange?: (pills: readonly ShellPill[]) => void;
  /** Leave out when there is nothing more to try: the knob is then hidden. */
  onAddPill?: () => void;
  onAddInner?: (pillId: string) => void;
  status?: NodeStatus;
  running?: boolean;
  /** Share done while running, 0–1; without it the outline sweeps. */
  progress?: number;
  selected?: boolean;
  /** How much the card shows (`cardLook.ts`), and the line under the name when zoomed in. */
  zoom?: Zoom;
  summary?: ReactNode;
  children?: ReactNode;
}

/** How long the pointer rests before the pills open, and is away before they close. */
const HOVER_MS = 150;
/** A second click within this time makes a double click. */
const CLICK_MS = 220;
const DRAG_THRESHOLD_PX = 3;
const FOCUS_RING = "focus-visible:outline-focus focus-visible:outline-2";

/** A round "+" on the outline: 16 px drawn, 32 px to hit. */
function Knob(props: { label: string; onPress: () => void; className: string }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={(event) => {
        event.stopPropagation();
        props.onPress();
      }}
      className={cn(
        "nodrag bg-surface text-foreground border-node-border hover:bg-focus hover:border-focus hover:text-primary-foreground absolute grid size-4 scale-50 cursor-pointer place-items-center rounded-full border opacity-0 after:absolute after:-inset-2 after:content-['']",
        "transition-[scale,opacity,background-color] duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none",
        "focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-offset-2",
        FOCUS_RING,
        props.className,
      )}
    >
      <Plus aria-hidden size={10} strokeWidth={2.5} />
    </button>
  );
}

/** Folder-tree lines left of a pill: ├ or └, one step further in for an inner pill. */
function TreeLines({ level, last, first }: { level: 0 | 1; last: boolean; first: boolean }) {
  const middle = PILL_HEIGHT / 2;
  const corner = (x: number, top: number) =>
    `M ${String(x)} ${String(top)} V ${String(middle - 4)} q 0 4 4 4 h 4`;
  const trunk = `M 8 ${String(first ? -7 : 0)} V ${String(PILL_HEIGHT)}`;
  const own = last ? corner(8, first ? -7 : 0) : `${trunk} M 8 ${String(middle)} h 8`;
  const d = level === 0 ? own : `${last ? "" : trunk} ${corner(22, -6)}`;
  return (
    <svg
      aria-hidden
      data-tree={last ? "last" : "branch"}
      width={32}
      height={PILL_HEIGHT}
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
    >
      <path d={d} fill="none" stroke="var(--text-muted)" strokeWidth={1.3} strokeLinecap="round" />
    </svg>
  );
}

function PillRow(props: {
  flat: FlatPill<ShellPill>;
  first: boolean;
  /** No top-level pill follows. */
  last: boolean;
  onOpen: () => void;
  onKeyDown: (event: ReactKeyboardEvent) => void;
  onAddInner?: () => void;
}) {
  const { t } = useTranslation();
  const { pill, level } = props.flat;
  const { progress } = pill;
  return (
    <li className="group/pill relative flex items-center" style={{ height: PILL_HEIGHT }}>
      <button
        type="button"
        data-pill={pill.id}
        data-level={level}
        onClick={(event) => {
          event.stopPropagation();
          props.onOpen();
        }}
        onKeyDown={props.onKeyDown}
        className={cn(
          "hover:bg-surface-2 absolute inset-x-0.5 inset-y-[3px] flex cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-[11.5px] focus-visible:-outline-offset-1",
          FOCUS_RING,
          pill.status !== undefined && "pr-7",
        )}
        // One tree step is 14 px: only the text moves in, the pill keeps its width.
        style={{ paddingLeft: level === 0 ? 18 : 32 }}
      >
        <span className="min-w-0 flex-1 truncate" title={pill.label}>
          {pill.label}
        </span>
        <span className="text-muted-foreground max-w-[55%] shrink-0 truncate font-mono text-[11px] tabular-nums">
          {progress === undefined
            ? pill.value
            : `${String(progress.done)} / ${String(progress.total)}`}
        </span>
      </button>
      <TreeLines level={level} first={props.first} last={props.last} />
      {pill.status !== undefined && (
        <StatusBadge status={pill.status} className="absolute right-1.5 size-4" />
      )}
      {props.onAddInner !== undefined && (
        <Knob
          label={t("canvas.pill.add_inner", {
            name: pill.label,
            defaultValue: "Add inner folds to {{name}}",
          })}
          onPress={props.onAddInner}
          className="-right-2 group-hover/pill:scale-100 group-hover/pill:opacity-100"
        />
      )}
    </li>
  );
}

export function PillNodeShell(props: PillNodeShellProps) {
  const { t } = useTranslation();
  const { pills, view, onViewChange, onOpenChange } = props;
  const reduced = useReducedMotion() === true;
  const [hovered, setHovered] = useState(false);
  const flat = flattenPills(pills);
  const { shown, hidden, rows } = countVisiblePills(flat.length);
  const open = rows > 0 && (view === "open" || (view === "auto" && hovered));

  // ---- Morph: one number drives the outline, the size and the pills ----
  const morph = useMotionValue(open ? 1 : 0);
  /** A key folded or opened the pills: no animation then (UI_GUIDE.md §1.3). */
  const byKey = useRef(false);
  useEffect(() => {
    const target = open ? 1 : 0;
    const instant = reduced || byKey.current;
    byKey.current = false;
    if (instant) {
      morph.jump(target);
      return undefined;
    }
    // Turning round half-way starts from where the outline is, at its speed.
    const controls = animate(morph, target, SPRING_MORPH);
    return () => {
      controls.stop();
    };
  }, [open, reduced, morph]);
  const outline = useTransform(morph, (v) => shellOutline(rows, v));
  const seams = useTransform(morph, (v) => shellSeams(rows, v));
  const dashes = useTransform(morph, (v) => `6 ${String(6 * v)}`);
  const width = useTransform(morph, shellWidth);
  const height = useTransform(morph, (v) => CARD_HEIGHT + rowsHeight(rows, v));
  const listHeight = useTransform(morph, (v) => rowsHeight(rows, v));
  const listVisibility = useTransform(morph, (v) => (v < 0.02 ? "hidden" : "visible"));

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  // ---- Pointer ----
  const hoverTimer = useRef<number | undefined>(undefined);
  const clickTimer = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      window.clearTimeout(hoverTimer.current);
      window.clearTimeout(clickTimer.current);
    },
    [],
  );
  const hover = (over: boolean) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      setHovered(over);
    }, HOVER_MS);
  };
  const press = useRef<{ x: number; y: number } | null>(null);
  const onCardClick = (event: ReactMouseEvent) => {
    const from = press.current;
    press.current = null;
    if (
      from !== null &&
      Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_THRESHOLD_PX
    ) {
      return; // that was a drag of the node
    }
    const next = open ? "folded" : "open";
    if (event.detail === 0) {
      // Enter or Space
      if (rows === 0) props.onOpenPanel();
      else {
        byKey.current = true;
        onViewChange(next);
      }
      return;
    }
    window.clearTimeout(clickTimer.current);
    if (event.detail > 1 || rows === 0) return;
    clickTimer.current = window.setTimeout(() => {
      onViewChange(next);
    }, CLICK_MS);
  };
  const openPanel = (pillId?: string) => {
    window.clearTimeout(clickTimer.current);
    if (rows > 0 && view !== "open") onViewChange("open");
    props.onOpenPanel(pillId);
  };

  // ---- Keys on a pill ----
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLButtonElement>(null);
  /** The pill that takes the focus once the edited pills are drawn; "" is the card. */
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    const active = document.activeElement;
    if (id === null || (active !== document.body && root.current?.contains(active) !== true))
      return;
    const drawn = [...(root.current?.querySelectorAll<HTMLElement>("[data-pill]") ?? [])];
    (drawn.find((el) => el.dataset["pill"] === id) ?? card.current)?.focus();
  }, [pills]);
  const onPillKey = (event: ReactKeyboardEvent, id: string) => {
    const action = pillKeyAction(event);
    if (action === null) return;
    // Never the canvas's business as well: Delete there removes the whole node.
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && (action === "open" || action === "remove")) return;
    if (action === "open") {
      openPanel(id);
      return;
    }
    const edited = applyPillKey(pills, id, action);
    if (edited === pills || props.onPillsChange === undefined) return;
    const left = flattenPills(edited);
    const index = flat.findIndex(({ pill }) => pill.id === id);
    refocus.current =
      action === "remove" ? ((left[index] ?? left[left.length - 1])?.pill.id ?? "") : id;
    props.onPillsChange(edited);
  };

  // ---- State ----
  const active = flat.find(({ pill }) => pill.progress !== undefined)?.pill.progress;
  const running = props.running === true || active !== undefined;
  const share =
    props.progress ??
    (active === undefined || active.total === 0 ? undefined : active.done / active.total);
  const status = running
    ? undefined
    : open
      ? props.status
      : worstStatus([props.status, ...flat.map(({ pill }) => pill.status)]);
  const selected = props.selected === true;
  const { zoom = "middle" } = props;
  const run = { d: outline, fill: "none", strokeWidth: 3, pathLength: 100 };
  const lastTop = flat.reduce((last, { level }, i) => (level === 0 ? i : last), 0);
  const cls = GLYPHS[props.glyph ?? ""]?.cls ?? "data";

  return (
    <motion.div
      ref={root}
      data-testid="pill-node"
      data-open={open}
      className="group/node relative"
      style={{ width, height }}
      onPointerEnter={() => {
        hover(true);
      }}
      onPointerLeave={() => {
        hover(false);
      }}
    >
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
        <motion.path
          data-shell-outline
          d={outline}
          fill="var(--surface)"
          strokeWidth={selected ? 2 : 1.2}
          className={
            selected
              ? "stroke-node-border-selected"
              : "stroke-node-border group-hover/node:stroke-muted-foreground"
          }
        />
        {rows > 0 && (
          <motion.path
            data-shell-seams
            d={seams}
            fill="none"
            stroke={open ? "var(--text-muted)" : "var(--node-border)"}
            strokeWidth={1.2}
            strokeLinecap="round"
            strokeDasharray={dashes}
          />
        )}
        {running && (
          <g data-run-outline>
            <motion.path {...run} stroke="var(--state-ring)" opacity={0.5} />
            <motion.path
              {...run}
              data-run-progress
              stroke="var(--focus)"
              {...(share === undefined
                ? { strokeDasharray: "25 75", className: "run-sweep" }
                : {
                    strokeDasharray: "100 100",
                    strokeDashoffset: 100 * (1 - Math.min(1, Math.max(0, share))),
                    className: "run-fill",
                  })}
            />
          </g>
        )}
      </svg>
      <button
        ref={card}
        type="button"
        title={props.title}
        aria-expanded={rows > 0 ? open : undefined}
        aria-label={
          rows > 0
            ? t("canvas.pill.card", {
                name: props.title,
                count: flat.length,
                defaultValue_one: "{{name}}, {{count}} item",
                defaultValue_other: "{{name}}, {{count}} items",
              })
            : props.title
        }
        onPointerDown={(event) => {
          press.current = { x: event.clientX, y: event.clientY };
        }}
        onClick={onCardClick}
        onDoubleClick={() => {
          openPanel();
        }}
        className={cn(
          "absolute inset-x-0 top-0 flex cursor-[inherit] flex-col items-center justify-center gap-0.5 rounded-[15px] px-2 focus-visible:outline-offset-2",
          FOCUS_RING,
        )}
        style={{ height: CARD_HEIGHT }}
      >
        <span aria-hidden style={{ color: `var(--block-${cls})` }}>
          {props.icon ?? <Glyph name={props.glyph ?? ""} size={glyphSize(zoom)} />}
        </span>
        <CardText name={truncateMiddle(props.title, 32)} zoom={zoom} summary={props.summary} />
      </button>
      {rows > 0 && (
        <motion.ul
          inert={!open}
          className="absolute m-0 list-none p-0"
          style={{
            top: CARD_HEIGHT,
            left: PILL_INSET,
            right: PILL_INSET,
            height: listHeight,
            opacity: morph,
            visibility: listVisibility,
            // Cuts the pills off below while they fold, but not the knobs beside them.
            clipPath: "inset(-8px -24px 0 -24px)",
          }}
        >
          {flat.slice(0, shown).map((item, i) => (
            <PillRow
              key={item.pill.id}
              flat={item}
              first={i === 0}
              last={i >= lastTop}
              onOpen={() => {
                openPanel(item.pill.id);
              }}
              onKeyDown={(event) => {
                onPillKey(event, item.pill.id);
              }}
              onAddInner={
                item.level === 0 && takesInner(item.pill) && props.onAddInner !== undefined
                  ? () => props.onAddInner?.(item.pill.id)
                  : undefined
              }
            />
          ))}
          {hidden > 0 && (
            <li className="flex items-center" style={{ height: PILL_HEIGHT }}>
              <button
                type="button"
                aria-label={t("canvas.pill.more", {
                  count: hidden,
                  defaultValue_one: "{{count}} more",
                  defaultValue_other: "{{count}} more",
                })}
                onClick={(event) => {
                  event.stopPropagation();
                  openPanel();
                }}
                className={cn(
                  "text-muted-foreground hover:bg-surface-2 mx-0.5 h-[22px] flex-1 cursor-pointer rounded-md font-mono text-[11px] tabular-nums focus-visible:-outline-offset-1",
                  FOCUS_RING,
                )}
              >
                {`+${String(hidden)}`}
              </button>
            </li>
          )}
        </motion.ul>
      )}
      {props.onAddPill !== undefined && (
        <Knob
          label={t("canvas.pill.add", { name: props.title, defaultValue: "Add to {{name}}" })}
          onPress={props.onAddPill}
          className="-bottom-2 left-1/2 -ml-2 group-hover/node:scale-100 group-hover/node:opacity-100"
        />
      )}
      {status !== undefined && <StatusBadge status={status} className="absolute -top-2 -right-2" />}
      {props.children}
    </motion.div>
  );
}
