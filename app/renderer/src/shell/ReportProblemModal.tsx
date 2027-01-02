// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/shell/ReportProblemModal.tsx — "Report a problem" (plan_phase7.md §12.6): the last
// unexpected error is attached by itself. The app sends nothing: the exact text is there to read
// (folded away), to copy, or to hand to the browser or the mail program.
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useLastError } from "@/state/lastError";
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
              if (opener.current instanceof HTMLElement && opener.current.isConnected) {
                opener.current.focus();
              }
            }}
            className="bg-surface text-foreground shadow-float flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl min-w-0 origin-center flex-col gap-3 overflow-y-auto rounded-lg border p-5 transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <Dialog.Title className="text-sm font-semibold">{t("report.title")}</Dialog.Title>
            <Dialog.Description className="text-muted-foreground text-xs">
              {t("report.intro", {
                defaultValue:
                  "Your browser or email app opens with this report. Nothing is sent until you send it. Leave out sample names and data.",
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
  const { t, i18n } = useTranslation();
  const id = useId();
  const captured = useLastError((s) => s.error);
  const capturedText = captured === null ? "" : scrubText(captured.message);
  const capturedLabel = t("report.captured", { defaultValue: "Captured error" });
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
  const stepsLabel = t("report.steps");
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
    ...(captured === null
      ? []
      : [section(capturedLabel, `${captured.source} · ${captured.timestamp}\n${capturedText}`)]),
  ].join("\n\n");
  const heading = t("report.diagnostics");
  const paste = t("report.paste");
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

  const full = `${report.title}\n\n${report.body}`;

  const noticeText = {
    copied: t("report.report_copied", { defaultValue: "Report copied." }),
    copy_failed: t("report.copy_report_failed", {
      defaultValue: "The report was not copied. Try again.",
    }),
    cut: t("report.cut_report", {
      defaultValue:
        "The report exceeded the URL length limit. Choose “Copy report”, paste it into the form, and check that your description is complete.",
    }),
    open_failed: t("report.open_failed"),
  };
  const failed = notice === "copy_failed" || notice === "open_failed";

  return (
    <>
      {captured !== null && (
        <section
          aria-labelledby={`${id}-captured`}
          className="bg-surface-2 rounded-md border px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id={`${id}-captured`} className="font-semibold">
              {capturedLabel}
            </h3>
            <time dateTime={captured.timestamp} className="text-muted-foreground tabular-nums">
              {new Date(captured.timestamp).toLocaleString(i18n.language)}
            </time>
          </div>
          <p className="mt-1 max-h-20 overflow-y-auto break-words whitespace-pre-line">
            {capturedText}
          </p>
          <p className="text-muted-foreground mt-1">
            {t("report.captured_note", { defaultValue: "Already included in your report." })}
          </p>
        </section>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-summary`} className="text-xs font-medium">
          {t("report.summary")}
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
          rows={3}
          value={form.steps}
          onChange={(event) => {
            setForm({ ...form, steps: event.target.value });
          }}
          className={`${FIELD} resize-y`}
        />
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-2 text-xs">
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
      {diagnostics === "" && (
        <p role="alert" className="text-state-error text-xs">
          {t("report.no_diagnostics")}
        </p>
      )}
      {/* Folded away, never hidden: everything that is shared can be read here. */}
      <details className="shrink-0 rounded-md border text-xs">
        <summary
          id={`${id}-preview`}
          className="hover:bg-hover focus-visible:outline-focus min-h-8 cursor-pointer rounded-md px-3 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {t("report.technical", { defaultValue: "Technical diagnostics (preview)" })}
        </summary>
        <pre
          data-testid="report-preview"
          tabIndex={0}
          aria-labelledby={`${id}-preview`}
          className="bg-surface-2 focus-visible:outline-focus max-h-[30dvh] overflow-auto border-t p-3 break-words whitespace-pre-wrap focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          {full}
        </pre>
      </details>
      {notice !== null && (
        <p
          role={failed ? "alert" : "status"}
          className={failed ? "text-state-error text-xs" : "text-xs"}
        >
          {noticeText[notice]}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>{t("report.close")}</Button>
        <Button
          disabled={diagnostics === null}
          onClick={() => {
            setNotice(copyText(full.trim()) ? "copied" : "copy_failed");
          }}
        >
          {t("report.copy_report", { defaultValue: "Copy report" })}
        </Button>
        <Button disabled={!ready} onClick={() => void openWith("email")}>
          {t("report.email", { defaultValue: "Email" })}
        </Button>
        <Button variant="primary" disabled={!ready} onClick={() => void openWith("github")}>
          {t("report.github", { defaultValue: "Open GitHub issue" })}
        </Button>
      </div>
    </>
  );
}
