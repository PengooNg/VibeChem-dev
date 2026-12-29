// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/StartScreen.tsx — what an empty canvas offers (plan_phase7.md §3.4, F-11,
// U07): import data, take an example dataset, open or make a project. With a project also the
// datasets it already has, and the templates.
import { useQuery } from "@tanstack/react-query";
import { FileUp, FolderOpen, FolderPlus } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { type ExampleDatasetId, getEngineConnection, request } from "@/api/client";
import { errorText } from "@/api/errorText";
import { addDatasetBlock, importErrorText, useDatasetsVersion } from "@/data/importData";
import { ProfileMenu } from "@/hints/ProfileMenu";
import { dispatchCommand } from "@/state/commands";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { useWindowDrag } from "./shortcuts";
import { TemplateCards } from "./TemplateCards";

export interface StartScreenProps {
  /** The open project; `undefined` while none is open. */
  projectId: string | undefined;
  /** Pick a data file, for the open project or a new one. */
  onImport: () => void;
  /** Import an example dataset. */
  onExampleData: (id?: ExampleDatasetId) => void;
  /** Why the last import started here failed. */
  importError: Error | null;
}

const PANEL = "bg-surface flex w-full flex-col gap-3 rounded-lg border p-4";

/** The project's datasets; clicking one puts it on the canvas. Nothing while there are none. */
function ExistingDatasets({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  const version = useDatasetsVersion((s) => s.version);
  const { data, error } = useQuery({
    queryKey: ["datasets", projectId, version],
    queryFn: async () => {
      const c = await getEngineConnection();
      const list = await request(c, "get", "/api/v1/projects/{project_id}/datasets", {
        path: { project_id: projectId },
      });
      return list.datasets ?? [];
    },
  });
  if (error !== null) {
    return (
      <p role="alert" className="text-state-error text-xs">
        {errorText(error, t)}
      </p>
    );
  }
  if (data === undefined || data.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <h3 id={headingId} className="text-sm font-medium">
        {t("start.datasets")}
      </h3>
      {/* The padding keeps the focus ring of a button at the edge inside the scrolled list. */}
      <ul
        aria-labelledby={headingId}
        className="-m-1 flex max-h-40 flex-wrap gap-2 overflow-y-auto p-1"
      >
        {data.map((d) => (
          <li key={d.dataset_id} className="max-w-full min-w-0">
            <Button
              title={d.name}
              className="max-w-full"
              onClick={() => {
                addDatasetBlock(d);
              }}
            >
              <span className="min-w-0 truncate">
                {t("predict.dataset_option", { name: d.name, count: d.n_samples })}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The datasets of main/exampleData.ts, with the English texts until the string files have them. */
const EXAMPLES: readonly {
  id: ExampleDatasetId;
  title: string;
  hint: string;
  shape: string;
  synthetic: boolean;
}[] = [
  {
    id: "olive_oil_ftir",
    title: "Olive oil FTIR",
    hint: "60 oils from 4 countries, two scans each. Find where an oil comes from.",
    shape: "120 × 570",
    synthetic: false,
  },
  {
    id: "wheat_nir",
    title: "Wheat flour NIR",
    hint: "36 field plots, two scans each. Predict protein and moisture.",
    shape: "72 × 160",
    synthetic: true,
  },
  {
    id: "polymer_raman",
    title: "Polymer Raman",
    hint: "3 polymers with fluorescence and cosmic-ray spikes. Clean up, then classify.",
    shape: "60 × 300",
    synthetic: true,
  },
  {
    id: "nir_transfer",
    title: "Two-instrument NIR",
    hint: "30 tablets on 2 instruments, with outliers and missing values.",
    shape: "60 × 150",
    synthetic: true,
  },
];

function ExampleDatasets({ onPick }: { onPick: (id: ExampleDatasetId) => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <h3 id={headingId} className="text-sm font-medium">
        {t("app_menu.example_datasets", { defaultValue: "Example datasets" })}
      </h3>
      <ul
        aria-labelledby={headingId}
        className="grid grid-cols-[repeat(auto-fit,minmax(min(14rem,100%),1fr))] gap-2"
      >
        {EXAMPLES.map(({ id, title, hint, shape, synthetic }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => {
                onPick(id);
              }}
              className="hover:bg-surface-2 focus-visible:outline-focus flex h-full w-full cursor-pointer flex-col items-start gap-1 rounded-md border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <span className="text-sm font-semibold">
                {t(`examples.${id}.title`, { defaultValue: title })}
              </span>
              <span className="text-muted-foreground text-xs">
                {t(`examples.${id}.hint`, { defaultValue: hint })}
              </span>
              <span className="text-muted-foreground mt-auto text-xs tabular-nums">
                {shape}
                {/* C15: data that nobody measured says so. */}
                {synthetic && ` · ${t("examples.illustrative", { defaultValue: "Illustrative" })}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StartData({ projectId, onImport, onExampleData, importError }: StartScreenProps) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={PANEL}>
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-base font-semibold">
          {t(projectId === undefined ? "start.welcome" : "start.data")}
        </h2>
        {projectId === undefined && (
          <p className="text-muted-foreground text-sm">{t("start.welcome_hint")}</p>
        )}
      </div>
      {importError !== null && (
        <p role="alert" className="text-state-error text-xs">
          {importErrorText(importError, t)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onImport}>
          <FileUp aria-hidden size={16} />
          {t("import.button")}
        </Button>
        <Button onClick={() => dispatchCommand("file.open_project")}>
          <FolderOpen aria-hidden size={16} />
          {t("project.open")}
        </Button>
        <Button onClick={() => dispatchCommand("file.new_project")}>
          <FolderPlus aria-hidden size={16} />
          {t("project.new")}
        </Button>
      </div>
      {projectId !== undefined && <ExistingDatasets projectId={projectId} />}
      <ExampleDatasets onPick={onExampleData} />
    </section>
  );
}

/** The way in on a canvas with no block; the caller hides it once there is one. */
export function StartScreen(props: StartScreenProps) {
  const drag = useWindowDrag();
  return (
    // Over the canvas, keeping clearance above CanvasControls and beside the right drawer rail.
    // A block or a file held over it goes to the canvas behind, which shows where files may drop.
    <div
      className={cn(
        "pointer-events-none absolute inset-0 flex p-4 pr-16 pb-16 min-[1000px]:px-16",
        drag?.kind === "files" && "invisible",
      )}
    >
      <div
        data-testid="start-card"
        className={cn(
          "m-auto flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto transition-opacity duration-(--dur-1) ease-(--ease-out) motion-reduce:transition-none",
          drag === null ? "pointer-events-auto" : "pointer-events-none opacity-60",
        )}
      >
        <StartData {...props} />
        {props.projectId !== undefined && <TemplateCards key={props.projectId} />}
        <ProfileMenu />
      </div>
    </div>
  );
}
