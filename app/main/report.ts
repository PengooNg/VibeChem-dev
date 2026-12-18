// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/report.ts — prints the engine's HTML report to PDF in a locked-down hidden window
// (TASKS.md T6.14b; DATA_MODEL.md §2.9 says the desktop app converts the engine's HTML).
import { isAbsolute, join } from "node:path";

import type { WebPreferences } from "electron";

import { WEB_PREFERENCES } from "./security";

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
  /** Removes the prepared report folder, if there is one. */
  discard(): Promise<void>;
}

export function createReportPrinter(options: {
  fs: ReportFs;
  tmp: string;
  createWindow: (options: ReportWindowOptions) => ReportWindow;
}): ReportPrinter {
  const { fs } = options;
  let pending: { dir: string; html: string } | null = null;

  const discard = async (): Promise<void> => {
    const old = pending;
    pending = null;
    if (old !== null) await fs.rm(old.dir, { recursive: true, force: true });
  };

  const tempPath = async (): Promise<string> => {
    await discard();
    const dir = await fs.mkdtemp(join(options.tmp, "vibechem-report-"));
    const html = join(dir, "report.html");
    pending = { dir, html };
    return html;
  };

  const printPdf = async (pdfPath: unknown): Promise<void> => {
    const report = pending;
    if (report === null) throw new Error("report:print-pdf: no report was prepared");
    if (!(await fs.exists(report.html)))
      throw new Error("report:print-pdf: report HTML is missing");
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
      await window.loadFile(report.html);
      const pdf = await window.printToPDF({ printBackground: true, pageSize: "A4" });
      const temporary = `${pdfPath}.tmp`;
      try {
        await fs.writeFile(temporary, pdf);
        await fs.rename(temporary, pdfPath);
      } catch (error) {
        await fs.rm(temporary, { recursive: false, force: true }); // never leave a half-written file
        throw error;
      }
    } finally {
      try {
        window.close();
      } finally {
        await discard();
      }
    }
  };

  return { tempPath, printPdf, discard };
}
