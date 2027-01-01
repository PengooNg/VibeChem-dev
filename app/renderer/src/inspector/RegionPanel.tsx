// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/RegionPanel.tsx — the Inspector for a selected group or frame (T4.13b;
// UI_GUIDE.md §8): rename, run, fold or dissolve, and a group's promoted parameters; a frame's
// colour and note.
import { PinOff } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { type Region, useCanvasView } from "@/state/canvasView";
import { startRun, useExecution } from "@/state/execution";
import { type Frame, type Group, NOTE_MAX, usePipeline } from "@/state/pipeline";
import { paramLabel } from "@/panel/paramUi";
import { PickerInputContext, useBlockInput } from "@/panel/pickers/pickerInput";
import { readsValues } from "@/panel/pickers/settingKinds";
import { useUndoHold } from "@/panel/undoHold";
import { useProject } from "@/state/project";
import { markStale } from "@/state/run";
import { Button } from "@/ui/Button";
import { Select } from "@/ui/Select";

import { ParamField } from "./ParamField";
import { downstreamNodeIds, type Issue, issuesForField, resolvedValues } from "./schema";
import { useBlockDetail } from "./useBlockDetail";

const NO_ISSUES: readonly Issue[] = [];
const FIELD =
  "bg-surface focus-visible:outline-focus w-full rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2";

/** Frame colours: the block classes of DATA_MODEL.md §6.3. */
const COLORS = [
  "data",
  "explore",
  "preprocess",
  "split",
  "select",
  "model",
  "transfer",
  "stats",
  "imaging",
  "deploy",
] as const;

/** A label that is never saved empty (the file format needs one): a blank edit keeps the old text. */
function LabelField({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {t("inspector.region_label")}
      </label>
      <input
        id={id}
        value={draft ?? value}
        maxLength={80}
        onChange={(event) => {
          setDraft(event.target.value);
          if (event.target.value.trim() !== "") onCommit(event.target.value);
        }}
        onBlur={() => {
          setDraft(null);
        }}
        className={`${FIELD} h-8`}
      />
    </div>
  );
}

export function NoteField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
}) {
  const id = useId();
  const undo = useUndoHold(); // one undo step for the text, not one per letter
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        maxLength={NOTE_MAX}
        rows={3}
        onChange={(event) => {
          undo.begin();
          onChange(event.target.value);
        }}
        onBlur={undo.end}
        className={`${FIELD} resize-y py-1`}
      />
    </div>
  );
}

