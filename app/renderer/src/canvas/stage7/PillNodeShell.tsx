// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/PillNodeShell.tsx — a block card and the pills under it, in one
// outline that morphs between folded and open (plan_phase7.md §6.3, §6.4).
//
// Presentational. Until the first click the pills open while the pointer rests on the node; a click
// then folds or opens them for good, a double click opens them and the panel. Without pills it is a
// plain card. The canvas node puts its port handles in `children`.
//
// A click on a pill picks it, a double click opens its panel. Dragging one does what Alt + arrows do:
// the pills show the outcome on the way, sliding to their new places, and it counts once the pill is
// let go.
import { X } from "lucide-react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { SPRING_MORPH } from "@/ui/motion";
import { cn } from "@/ui/utils";

import { Glyph } from "../glyphs/Glyph";
import { GLYPHS } from "../glyphs/glyphs";
import { CARD_HEIGHT } from "../nodeGeometry";
import { Knob } from "./AddMenu";
import { type NodeStatus, worstStatus } from "./nodeStatus";
import {
  applyPillKey,
  countVisiblePills,
  dragPill,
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
  /** A click picks a pill; without this it opens the panel, as a double click does. */
  onPickPill?: (pillId: string) => void;
  /** The pill that is picked. */
  picked?: string | null;
  /** The pointer or the focus comes to a pill (`true`) or leaves it. */
  onHoverPill?: (pill: FlatPill<ShellPill>, over: boolean) => void;
  /** Pills moved, nested or removed. */
  onPillsChange?: (pills: readonly ShellPill[]) => void;
  /** The pills can be moved, but none removed: they are not the node's to lose. */
  fixedSet?: boolean;
  /** Ctrl/⌘ + D: the copy gets the id `duplicatePill` gives it. */
  onDuplicatePill?: (pillId: string) => void;
  /** The "+" at the lower edge; nothing when there is nothing more to add. */
  knob?: ReactNode;
  /** Its menu is open: the pills stay as they are, wherever the pointer is. */
  held?: boolean;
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
/** A pill pressed and moved further than this is dragged. */
const PILL_DRAG_PX = 4;
/** How a pill gets to its new place while one is dragged: `--dur-1` and `--ease-in-out` (C7). */
const SLIDE = { duration: 120, easing: "cubic-bezier(0.77, 0, 0.175, 1)" };
const FOCUS_RING = "focus-visible:outline-focus focus-visible:outline-2";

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

/**
 * Slides a row from where it was to where it is now, while `slides`. In card px, so the zoom of the
 * canvas does not matter. A key moves it without (UI_GUIDE.md §1.3).
 */
function useSlide(place: number, slides: boolean) {
  const row = useRef<HTMLLIElement>(null);
  const was = useRef(place);
  useLayoutEffect(() => {
    const by = was.current - place;
    was.current = place;
    if (by === 0 || !slides || document.documentElement.dataset["motion"] === "reduced") return;
    row.current?.animate?.(
      [{ translate: `0 ${String(by * PILL_HEIGHT)}px` }, { translate: "0 0" }],
      SLIDE,
    );
  }, [place, slides]);
  return row;
}

function PillRow(props: {
  flat: FlatPill<ShellPill>;
  /** Its row, from the top. */
  place: number;
  /** A pill is being dragged: rows that change places slide there. */
  slides: boolean;
  fixedSet: boolean;
  first: boolean;
  /** No top-level pill follows. */
  last: boolean;
  picked: boolean;
  dragged: boolean;
  /** It can be moved, nested and removed. */
  editable: boolean;
  onClick: (event: ReactMouseEvent) => void;
  onDoubleClick: (event: ReactMouseEvent) => void;
  onKeyDown: (event: ReactKeyboardEvent) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onHover: (over: boolean) => void;
  onAddInner?: () => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const { pill, level } = props.flat;
  const { progress } = pill;
  const value =
    progress === undefined ? pill.value : `${String(progress.done)} / ${String(progress.total)}`;
  const row = useSlide(props.place, props.slides);
  return (
    <li
      ref={row}
      data-dragged={props.dragged || undefined}
      className="group/pill data-dragged:bg-surface-2 relative flex items-center rounded-md"
      style={{ height: PILL_HEIGHT }}
      onPointerEnter={() => {
        props.onHover(true);
      }}
      onPointerLeave={() => {
        props.onHover(false);
      }}
    >
      <button
        type="button"
        data-pill={pill.id}
        data-level={level}
        aria-current={props.picked ? "true" : undefined}
        aria-keyshortcuts={
          !props.editable
            ? undefined
            : props.fixedSet
              ? "Alt+ArrowUp Alt+ArrowDown"
              : "Alt+ArrowUp Alt+ArrowDown Alt+ArrowRight Alt+ArrowLeft Control+D Delete"
        }
        onClick={props.onClick}
        onDoubleClick={props.onDoubleClick}
        onKeyDown={props.onKeyDown}
        onPointerDown={props.onPointerDown}
        onFocus={() => {
          props.onHover(true);
        }}
        onBlur={() => {
          props.onHover(false);
        }}
        className={cn(
          "hover:bg-hover aria-[current=true]:bg-selected absolute inset-x-0.5 inset-y-[3px] flex cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-[11.5px] focus-visible:-outline-offset-1",
          // The hit area fills the row: rows touch, so it cannot be taller without overlap (C1).
          "after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']",
          FOCUS_RING,
          props.editable && "nodrag nopan touch-none",
          props.dragged && "cursor-grabbing",
          pill.status !== undefined && "pr-7",
        )}
        // One tree step is 14 px: only the text moves in, the pill keeps its width.
        style={{ paddingLeft: level === 0 ? 18 : 32 }}
      >
        <span className="min-w-0 flex-1 truncate" title={pill.label}>
          {pill.label}
        </span>
        <span
          className="text-muted-foreground max-w-[65%] shrink-0 truncate font-mono text-[11px] tabular-nums"
          title={value}
        >
          {value}
        </span>
      </button>
      <TreeLines level={level} first={props.first} last={props.last} />
      {props.onRemove !== undefined && (
        <button
          type="button"
          // The keyboard has Delete on the pill itself.
          tabIndex={-1}
          data-remove={pill.id}
          aria-label={t("canvas.pill.remove", {
            name: pill.label,
            defaultValue: "Remove {{name}}",
          })}
          title={t("canvas.pill.remove", { name: pill.label, defaultValue: "Remove {{name}}" })}
          onClick={(event) => {
            event.stopPropagation();
            props.onRemove?.();
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
          }}
          className={cn(
            "nodrag nopan bg-surface-2 text-muted-foreground hover:text-foreground pointer-events-none absolute grid size-4 cursor-pointer place-items-center rounded-sm opacity-0 after:absolute after:top-1/2 after:left-1/2 after:size-8 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']",
            "transition-opacity duration-(--dur-1) group-hover/pill:pointer-events-auto group-hover/pill:opacity-100 motion-reduce:transition-none",
            // Clear of the badge and of the knob, whose hit areas reach into the pill (C1b).
            pill.status !== undefined
              ? "right-10"
              : props.onAddInner === undefined
                ? "right-2"
                : "right-6",
          )}
        >
          <X aria-hidden size={11} strokeWidth={2.25} />
        </button>
      )}
      {pill.status !== undefined && (
        <StatusBadge status={pill.status} className="absolute right-1.5 size-4" />
      )}
      {props.onAddInner !== undefined && (
        <Knob
          label={t("canvas.pill.add_inner", {
            name: pill.label,
            defaultValue: "Add inner: {{name}}",
          })}
          onClick={props.onAddInner}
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
  /** The pill being dragged, and the pills as they would be if it were let go now. */
  const [drag, setDrag] = useState<{ id: string; pills: readonly ShellPill[] } | null>(null);
  const held = hovered || props.held === true || drag !== null;
  const open = rows > 0 && (view === "open" || (view === "auto" && held));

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
    if (event.repeat && (action === "open" || action === "remove" || action === "duplicate"))
      return;
    if (action === "open") {
      openPanel(id);
      return;
    }
    if (action === "remove" && props.fixedSet === true) return;
    const edited = applyPillKey(pills, id, action);
    if (edited === pills) return;
    if (action === "duplicate") {
      const copy = flattenPills(edited).find(({ pill }) =>
        flat.every((f) => f.pill.id !== pill.id),
      );
      refocus.current = copy?.pill.id ?? id;
      props.onDuplicatePill?.(id);
      return;
    }
    if (props.onPillsChange === undefined) return;
    const left = flattenPills(edited);
    const index = flat.findIndex(({ pill }) => pill.id === id);
    refocus.current =
      action === "remove" ? ((left[index] ?? left[left.length - 1])?.pill.id ?? "") : id;
    props.onPillsChange(edited);
  };

  // ---- Dragging a pill ----
  /** The press became a drag: the click that ends it is none. */
  const wasDragged = useRef(false);
  const stopDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(
    () => () => {
      stopDrag.current?.();
    },
    [],
  );
  const onPillPress = (event: ReactPointerEvent<HTMLElement>, id: string) => {
    wasDragged.current = false;
    const { onPillsChange } = props;
    if (event.button !== 0 || onPillsChange === undefined) return;
    const { clientX: x, clientY: y, currentTarget: at } = event;
    // The canvas may be zoomed; the pills are measured in card px.
    const drawn = at.offsetHeight > 0 ? at.getBoundingClientRect().height / at.offsetHeight : 1;
    const scale = drawn > 0 ? drawn : 1;
    let now = pills;
    stopDrag.current?.();
    // On the window: the pill's element moves among the others on the way.
    const listening = new AbortController();
    const { signal } = listening;
    const end = () => {
      listening.abort();
      setDrag(null);
    };
    stopDrag.current = end;
    window.addEventListener(
      "pointermove",
      (move) => {
        const [dx, dy] = [move.clientX - x, move.clientY - y];
        if (!wasDragged.current && Math.hypot(dx, dy) <= PILL_DRAG_PX) return;
        wasDragged.current = true;
        now = dragPill(pills, id, dx / scale, dy / scale);
        setDrag({ id, pills: now });
      },
      { signal },
    );
    window.addEventListener(
      "pointerup",
      () => {
        end();
        if (now === pills) return;
        refocus.current = id;
        onPillsChange(now);
      },
      { signal },
    );
    window.addEventListener("pointercancel", end, { signal });
    window.addEventListener(
      "keydown",
      (key) => {
        if (key.key !== "Escape") return;
        key.stopPropagation();
        key.preventDefault();
        end();
      },
      { signal, capture: true },
    );
  };
  const onPillClick = (event: ReactMouseEvent, id: string) => {
    if (wasDragged.current) {
      wasDragged.current = false;
      event.stopPropagation();
      return;
    }
    if (props.onPickPill === undefined) {
      event.stopPropagation();
      openPanel(id);
      return;
    }
    // On to the canvas, which picks the node and lets an open panel follow it.
    if (view !== "open") onViewChange("open");
    props.onPickPill(id);
  };
  const onRemove = ({ pill, level }: FlatPill<ShellPill>) => {
    const { onPillsChange } = props;
    // The last test stays; a value can go, and so can a test inside another one.
    if (onPillsChange === undefined || props.fixedSet === true) return undefined;
    if (pill.type !== "value" && level === 0 && pills.length < 2) return undefined;
    return () => {
      onPillsChange(applyPillKey(pills, pill.id, "remove"));
    };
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
  const drawn = drag === null ? flat : flattenPills(drag.pills);
  const lastTop = drawn.reduce((last, { level }, i) => (level === 0 ? i : last), 0);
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
          "absolute inset-x-0 top-0 flex cursor-[inherit] flex-col items-center justify-center gap-0.5 rounded-[15px] px-2 py-1 focus-visible:outline-offset-2",
          FOCUS_RING,
        )}
        style={{ height: CARD_HEIGHT }}
      >
        <span aria-hidden style={{ color: `var(--block-${cls})` }}>
          {props.icon ?? <Glyph name={props.glyph ?? ""} size={glyphSize(zoom)} />}
        </span>
        <CardText name={truncateMiddle(props.title, 38)} zoom={zoom} />
      </button>
      {zoom !== "far" && props.summary !== undefined && props.summary !== "" && (
        <span
          data-testid="node-summary"
          data-summary-position={rows > 0 ? "above" : "below"}
          className={cn(
            "text-muted-foreground pointer-events-none absolute left-1/2 -translate-x-1/2 text-[10.5px] leading-tight whitespace-nowrap tabular-nums empty:hidden",
            rows > 0 ? "bottom-full mb-2.5" : "top-full mt-1.5",
          )}
        >
          {props.summary}
        </span>
      )}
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
          {drawn.slice(0, shown).map((item, i) => (
            <PillRow
              key={item.pill.id}
              flat={item}
              place={i}
              slides={drag !== null && !reduced}
              fixedSet={props.fixedSet === true}
              first={i === 0}
              last={i >= lastTop}
              picked={props.picked === item.pill.id}
              dragged={drag?.id === item.pill.id}
              editable={props.onPillsChange !== undefined}
              onClick={(event) => {
                onPillClick(event, item.pill.id);
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                if (props.onPickPill !== undefined) openPanel(item.pill.id);
              }}
              onPointerDown={(event) => {
                onPillPress(event, item.pill.id);
              }}
              onHover={(over) => {
                // Pills that slide past the pointer while one is dragged are not pointed at.
                if (drag === null || drag.id === item.pill.id) props.onHoverPill?.(item, over);
              }}
              onRemove={onRemove(item)}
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
                  "text-muted-foreground hover:bg-hover relative mx-0.5 h-[22px] flex-1 cursor-pointer rounded-md font-mono text-[11px] tabular-nums after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-[''] focus-visible:-outline-offset-1",
                  FOCUS_RING,
                )}
              >
                {`+${String(hidden)}`}
              </button>
            </li>
          )}
        </motion.ul>
      )}
      {props.knob}
      {status !== undefined && <StatusBadge status={status} className="absolute -top-2 -right-2" />}
      {props.children}
    </motion.div>
  );
}
