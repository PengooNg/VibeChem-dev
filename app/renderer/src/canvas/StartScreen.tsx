// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/StartScreen.tsx — what an empty canvas offers (plan_phase7.md §3.4, F-11,
// U07). Without a project: make or open one. With one: import data, use a dataset the project
// already has, or start from a template.
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, FileUp, FolderOpen, FolderPlus } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request } from "@/api/client";
import { errorText } from "@/api/errorText";
import { addDatasetBlock, importErrorText, useDatasetsVersion } from "@/data/importData";
import { ProfileMenu } from "@/hints/ProfileMenu";
import { dispatchCommand } from "@/state/commands";
import { Button } from "@/ui/Button";

import { TemplateCards } from "./TemplateCards";

export interface StartScreenProps {
  /** The open project; `undefined` while none is open. */
  projectId: string | undefined;
  /** Pick a data file for the open project. */
  onImport: () => void;
  /** Import the example data set into the open project. */
  onExampleData: () => void;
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
        {t("start.datasets", { defaultValue: "Use an existing dataset" })}
      </h3>
      <p className="text-muted-foreground text-xs">
        {t("start.datasets_hint", {
          defaultValue: "Already in this project. Sizes are samples × variables.",
        })}
      </p>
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
              <span className="min-w-0 truncate">{d.name}</span>
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                {" · "}
                {t("inspector.output_shape", { rows: d.n_samples, cols: d.n_variables })}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Welcome() {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={PANEL}>
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-base font-semibold">
          {t("start.welcome", { defaultValue: "Welcome to VibeChem" })}
        </h2>
        <p className="text-muted-foreground text-sm">
          {t("start.welcome_hint", {
            defaultValue:
              "A project is a folder that keeps your data, pipelines and results together. Create or open one to import spectra or start from a template.",
          })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => dispatchCommand("file.new_project")}>
          <FolderPlus aria-hidden size={16} />
          {t("project.new")}
        </Button>
        <Button onClick={() => dispatchCommand("file.open_project")}>
          <FolderOpen aria-hidden size={16} />
          {t("project.open")}
        </Button>
      </div>
    </section>
  );
}

function StartData({
  projectId,
  onImport,
  onExampleData,
  importError,
}: StartScreenProps & { projectId: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={PANEL}>
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-base font-semibold">
          {t("start.data", { defaultValue: "Start with your data" })}
        </h2>
        <p className="text-muted-foreground text-sm">{t("import.empty_hint")}</p>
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
        <Button onClick={onExampleData}>
          <FileSpreadsheet aria-hidden size={16} />
          {t("app_menu.example_data", { defaultValue: "Example data" })}
        </Button>
      </div>
      <ExistingDatasets projectId={projectId} />
    </section>
  );
}

/** The way in on a canvas with no block; the caller hides it once there is one. */
export function StartScreen({ projectId, ...data }: StartScreenProps) {
  return (
    // Over the canvas, keeping bottom clearance above CanvasControls so nothing overlaps.
    <div className="pointer-events-none absolute inset-0 flex p-4 pb-16">
      <div className="pointer-events-auto m-auto flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto">
        {projectId === undefined ? (
          <Welcome />
        ) : (
          <>
            <StartData projectId={projectId} {...data} />
            <TemplateCards key={projectId} />
          </>
        )}
        <ProfileMenu />
      </div>
    </div>
  );
}