/** One promoted parameter, edited with the inner block's own field. */
function Promoted({ group, nodeId, param }: { group: Group; nodeId: string; param: string }) {
  const { t } = useTranslation();
  const node = usePipeline((s) => s.nodes.find((n) => n.id === nodeId));
  const edges = usePipeline((s) => s.edges);
  const { setParam, resetParam, togglePromoted } = usePipeline.getState();
  const issues = useProject((s) => s.checked?.issues ?? NO_ISSUES);
  const detail = useBlockDetail(node?.data.blockId ?? null).data;
  const spec = detail?.params.find((p) => p.param_id === param);
  const values = resolvedValues(detail?.params ?? [], node?.data.params);
  const input = useBlockInput(nodeId, spec !== undefined && readsValues(spec, values));
  if (node === undefined || detail === undefined || spec === undefined) return null;
  const blockName = node.data.label ?? t(detail.title_key, { defaultValue: detail.block_id });
  const { errors, warnings } = issuesForField(issues, nodeId, param);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{blockName}</span>
        <button
          type="button"
          aria-label={t("inspector.unpin_param", { name: paramLabel(spec, t) })}
          title={t("inspector.unpin_param", { name: paramLabel(spec, t) })}
          onClick={() => {
            togglePromoted(group.group_id, nodeId, param);
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <PinOff aria-hidden size={14} />
        </button>
      </div>
      <PickerInputContext value={input}>
        <ParamField
          nodeId={nodeId}
          param={spec}
          value={values[param]}
          allValues={values}
          engineErrors={errors}
          engineWarnings={warnings}
          onChange={(next) => {
            setParam(nodeId, param, next);
            markStale(downstreamNodeIds(nodeId, edges));
          }}
          onReset={() => {
            resetParam(nodeId, param);
            markStale(downstreamNodeIds(nodeId, edges));
          }}
        />
      </PickerInputContext>
    </div>
  );
}

function RunButton({ label, members }: { label: string; members: readonly string[] }) {
  const project = useProject((s) => s.project);
  const running = useExecution((s) => s.manualRunId !== null);
  return (
    <Button
      disabled={project === null || running}
      onClick={() => {
        void startRun({ targets: [...members], lane: "manual" });
      }}
    >
      {label}
    </Button>
  );
}

function GroupPanel({ group }: { group: Group }) {
  const { t } = useTranslation();
  const { setGroup, ungroup } = usePipeline.getState();
  const promoted = group.promoted_params ?? [];
  return (
    <>
      <LabelField
        value={group.label}
        onCommit={(label) => {
          setGroup(group.group_id, { label });
        }}
      />
      <div className="flex flex-wrap gap-2">
        <RunButton label={t("region.run_group", { name: group.label })} members={group.node_ids} />
        <Button
          onClick={() => {
            setGroup(group.group_id, { collapsed: group.collapsed !== true });
          }}
        >
          {group.collapsed === true
            ? t("region.expand", { name: group.label })
            : t("region.collapse", { name: group.label })}
        </Button>
        <Button
          onClick={() => {
            ungroup(group.group_id);
            useCanvasView.getState().select(null);
          }}
        >
          {t("inspector.ungroup")}
        </Button>
      </div>
      <section className="flex flex-col gap-3 border-t pt-3">
        <h3 className="text-xs font-semibold">{t("inspector.promoted_title")}</h3>
        {promoted.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("inspector.promoted_empty")}</p>
        ) : (
          promoted.map((p) => (
            <Promoted
              key={`${p.node_id}:${p.param}`}
              group={group}
              nodeId={p.node_id}
              param={p.param}
            />
          ))
        )}
      </section>
    </>
  );
}

function FramePanel({ frame }: { frame: Frame }) {
  const { t } = useTranslation();
  const colorId = useId();
  const { setFrame, removeFrame } = usePipeline.getState();
  return (
    <>
      <LabelField
        value={frame.label}
        onCommit={(label) => {
          setFrame(frame.frame_id, { label });
        }}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={colorId} className="text-xs font-medium">
          {t("inspector.frame_color")}
        </label>
        <Select
          id={colorId}
          wrapperClassName="w-full"
          value={frame.color ?? ""}
          onChange={(event) => {
            setFrame(frame.frame_id, {
              color: event.target.value === "" ? null : (event.target.value as Frame["color"]),
            });
          }}
        >
          <option value="">{t("inspector.frame_color_none")}</option>
          {COLORS.map((c) => (
            <option key={c} value={c}>
              {t(`library.class.${c}`)}
            </option>
          ))}
        </Select>
      </div>
      <NoteField
        label={t("inspector.frame_note")}
        value={frame.notes ?? ""}
        onChange={(text) => {
          setFrame(frame.frame_id, { notes: text.trim() === "" ? null : text });
        }}
      />
      <div className="flex flex-wrap gap-2">
        <RunButton
          label={t("region.run_frame", { name: frame.label })}
          members={frame.node_ids ?? []}
        />
        <Button
          onClick={() => {
            removeFrame(frame.frame_id);
            useCanvasView.getState().select(null);
          }}
        >
          {t("inspector.remove_frame")}
        </Button>
      </div>
    </>
  );
}

export function RegionPanel({ region }: { region: Region }) {
  const { t } = useTranslation();
  const group = usePipeline((s) =>
    region.kind === "group" ? s.groups.find((g) => g.group_id === region.id) : undefined,
  );
  const frame = usePipeline((s) =>
    region.kind === "frame" ? s.frames.find((f) => f.frame_id === region.id) : undefined,
  );
  if (group !== undefined) return <GroupPanel group={group} />;
  if (frame !== undefined) return <FramePanel frame={frame} />;
  return <p className="text-muted-foreground text-xs">{t("inspector.empty")}</p>;
}
