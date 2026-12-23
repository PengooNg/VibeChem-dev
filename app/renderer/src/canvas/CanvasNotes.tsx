// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasNotes.tsx — free notes on the canvas: text boxes and arrows
// (plan_phase7.md §6.1, DATA_MODEL.md §6.3 `annotations`).
//
// Drawn in React Flow's viewport, so they pan and zoom with the blocks. The Text box and Arrow tools
// put a clear layer over the canvas for one note, then hand back to selecting. Notes and blocks are
// not selected together: picking one kind lets go of the other. A new text box is in the pipeline
// only once it holds text, so adding it is one undo step and a blank one never exists.
import { useReactFlow, useViewport, ViewportPortal, type XYPosition } from "@xyflow/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { useCanvasView } from "@/state/canvasView";
import {
  type Annotation,
  type ArrowAnnotation,
  endBatch,
  NOTE_MAX,
  shiftNote,
  startBatch,
  type TextAnnotation,
  usePipeline,
} from "@/state/pipeline";
import { cn } from "@/ui/utils";

import { ignoredKey } from "./shortcuts";

/** A press that moves less is a click, screen px. */
const DRAG_THRESHOLD = 3;
/** Arrow-key step, canvas px; `Shift` makes it four times as long (as React Flow moves blocks). */
const KEY_STEP = 5;
const KEY_MOVES: Readonly<Record<string, XYPosition>> = {
  ArrowLeft: { x: -KEY_STEP, y: 0 },
  ArrowRight: { x: KEY_STEP, y: 0 },
  ArrowUp: { x: 0, y: -KEY_STEP },
  ArrowDown: { x: 0, y: KEY_STEP },
};
/** Radius of an arrow's end handle, drawn and for the pointer (C1), screen px. */
const HANDLE = { drawn: 5, hit: 16 };
const TEXT_BOX = "absolute top-0 left-0 w-max max-w-[32ch] min-w-8 rounded-sm border px-2 py-1";
const TEXT = "text-[13px] leading-snug break-words whitespace-pre-wrap";

/** Notes copied last; kept across tabs, as copied blocks are. */
let clipboard: readonly Annotation[] = [];

const at = ({ x, y }: XYPosition) => `translate(${String(x)}px, ${String(y)}px)`;

/** Move notes from where they were when the move began. */
function moveNotes(from: readonly Annotation[], { x, y }: XYPosition): void {
  for (const note of from) usePipeline.getState().updateAnnotation(note.id, shiftNote(note, x, y));
}

/** The field of a text box being written; `onDone` runs once, on `Esc` (`byKey`) or on blur. */
function NoteEditor(props: {
  at: XYPosition;
  text: string;
  onDone: (text: string, byKey: boolean) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(props.text);
  const field = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    // Without `preventScroll` the browser would scroll the canvas box to a field at its edge.
    field.current?.focus({ preventScroll: true });
  }, []);
  const finish = (byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    props.onDone(text, byKey);
  };
  return (
    <textarea
      ref={field}
      rows={1}
      maxLength={NOTE_MAX}
      value={text}
      aria-label={t("canvas.note_edit", { defaultValue: "Note text" })}
      onChange={(event) => {
        setText(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      }}
      onBlur={() => {
        finish(false);
      }}
      style={{ transform: at(props.at) }}
      className={cn(
        TEXT_BOX,
        TEXT,
        "nopan nowheel bg-surface border-focus outline-focus pointer-events-auto field-sizing-content resize-none outline-1 select-text",
      )}
    />
  );
}

/** One arrow: its line and head, a wide clear line to press, and its end handles when selected. */
function Arrow({
  note,
  zoom,
  selected,
  head,
  onEnd,
}: {
  note: Omit<ArrowAnnotation, "id" | "kind">;
  zoom: number;
  selected: boolean;
  head: string;
  onEnd?: (event: ReactPointerEvent, end: "start" | "end") => void;
}) {
  const { x1, y1, x2, y2 } = note;
  // On a short arrow the handles leave the middle third to the shaft.
  const hit = Math.min(HANDLE.hit / zoom, Math.hypot(x2 - x1, y2 - y1) / 3);
  return (
    <>
      <line
        {...{ x1, y1, x2, y2 }}
        pointerEvents="stroke"
        className="stroke-transparent"
        strokeWidth={20 / zoom}
      />
      <line
        {...{ x1, y1, x2, y2 }}
        strokeWidth={1.25}
        markerEnd={`url(#${head})`}
        className={cn(
          "group-focus-visible/arrow:stroke-focus",
          selected ? "stroke-foreground" : "stroke-muted-foreground",
        )}
      />
      {selected &&
        (["start", "end"] as const).map((end) => {
          const [cx, cy] = end === "start" ? [x1, y1] : [x2, y2];
          return (
            <g key={end} data-handle={end} onPointerDown={(event) => onEnd?.(event, end)}>
              <circle {...{ cx, cy }} r={hit} className="pointer-events-auto fill-transparent" />
              <circle
                {...{ cx, cy }}
                r={HANDLE.drawn / zoom}
                strokeWidth={1.5 / zoom}
                className="fill-surface stroke-focus"
              />
            </g>
          );
        })}
    </>
  );
}

