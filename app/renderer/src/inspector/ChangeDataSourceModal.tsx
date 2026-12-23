// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ChangeDataSourceModal.tsx — "Change data source" of one Dataset block
// (plan_phase7.md §7.6): put another imported dataset in it, or import a new source for it.
import * as Dialog from "@radix-ui/react-dialog";
import { Check } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText } from "@/api/errorText";
import { useDatasetsVersion } from "@/data/importData";
import { endBatch, startBatch, usePipeline } from "@/state/pipeline";
import { markStale } from "@/state/run";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { downstreamNodeIds } from "./schema";

/** `outputs` (DATA_MODEL.md §2.5) is not in the generated schema yet. */
type Dataset = Schemas["DatasetInfo"] & { outputs?: readonly { port_id: string }[] };

export interface ChangeDataSourceModalProps {
  open: boolean;
  nodeId: string;
  currentDatasetId: string;
  projectId: string;
  onClose: () => void;
  onImportNew: (nodeId: string) => void;
}

/** Put `dataset` in the block with the ports it has, as one undo entry; nothing if it is there. */
function assignDataset(nodeId: string, dataset: Dataset): void {
  const { nodes, edges, setParam } = usePipeline.getState();
  const params = nodes.find((n) => n.id === nodeId)?.data.params;
  const outputs = dataset.outputs ?? [];
  const ports = outputs.length > 1 ? outputs.map((o) => o.port_id).join(",") : "";
  if (params?.["dataset_id"] === dataset.dataset_id && (params["output_ports"] ?? "") === ports) {
    return;
  }
  startBatch();
  setParam(nodeId, "dataset_id", dataset.dataset_id);
  setParam(nodeId, "output_ports", ports);
  endBatch();
  markStale(downstreamNodeIds(nodeId, edges));
}

export function ChangeDataSourceModal({
  open,
  nodeId,
  currentDatasetId,
  projectId,
  onClose,
  onImportNew,
}: ChangeDataSourceModalProps) {
  const { t } = useTranslation();
  const opener = useRef<Element | null>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid place-items-center bg-black/40 p-4 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0">
          <Dialog.Content
            aria-modal="true"
            onKeyDown={(event) => {
              event.stopPropagation(); // not a canvas shortcut
            }}
            // There is no Dialog.Trigger, so the element to give focus back to is kept here.
            onOpenAutoFocus={() => {
              opener.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (opener.current instanceof HTMLElement) opener.current.focus();
            }}
            className="bg-surface text-foreground shadow-float flex max-h-[calc(100dvh-2rem)] w-full max-w-lg min-w-0 origin-center flex-col gap-3 rounded-lg border p-5 transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <Dialog.Title className="text-sm font-semibold">
              {t("inspector.change_source.title", { defaultValue: "Change data source" })}
            </Dialog.Title>
            <Dialog.Description className="text-muted-foreground text-xs">
              {t("inspector.change_source.description", {
                defaultValue: "Choose an imported dataset for this block, or import a new source.",
              })}
            </Dialog.Description>
            <DatasetList
              projectId={projectId}
              currentDatasetId={currentDatasetId}
              onPick={(dataset) => {
                assignDataset(nodeId, dataset);
                onClose();
              }}
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={onClose}>
                {t("inspector.change_source.cancel", { defaultValue: "Cancel" })}
              </Button>
              <Button
                onClick={() => {
                  onImportNew(nodeId);
                }}
              >
                {t("inspector.change_source.import_new", { defaultValue: "Import new source…" })}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Loaded = { projectId: string } & ({ datasets: readonly Dataset[] } | { error: Error });

/** The project's datasets, read each time the dialog opens and after every import. */
function DatasetList({
  projectId,
  currentDatasetId,
  onPick,
}: {
  projectId: string;
  currentDatasetId: string;
  onPick: (dataset: Dataset) => void;
}) {
  const { t } = useTranslation();
  const version = useDatasetsVersion((s) => s.version);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const c = await getEngineConnection();
      return request(c, "get", "/api/v1/projects/{project_id}/datasets", {
        path: { project_id: projectId },
      });
    };
    load().then(
      ({ datasets }) => {
        if (!cancelled) setLoaded({ projectId, datasets });
      },
      (e: unknown) => {
        const error = e instanceof Error ? e : new Error(String(e));
        if (!cancelled) setLoaded({ projectId, error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, version]);

  if (loaded === null || loaded.projectId !== projectId) {
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {t("inspector.change_source.loading", { defaultValue: "Loading datasets…" })}
      </p>
    );
  }
  if ("error" in loaded) {
    return (
      <p role="alert" className="text-state-error text-xs">
        {errorText(loaded.error, t)}
      </p>
    );
  }
  if (loaded.datasets.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("inspector.change_source.empty", {
          defaultValue: "This project has no imported datasets yet.",
        })}
      </p>
    );
  }
  return (
    // The padding keeps the focus rings inside the scroll box.
    <ul className="-m-1 flex min-h-0 flex-col gap-2 overflow-y-auto p-1">
      {loaded.datasets.map((dataset) => (
        <li key={dataset.dataset_id}>
          <DatasetRow
            dataset={dataset}
            current={dataset.dataset_id === currentDatasetId}
            onPick={() => {
              onPick(dataset);
            }}
          />
        </li>
      ))}
    </ul>
  );
}

