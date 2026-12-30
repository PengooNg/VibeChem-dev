// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/report.test.ts
// @vitest-environment node
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  createReportPrinter,
  PRINT_TIMEOUT_MS,
  type ReportFs,
  type ReportWindow,
  type ReportWindowOptions,
} from "./report";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

function setup(options: { htmlExists?: boolean; printError?: Error } = {}) {
  let counter = 0;
  const files = new Map<string, Uint8Array>();
  const fs: ReportFs = {
    mkdtemp: vi.fn(async (prefix: string) => {
      counter += 1;
      return `${prefix}${String(counter)}`;
    }),
    exists: vi.fn(async () => options.htmlExists ?? true),
    writeFile: vi.fn(async (path: string, data: Uint8Array) => {
      files.set(path, data);
    }),
    rename: vi.fn(async (from: string, to: string) => {
      const data = files.get(from);
      if (data === undefined) throw new Error(`missing ${from}`);
      files.delete(from);
      files.set(to, data);
    }),
    rm: vi.fn(async () => undefined),
  };
  const createdOptions: ReportWindowOptions[] = [];
  const window: ReportWindow = {
    loadFile: vi.fn(async () => undefined),
    printToPDF: vi.fn(async () => {
      if (options.printError !== undefined) throw options.printError;
      return PDF;
    }),
    close: vi.fn(),
  };
  const createWindow = vi.fn((windowOptions: ReportWindowOptions): ReportWindow => {
    createdOptions.push(windowOptions);
    return window;
  });
  const printer = createReportPrinter({ fs, tmp: "/tmp", createWindow });
  return { printer, fs, window, createWindow, createdOptions, files };
}

