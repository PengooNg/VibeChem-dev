// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/report.ts — prints the engine's HTML report to PDF in a locked-down hidden window
// (TASKS.md T6.14b; DATA_MODEL.md §2.9 says the desktop app converts the engine's HTML).
import { isAbsolute, join } from "node:path";

import type { WebPreferences } from "electron";

import { WEB_PREFERENCES } from "./security";

/** Loading and printing one report together may take this long. */
export const PRINT_TIMEOUT_MS = 60_000;

export interface ReportFs {
  mkdtemp(prefix: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  rm(path: string, options: { recursive: boolean; force: boolean }): Promise<void>;
}

export interface ReportWindowOptions {
  show: boolean;
  webPreferences: WebPreferences;
}

export interface ReportWindow {
  loadFile(file: string): Promise<void>;
  printToPDF(options: { printBackground: boolean; pageSize: "A4" }): Promise<Uint8Array>;
  close(): void;
}

export interface ReportPrinter {
  /** Creates a fresh temporary folder for a report and returns where its HTML must be saved. */
  tempPath(): Promise<string>;
  /** Prints the prepared HTML report to `pdfPath`, which must be an absolute `.pdf` path. */
  printPdf(pdfPath: unknown): Promise<void>;
  /** Cancels a print under way and removes the prepared report folder. Never rejects. */
  discard(): Promise<void>;
}

export function createReportPrinter(options: {
  fs: ReportFs;
  tmp: string;
  createWindow: (options: ReportWindowOptions) => ReportWindow;
}): ReportPrinter {
  const { fs } = options;
  let pending: { dir: string; html: string } | null = null;
  /** How to give up each print under way. */
  const printing = new Set<(reason: unknown) => void>();
  /** Counts the discards: a folder made after one belongs to nobody. */
  let discards = 0;
  const cancelled = () => new Error("report:print-pdf: cancelled");

  /** A folder that cannot be removed stays in the temp directory: not a failed export. */
  const remove = async ({ dir }: { dir: string }): Promise<void> => {
    try {
      await fs.rm(dir, { recursive: true, force: true });
    } catch (error) {
      console.warn("[report] temporary folder not removed", error);
    }
  };

  /** Settles as `work` does, unless it takes too long or the report is discarded. */
  const bounded = <T>(work: Promise<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      const giveUp = (reason: unknown): void => {
        clearTimeout(timer);
        printing.delete(giveUp);
        reject(reason as Error);
      };
      const timer = setTimeout(() => {
        giveUp(new Error("report:print-pdf: timed out"));
      }, PRINT_TIMEOUT_MS);
      printing.add(giveUp);
      work.then((value) => {
        clearTimeout(timer);
        printing.delete(giveUp);
        resolve(value);
      }, giveUp);
    });

  const drop = async (): Promise<void> => {
    const old = pending;
    pending = null;
    if (old !== null) await remove(old);
  };

  const discard = async (): Promise<void> => {
    discards += 1;
    for (const giveUp of printing) giveUp(cancelled());
    await drop();
  };

  const tempPath = async (): Promise<string> => {
    const before = discards;
    await drop();
    const dir = await fs.mkdtemp(join(options.tmp, "vibechem-report-"));
    if (discards !== before) {
      await remove({ dir }); // the app quit meanwhile: nothing would remove it later
      throw cancelled();
    }
    const html = join(dir, "report.html");
    pending = { dir, html };
    return html;
  };

  const printPdf = async (pdfPath: unknown): Promise<void> => {
    const report = pending;
    if (report === null) throw new Error("report:print-pdf: no report was prepared");
    if (!(await fs.exists(report.html)))
      throw new Error("report:print-pdf: report HTML is missing");
    if (pending !== report) throw cancelled(); // discarded meanwhile: open no window
    if (typeof pdfPath !== "string" || !isAbsolute(pdfPath)) {
      throw new Error("report:print-pdf: target must be an absolute path");
    }
    if (!pdfPath.toLowerCase().endsWith(".pdf")) {
      throw new Error("report:print-pdf: target must end in .pdf");
    }
    // Hidden window without JavaScript: the report HTML has a CSP that forbids every load, so
    // nothing in it can reach the network.
    const window = options.createWindow({
      show: false,
      webPreferences: {
        ...WEB_PREFERENCES,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        javascript: false,
        webSecurity: true,
      },
    });
    try {
      const pdf = await bounded(
        window
          .loadFile(report.html)
          .then(() => window.printToPDF({ printBackground: true, pageSize: "A4" })),
      );
      if (pdf.byteLength === 0) throw new Error("report:print-pdf: the printed PDF is empty");
      const temporary = `${pdfPath}.tmp`;
      try {
        await fs.writeFile(temporary, pdf);
        await fs.rename(temporary, pdfPath);
      } catch (error) {
        // Never leave a half-written file; the first error is the one to report.
        await fs.rm(temporary, { recursive: false, force: true }).catch((left: unknown) => {
          console.warn("[report] temporary PDF not removed", left);
        });
        throw error;
      }
    } finally {
      try {
        window.close();
      } catch (error) {
        console.warn("[report] hidden window not closed", error); // it may be gone already on quit
      }
      // Only this report: a newer one may have been prepared while this one printed.
      if (pending === report) pending = null;
      await remove(report);
    }
  };

  return { tempPath, printPdf, discard };
}