export function CanvasNotes() {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const head = useId();
  const annotations = usePipeline((s) => s.annotations);
  const { addTextNote, addArrowNote, updateAnnotation } = usePipeline.getState();
  const tool = useCanvasView((s) => s.tool);
  const notes = useCanvasView((s) => s.notes);
  const { selectNotes, setTool } = useCanvasView.getState();
  /** The text box being written; `id: null` for a new one. */
  const [editing, setEditing] = useState<{
    id: string | null;
    at: XYPosition;
    text: string;
  } | null>(null);
  /** The arrow being drawn. */
  const [line, setLine] = useState<Omit<ArrowAnnotation, "id" | "kind"> | null>(null);
  const drag = useRef<AbortController | null>(null);

  // Blocks or wires picked by any means (click, box, Select all) let go of the notes.
  const blockPicked = usePipeline(
    (s) => s.nodes.some((n) => n.selected === true) || s.edges.some((e) => e.selected === true),
  );
  useEffect(() => {
    if (blockPicked) useCanvasView.getState().selectNotes([]);
  }, [blockPicked]);

  useEffect(
    () => () => {
      if (drag.current === null || drag.current.signal.aborted) return;
      drag.current.abort();
      endBatch();
    },
    [],
  );

  /**
   * Follow the pointer from a press until it is let go. `move` gets the distance from the press and
   * `end` whether it moved at all, both in canvas px.
   */
  const follow = (
    press: ReactPointerEvent,
    move: (by: XYPosition) => void,
    end: (by: XYPosition | null) => void,
  ) => {
    const { pointerId, clientX, clientY } = press;
    const from = flow.screenToFlowPosition({ x: clientX, y: clientY });
    let by: XYPosition | null = null;
    drag.current?.abort();
    const stop = new AbortController();
    drag.current = stop;
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const far = Math.hypot(event.clientX - clientX, event.clientY - clientY);
      if (by === null && far <= DRAG_THRESHOLD) return;
      const to = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      by = { x: to.x - from.x, y: to.y - from.y };
      move(by);
    };
    const onEnd = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      stop.abort();
      end(by);
    };
    window.addEventListener("pointermove", onMove, { signal: stop.signal });
    window.addEventListener("pointerup", onEnd, { signal: stop.signal });
    window.addEventListener("pointercancel", onEnd, { signal: stop.signal });
  };

  /** Select the pressed note (`Ctrl/⌘`: add or take it) and drag every selected one with it. */
  const pressNote = (event: ReactPointerEvent, id: string) => {
    if (event.button !== 0) return;
    const { notes: before } = useCanvasView.getState();
    const has = before.includes(id);
    const ids =
      event.ctrlKey || event.metaKey
        ? has
          ? before.filter((n) => n !== id)
          : [...before, id]
        : has
          ? before
          : [id];
    selectNotes(ids);
    if (!ids.includes(id)) return;
    const moved = usePipeline.getState().annotations.filter((a) => ids.includes(a.id));
    startBatch();
    follow(
      event,
      (by) => {
        moveNotes(moved, by);
      },
      endBatch,
    );
  };

  const pressEnd = (event: ReactPointerEvent, note: ArrowAnnotation, end: "start" | "end") => {
    if (event.button !== 0) return;
    event.stopPropagation(); // the arrow itself stays
    startBatch();
    follow(
      event,
      ({ x, y }) => {
        updateAnnotation(
          note.id,
          end === "start"
            ? { x1: note.x1 + x, y1: note.y1 + y }
            : { x2: note.x2 + x, y2: note.y2 + y },
        );
      },
      endBatch,
    );
  };

  const drawArrow = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    const from = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    follow(
      event,
      ({ x, y }) => {
        setLine({ x1: from.x, y1: from.y, x2: from.x + x, y2: from.y + y });
      },
      (by) => {
        setLine(null);
        if (by === null) return; // a click draws nothing: the tool stays
        const id = addArrowNote(from, { x: from.x + by.x, y: from.y + by.y });
        setTool("select");
        selectNotes([id]);
      },
    );
  };

  const edit = (note: TextAnnotation) => {
    setEditing({ id: note.id, at: { x: note.x, y: note.y }, text: note.text });
  };

  /** `Enter` opens a text box or selects an arrow; the arrow keys move the selection. */
  const onNoteKey = (event: ReactKeyboardEvent, note: Annotation) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey) return;
    const step = KEY_MOVES[event.key];
    if (event.key === "Enter") {
      if (note.kind === "text") edit(note);
      else selectNotes([note.id]);
    } else if (step !== undefined) {
      const ids = notes.includes(note.id) ? notes : [note.id];
      const by = event.shiftKey ? 4 : 1;
      startBatch();
      moveNotes(
        annotations.filter((a) => ids.includes(a.id)),
        { x: step.x * by, y: step.y * by },
      );
      endBatch();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  // Before the canvas shortcuts and React Flow: with a note selected these keys mean the note.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const view = useCanvasView.getState();
      if (event.repeat || ignoredKey(event)) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]'))
        return;
      const pipeline = usePipeline.getState();
      const hasFlowSelection =
        pipeline.nodes.some((n) => n.selected === true) ||
        pipeline.edges.some((e) => e.selected === true);
      const focused = document.activeElement?.closest("[data-note]")?.getAttribute("data-note");
      const wanted = view.notes.length > 0 ? view.notes : hasFlowSelection ? [] : [focused];
      const picked = pipeline.annotations.filter((a) => wanted.includes(a.id));
      const ids = picked.map((a) => a.id);
      const key = event.key.toLowerCase();
      const command = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
      if (key === "escape") {
        if (view.tool === "select") {
          view.selectNotes([]);
          return;
        }
        drag.current?.abort();
        setLine(null);
        view.setTool("select");
      } else if ((key === "delete" || key === "backspace") && ids.length > 0) {
        pipeline.removeAnnotations(ids);
        view.selectNotes([]);
      } else if (command && key === "c") {
        if (window.getSelection()?.isCollapsed === false) return; // the selected text is copied
        clipboard = picked; // empty when blocks are copied: `Ctrl/⌘+V` then means the blocks
        if (ids.length === 0) return;
      } else if (command && key === "v" && clipboard.length > 0) {
        const pasted = pipeline.pasteAnnotations(clipboard);
        clipboard = usePipeline.getState().annotations.filter((a) => pasted.includes(a.id));
        view.selectNotes(pasted);
      } else if (command && key === "d" && ids.length > 0) {
        view.selectNotes(pipeline.duplicateAnnotations(ids));
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, []);

  const arrows = annotations.filter((a) => a.kind === "arrow");
  return (
    <>
      <ViewportPortal>
        <svg
          width={1}
          height={1}
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
        >
          <defs>
            <marker
              id={head}
              viewBox="0 0 8 8"
              refX={7}
              refY={4}
              markerWidth={8}
              markerHeight={8}
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M0 0.5 L8 4 L0 7.5 z" fill="context-stroke" />
            </marker>
          </defs>
          {arrows.map((note) => (
            <g
              key={note.id}
              data-note={note.id}
              data-selected={notes.includes(note.id)}
              role="group"
              tabIndex={0}
              aria-label={t("canvas.note_arrow", { defaultValue: "Arrow note" })}
              onPointerDown={(event) => {
                pressNote(event, note.id);
              }}
              onKeyDown={(event) => {
                onNoteKey(event, note);
              }}
              className="nopan group/arrow cursor-move outline-none"
            >
              <Arrow
                note={note}
                zoom={zoom}
                head={head}
                selected={notes.includes(note.id)}
                onEnd={(event, end) => {
                  pressEnd(event, note, end);
                }}
              />
            </g>
          ))}
          {line !== null && <Arrow note={line} zoom={zoom} head={head} selected={false} />}
        </svg>
        {annotations.map((note) =>
          note.kind !== "text" || note.id === editing?.id ? null : (
            <div
              key={note.id}
              data-note={note.id}
              data-selected={notes.includes(note.id)}
              role="group"
              tabIndex={0}
              aria-label={t("canvas.note_text", {
                text: note.text,
                defaultValue: "Text note: {{text}}",
              })}
              onPointerDown={(event) => {
                pressNote(event, note.id);
              }}
              onDoubleClick={() => {
                edit(note);
              }}
              onKeyDown={(event) => {
                onNoteKey(event, note);
              }}
              style={{ transform: at(note) }}
              className={cn(
                TEXT_BOX,
                TEXT,
                "nopan text-foreground focus-visible:outline-focus pointer-events-auto cursor-move focus-visible:outline-2 focus-visible:outline-offset-2",
                notes.includes(note.id)
                  ? "border-node-border-selected bg-surface"
                  : "border-border/60 bg-surface/85 hover:border-border",
              )}
            >
              {note.text}
            </div>
          ),
        )}
        {editing !== null && (
          <NoteEditor
            key={editing.id ?? "new"}
            at={editing.at}
            text={editing.text}
            onDone={(text, byKey) => {
              setEditing(null);
              let { id } = editing;
              if (id !== null) updateAnnotation(id, { text });
              else if (text.trim() !== "") id = addTextNote(editing.at, text);
              if (byKey && id !== null) selectNotes([id]);
            }}
          />
        )}
      </ViewportPortal>
      {tool !== "select" && (
        <div
          data-testid="note-layer"
          onPointerDown={tool === "arrow" ? drawArrow : undefined}
          onClick={(event) => {
            if (tool !== "text") return;
            setTool("select");
            selectNotes([]);
            const point = { x: event.clientX, y: event.clientY };
            setEditing({ id: null, at: flow.screenToFlowPosition(point), text: "" });
          }}
          className={cn(
            "absolute inset-0 z-(--z-overlay) touch-none",
            tool === "text" ? "cursor-text" : "cursor-crosshair",
          )}
        />
      )}
    </>
  );
}