describe("createReportPrinter", () => {
  it("prints the prepared HTML to the target PDF in a locked-down hidden window", async () => {
    const { printer, fs, window, createdOptions, files } = setup();
    const html = await printer.tempPath();
    const target = join(process.cwd(), "report.pdf");

    await printer.printPdf(target);

    expect(window.loadFile).toHaveBeenCalledWith(html);
    expect(window.printToPDF).toHaveBeenCalledWith({ printBackground: true, pageSize: "A4" });
    expect(window.close).toHaveBeenCalledTimes(1);
    expect(createdOptions).toHaveLength(1);
    expect(createdOptions[0]?.show).toBe(false);
    expect(createdOptions[0]?.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webSecurity: true,
    });
    expect(fs.writeFile).toHaveBeenCalledWith(`${target}.tmp`, PDF);
    expect(fs.rename).toHaveBeenCalledWith(`${target}.tmp`, target);
    expect(files.get(target)).toBe(PDF);
    expect(files.has(`${target}.tmp`)).toBe(false);
    expect(fs.rm).toHaveBeenCalledWith(dirname(html), { recursive: true, force: true });
    await expect(printer.printPdf(target)).rejects.toThrow(/no report/);
  });

  it("accepts an upper-case .PDF extension", async () => {
    const { printer, fs, files } = setup();
    await printer.tempPath();
    const target = join(process.cwd(), "REPORT.PDF");
    await printer.printPdf(target);
    expect(files.get(target)).toBe(PDF);
    expect(fs.rename).toHaveBeenCalledWith(`${target}.tmp`, target);
  });

  it("refuses to print with no prepared report", async () => {
    const { printer, createWindow } = setup();
    await expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow(/no report/);
    expect(createWindow).not.toHaveBeenCalled();
  });

  it("refuses a report whose HTML file is missing", async () => {
    const { printer, createWindow, fs } = setup({ htmlExists: false });
    const html = await printer.tempPath();
    await expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow(/missing/);
    expect(fs.exists).toHaveBeenCalledWith(html);
    expect(createWindow).not.toHaveBeenCalled();
  });

  it("refuses a target that is not a .pdf path or is relative", async () => {
    const { printer, createWindow } = setup();
    await printer.tempPath();
    await expect(printer.printPdf(join(process.cwd(), "report.txt"))).rejects.toThrow(/\.pdf/);
    await expect(printer.printPdf("report.pdf")).rejects.toThrow(/absolute/);
    await expect(printer.printPdf(42)).rejects.toThrow(/absolute/);
    expect(createWindow).not.toHaveBeenCalled();
  });

  it("closes the window and removes the temp folder when printToPDF rejects", async () => {
    const { printer, fs, window, files } = setup({ printError: new Error("printer offline") });
    const html = await printer.tempPath();
    const target = join(process.cwd(), "report.pdf");

    await expect(printer.printPdf(target)).rejects.toThrow("printer offline");

    expect(window.close).toHaveBeenCalledTimes(1);
    expect(fs.rm).toHaveBeenCalledWith(dirname(html), { recursive: true, force: true });
    expect(files.size).toBe(0);
    await expect(printer.printPdf(target)).rejects.toThrow(/no report/);
  });

  it("removes the temporary PDF file when the rename fails", async () => {
    const { printer, fs } = setup();
    const target = join(dirname("/out/a.pdf"), "a.pdf");
    await printer.tempPath();
    vi.mocked(fs.rename).mockRejectedValueOnce(new Error("EXDEV"));
    await expect(printer.printPdf(target)).rejects.toThrow("EXDEV");
    expect(fs.rm).toHaveBeenCalledWith(`${target}.tmp`, { recursive: false, force: true });
  });

  it("discards the earlier report folder when a new one is prepared or discarded", async () => {
    const { printer, fs } = setup();
    const first = await printer.tempPath();
    const second = await printer.tempPath();
    expect(dirname(second)).not.toBe(dirname(first));
    expect(fs.rm).toHaveBeenCalledWith(dirname(first), { recursive: true, force: true });

    await printer.discard();
    expect(fs.rm).toHaveBeenCalledWith(dirname(second), { recursive: true, force: true });

    const rmCalls = (fs.rm as ReturnType<typeof vi.fn>).mock.calls.length;
    await printer.discard();
    expect((fs.rm as ReturnType<typeof vi.fn>).mock.calls.length).toBe(rmCalls);
  });

  it.each(["loadFile", "printToPDF"] as const)(
    "gives up after the time limit when %s never ends",
    async (stuck) => {
      vi.useFakeTimers();
      try {
        const { printer, fs, window, files } = setup();
        vi.mocked(window[stuck]).mockReturnValueOnce(new Promise<never>(() => undefined));
        const html = await printer.tempPath();

        const failed = expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow(
          /timed out/,
        );
        await vi.advanceTimersByTimeAsync(PRINT_TIMEOUT_MS);
        await failed;

        expect(window.close).toHaveBeenCalledTimes(1);
        expect(fs.rm).toHaveBeenCalledWith(dirname(html), { recursive: true, force: true });
        expect(files.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("cancels a print that is under way when the report is discarded (app quit)", async () => {
    const { printer, fs, window, files } = setup();
    vi.mocked(window.printToPDF).mockReturnValueOnce(new Promise<never>(() => undefined));
    const html = await printer.tempPath();

    const failed = expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow(
      /cancelled/,
    );
    await vi.waitFor(() => {
      expect(window.printToPDF).toHaveBeenCalled();
    });
    await printer.discard();
    await failed;

    expect(window.close).toHaveBeenCalledTimes(1);
    expect(fs.rm).toHaveBeenCalledWith(dirname(html), { recursive: true, force: true });
    expect(files.size).toBe(0);
  });

  it("refuses an empty PDF and leaves the file that is there alone", async () => {
    const { printer, fs, window, files } = setup();
    const target = join(process.cwd(), "report.pdf");
    files.set(target, PDF);
    vi.mocked(window.printToPDF).mockResolvedValueOnce(new Uint8Array());
    const html = await printer.tempPath();

    await expect(printer.printPdf(target)).rejects.toThrow(/empty/);

    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(files.get(target)).toBe(PDF);
    expect(window.close).toHaveBeenCalledTimes(1);
    expect(fs.rm).toHaveBeenCalledWith(dirname(html), { recursive: true, force: true });
  });

  it("opens no window when the app quits before the print has begun", async () => {
    const { printer, fs, createWindow } = setup();
    await printer.tempPath();
    let found: (exists: boolean) => void = () => undefined;
    vi.mocked(fs.exists).mockReturnValueOnce(
      new Promise((resolve) => {
        found = resolve;
      }),
    );
    const failed = expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow(
      /cancelled/,
    );
    await printer.discard();
    found(true);
    await failed;
    expect(createWindow).not.toHaveBeenCalled();
  });

  it("removes a folder that is only made after the app quits", async () => {
    const { printer, fs } = setup();
    let made: (dir: string) => void = () => undefined;
    vi.mocked(fs.mkdtemp).mockReturnValueOnce(
      new Promise((resolve) => {
        made = resolve;
      }),
    );
    const failed = expect(printer.tempPath()).rejects.toThrow(/cancelled/);
    await vi.waitFor(() => {
      expect(fs.mkdtemp).toHaveBeenCalled();
    });
    await printer.discard();
    made("/tmp/late");
    await failed;
    expect(fs.rm).toHaveBeenCalledWith("/tmp/late", { recursive: true, force: true });
  });

  it("never rejects on quit, whatever cannot be cleaned up", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { printer, fs, window } = setup();
    vi.mocked(fs.rm).mockRejectedValue(new Error("EBUSY"));
    vi.mocked(window.close).mockImplementation(() => {
      throw new Error("Object has been destroyed");
    });
    let late: (reason: Error) => void = () => undefined;
    vi.mocked(window.printToPDF).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        late = reject;
      }),
    );
    await printer.tempPath();
    const failed = expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow(
      /cancelled/,
    );
    await vi.waitFor(() => {
      expect(window.printToPDF).toHaveBeenCalled();
    });
    await expect(printer.discard()).resolves.toBeUndefined();
    await failed;
    late(new Error("the window is gone")); // unhandled, it would fail the test run
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("reports the first error when the temporary PDF cannot be removed either", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { printer, fs } = setup();
    await printer.tempPath();
    vi.mocked(fs.rename).mockRejectedValueOnce(new Error("EXDEV"));
    vi.mocked(fs.rm).mockRejectedValueOnce(new Error("EBUSY"));
    await expect(printer.printPdf(join(process.cwd(), "report.pdf"))).rejects.toThrow("EXDEV");
    warn.mockRestore();
  });

  it("keeps a report prepared while an earlier one is still printing", async () => {
    const { printer, window, files } = setup();
    let finish: (pdf: Uint8Array) => void = () => undefined;
    vi.mocked(window.printToPDF).mockReturnValueOnce(
      new Promise<Uint8Array>((resolve) => {
        finish = resolve;
      }),
    );
    await printer.tempPath();
    const first = printer.printPdf(join(process.cwd(), "first.pdf"));
    await vi.waitFor(() => {
      expect(window.printToPDF).toHaveBeenCalled();
    });
    await printer.tempPath();
    finish(PDF);
    await first;

    await printer.printPdf(join(process.cwd(), "second.pdf"));
    expect(files.size).toBe(2);
  });

  it("reports success when only the temporary folder cannot be removed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { printer, fs, files } = setup();
    await printer.tempPath();
    vi.mocked(fs.rm).mockRejectedValueOnce(new Error("EBUSY"));
    const target = join(process.cwd(), "report.pdf");

    await printer.printPdf(target);

    expect(files.get(target)).toBe(PDF);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
