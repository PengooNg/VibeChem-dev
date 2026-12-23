// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/shell/ReportProblemModal.tsx — "Report a problem" (plan_phase7.md §12.6). The app
// sends nothing: it shows the exact text and hands it to the browser or the mail program.
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { Switch } from "@/ui/Switch";
import { copyText } from "@/viewers/format";

interface ReportBridge {
  /** The diagnostics block, already without paths, file names and data (main/diagnostics.ts). */
  reportDiagnostics?(): Promise<unknown>;
  openReport?(
    target: "github" | "email",
    report: { title: string; body: string; shortBody: string },
  ): Promise<unknown>;
}
const bridge = () => window.vibechem as unknown as ReportBridge | undefined;

// Everything from the start of a path to the end of the line: a folder name may hold spaces, and
// removing too much is better than leaving a name.
const PATH =
  /(?:file:\/\/|\b[A-Za-z]:[\\/]|\\\\|~[\\/]|(?<![\w.:/\\-])\/(?=[^\s/]+\/)|[^\s"'()\\:]+\\(?=\S))[^\r\n"<>|]*/g;
const EXTENSION =
  "(?:csv|tsv|txt|xlsx?|jdx|dx|jcamp|spc|spa|sp|wdf|vcz|vcm|json|mat|npy|npz|parquet|h5|hdf5|hdr|dat|raw|asc|xml|zip|png|jpe?g|tiff?|bmp|pdf|html?|py|log)";
const QUOTED_FILE = new RegExp(`(["'])[^"'\\r\\n]*\\.${EXTENSION}\\1`, "gi");
// Also an OPUS file (`sample.0`), but not a version number.
const FILE = new RegExp(
  `[^\\s"'()<>\\[\\]]*(?:\\.${EXTENSION}(?!\\w)|[A-Za-z_]{3}[\\w-]*\\.\\d(?![\\w.]))`,
  "gi",
);

/** The text the user typed, without paths and file names. A name with spaces and no quotes stays. */
function scrubText(text: string): string {
  return text.replace(PATH, "[path]").replace(QUOTED_FILE, "[file]").replace(FILE, "[file]");
}

interface Form {
  summary: string;
  steps: string;
  screenshot: boolean;
}

const FIELD =
  "bg-surface focus-visible:outline-focus w-full rounded-md border px-3 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2";

export function ReportProblemModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  // Kept while the dialog is closed, so typed text is not lost.
  const [form, setForm] = useState<Form>({ summary: "", steps: "", screenshot: false });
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
            className="bg-surface text-foreground shadow-float flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl min-w-0 origin-center flex-col gap-3 overflow-y-auto rounded-lg border p-5 transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <Dialog.Title className="text-sm font-semibold">
              {t("report.title", { defaultValue: "Report a problem or send feedback" })}
            </Dialog.Title>
            <Dialog.Description className="text-muted-foreground text-xs">
              {t("report.description", {
                defaultValue:
                  "VibeChem sends nothing itself. Your browser or mail program opens with the text below. Do not type sample names or data.",
              })}
            </Dialog.Description>
            <ReportForm form={form} setForm={setForm} onClose={onClose} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Notice = "copied" | "copy_failed" | "cut" | "open_failed" | null;

function ReportForm({
  form,
  setForm,
  onClose,
}: {
  form: Form;
  setForm: (form: Form) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  // null while it is read; "" when it cannot be.
  const [diagnostics, setDiagnostics] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<string> => {
      const text = await bridge()?.reportDiagnostics?.();
      if (typeof text !== "string") throw new Error("no diagnostics from the main process");
      return text;
    };
    load().then(
      (text) => {
        if (!cancelled) setDiagnostics(text);
      },
      (error: unknown) => {
        console.error("[report] diagnostics not read", error);
        if (!cancelled) setDiagnostics("");
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const section = (heading: string, text: string) => `## ${heading}\n${text}`;
  const stepsLabel = t("report.steps", {
    defaultValue: "Steps to reproduce, or your feedback",
  });
  const head = [
    section(stepsLabel, scrubText(form.steps).trim() || "-"),
    ...(form.screenshot
      ? [
          section(
            t("report.screenshot_heading", { defaultValue: "Screenshot" }),
            t("report.screenshot_body", { defaultValue: "I will attach a screenshot." }),
          ),
        ]
      : []),
  ].join("\n\n");
  const heading = t("report.diagnostics", { defaultValue: "Diagnostics" });
  const paste = t("report.paste", { defaultValue: "(paste the diagnostics here)" });
  const report = {
    title: scrubText(form.summary).replace(/\s+/g, " ").trim(),
    body: diagnostics
      ? `${head}\n\n${section(heading, `\`\`\`json\n${diagnostics}\n\`\`\``)}`
      : head,
    // What a link takes when the whole body does not fit in it.
    shortBody: diagnostics ? `${head}\n\n${section(heading, paste)}` : head,
  };
  const ready = diagnostics !== null && report.title !== "";

  const openWith = async (target: "github" | "email") => {
    setNotice(null);
    try {
      const answer = await bridge()?.openReport?.(target, report);
      if (answer === undefined) throw new Error("this build cannot open the report");
      if ((answer as { complete?: unknown }).complete === false) setNotice("cut");
    } catch (error) {
      console.error("[report] not opened", error);
      setNotice("open_failed");
    }
  };

  const noticeText = {
    copied: t("report.copied", { defaultValue: "Diagnostics copied." }),
    copy_failed: t("report.copy_failed", { defaultValue: "Diagnostics were not copied." }),
    cut: t("report.cut", {
      defaultValue:
        "The link could not hold all of the text. Use Copy diagnostics and paste it, and check that your own text is complete.",
    }),
    open_failed: t("report.open_failed", {
      defaultValue: "The browser or mail program could not be opened. Copy the text by hand.",
    }),
  };
  const failed = notice === "copy_failed" || notice === "open_failed";

  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-summary`} className="text-xs font-medium">
          {t("report.summary", { defaultValue: "Summary" })}
        </label>
        <input
          id={`${id}-summary`}
          type="text"
          value={form.summary}
          onChange={(event) => {
            setForm({ ...form, summary: event.target.value });
          }}
          className={`${FIELD} h-8`}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-steps`} className="text-xs font-medium">
          {stepsLabel}
        </label>
        <textarea
          id={`${id}-steps`}
          rows={5}
          value={form.steps}
          onChange={(event) => {
            setForm({ ...form, steps: event.target.value });
          }}
          className={`${FIELD} resize-y`}
        />
      </div>
      <div className="flex min-h-8 items-center gap-2 text-xs">
        <Switch
          id={`${id}-screenshot`}
          checked={form.screenshot}
          onCheckedChange={(screenshot: boolean) => {
            setForm({ ...form, screenshot });
          }}
        />
        <label htmlFor={`${id}-screenshot`} className="cursor-pointer">
          {t("report.screenshot", { defaultValue: "I will attach a screenshot" })}
        </label>
      </div>
      {form.screenshot && (
        <p className="text-muted-foreground text-xs">
          {t("report.screenshot_hint", {
            defaultValue:
              "VibeChem does not take or send it. Attach it in the browser or mail program, and check that it shows no sample data.",
          })}
        </p>
      )}
      <h3 id={`${id}-preview`} className="text-xs font-medium">
        {t("report.preview", { defaultValue: "Exact text to be shared" })}
      </h3>
      {diagnostics === "" && (
        <p role="alert" className="text-state-error text-xs">
          {t("report.no_diagnostics", {
            defaultValue: "Diagnostics could not be read. You can still report without them.",
          })}
        </p>
      )}
      <pre
        data-testid="report-preview"
        tabIndex={0}
        aria-labelledby={`${id}-preview`}
        className="bg-surface-2 focus-visible:outline-focus max-h-[30dvh] min-h-24 shrink-0 overflow-auto rounded-md border p-3 text-xs break-words whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {`${report.title}\n\n${report.body}`}
      </pre>
      {notice !== null && (
        <p
          role={failed ? "alert" : "status"}
          className={failed ? "text-state-error text-xs" : "text-xs"}
        >
          {noticeText[notice]}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>{t("report.close", { defaultValue: "Close" })}</Button>
        <Button
          disabled={!diagnostics}
          onClick={() => {
            setNotice(copyText(diagnostics ?? "") ? "copied" : "copy_failed");
          }}
        >
          {t("report.copy", { defaultValue: "Copy diagnostics" })}
        </Button>
        <Button disabled={!ready} onClick={() => void openWith("email")}>
          {t("report.open_email", { defaultValue: "Open in email" })}
        </Button>
        <Button variant="primary" disabled={!ready} onClick={() => void openWith("github")}>
          {t("report.open_github", { defaultValue: "Open in browser (GitHub Issues)" })}
        </Button>
      </div>
    </>
  );
}