function DatasetRow({
  dataset,
  current,
  onPick,
}: {
  dataset: Dataset;
  current: boolean;
  onPick: () => void;
}) {
  const { t } = useTranslation();
  const outputCount = dataset.outputs?.length ?? 0;
  const targets = dataset.y_columns.join(", ");
  const classes = dataset.class_columns.join(", ");
  return (
    <button
      type="button"
      aria-current={current ? "true" : undefined}
      onClick={onPick}
      className={cn(
        "hover:bg-surface-2 focus-visible:outline-focus flex w-full cursor-pointer flex-col gap-1.5 rounded-md border px-3 py-2 text-left text-xs transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-offset-2",
        current && "border-primary bg-surface-2",
      )}
    >
      <span className="flex w-full items-baseline gap-3">
        <span className="min-w-0 flex-1 text-sm font-medium break-words">{dataset.name}</span>
        <span className="text-muted-foreground shrink-0 tabular-nums">
          {t("inspector.output_shape", { rows: dataset.n_samples, cols: dataset.n_variables })}
        </span>
      </span>
      <span className="flex w-full flex-wrap gap-1.5 empty:hidden">
        {current && (
          <Badge className="text-primary border-primary">
            <Check aria-hidden size={12} className="shrink-0" />
            {t("inspector.change_source.current", { defaultValue: "In use" })}
          </Badge>
        )}
        {targets !== "" && (
          <Badge>
            {t("inspector.change_source.targets", {
              names: targets,
              defaultValue: "Y: {{names}}",
            })}
          </Badge>
        )}
        {classes !== "" && (
          <Badge>
            {t("inspector.change_source.classes", {
              names: classes,
              defaultValue: "Class: {{names}}",
            })}
          </Badge>
        )}
        {dataset.has_groups && (
          <Badge>
            {t("inspector.change_source.groups", {
              n: dataset.n_groups,
              defaultValue: "Groups: {{n, number}}",
            })}
          </Badge>
        )}
        {outputCount > 1 && (
          <Badge>
            {t("inspector.change_source.outputs", {
              n: outputCount,
              defaultValue: "Outputs: {{n, number}}",
            })}
          </Badge>
        )}
      </span>
    </button>
  );
}

function Badge({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "bg-surface text-muted-foreground inline-flex max-w-full items-center gap-1 rounded-sm border px-1.5 py-0.5 tabular-nums",
        className,
      )}
    >
      {children}
    </span>
  );
}
