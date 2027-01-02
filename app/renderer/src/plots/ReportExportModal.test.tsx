// SPDX-License-Identifier: GPL-3.0-or-later
// The report dialog: what it asks of the engine, its locked-down preview, and where each type is saved.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import * as client from "@/api/client";
import { useAppPrefs } from "@/settings/appSettings";
import { ReportProblemModal } from "@/shell/ReportProblemModal";
import { registerCommandHandler } from "@/state/commands";
import { useLastError } from "@/state/lastError";
import { type PipelineMeta, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { ReportExportModal } from "./ReportExportModal";

vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof client>()),
  getEngineConnection: vi.fn(() => Promise.resolve({ port: 1, token: "t" })),
  request: vi.fn(),
}));
const flush = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/state/project", async (original) => ({ ...(await original<object>()), flush }));

const TEXT = {
  title: "Export report",
  scope: "Range",
  project: "Whole project",
  selected: "Selected nodes",
  form: "Contents",
  full: "Full report",
  methods: "Methods text",
  warnings: "Warnings",
  tables: "Tables",
  figures: "Figures",
};
const PREVIEW = "/api/v1/projects/{project_id}/exports/preview";
const EXPORT = "/api/v1/projects/{project_id}/exports";
const bridge = {
  saveFile: vi.fn((_title: string, name: string) => Promise.resolve(`C:/out/${name}`)),
  reportTempPath: vi.fn(() => Promise.resolve("C:/tmp/report.html")),
  printReportPdf: vi.fn(() => Promise.resolve()),
  discardReport: vi.fn(() => Promise.resolve()),
};
const request = vi.mocked(client.request);
const bodies = (route: string) =>
  request.mock.calls
    .filter((call) => (call[2] as string) === route)
    .map((call) => (call[3] as unknown as { body: Record<string, unknown> }).body);
const lastPreview = () => bodies(PREVIEW).at(-1) as { options: Record<string, unknown> };
const node = (id: string, selected: boolean) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId: "model.pls" },
  selected,
});
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });

beforeEach(() => {
  request.mockImplementation(((_c: unknown, _m: string, route: string, options: unknown) => {
    if (route === PREVIEW) return Promise.resolve({ html: "<p>hello</p>" });
    const { output_path } = (options as { body: { output_path: string } }).body;
    return Promise.resolve({ export_id: "e", status: "succeeded", output_path });
  }) as never);
  vi.stubGlobal("vibechem", bridge);
  useProject.setState({ project: { project_id: "prj_1" } as never });
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1", name: "NIR one" } as PipelineMeta,
    nodes: [node("nd_1", true), node("nd_2", false)],
  });
  useRun.setState({
    ...EMPTY,
    nodes: {
      nd_1: { state: "done", warning: false, stored: true },
      nd_2: { state: "done", warning: false, stored: true },
    },
  });
});
afterEach(() => {
  cleanup();
  useLastError.setState({ error: null });
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  useProject.setState({ project: null });
  usePipeline.setState({ meta: null, nodes: [] });
  useRun.setState({ ...EMPTY });
  useAppPrefs.setState({ decimal_sign: "point" });
});

const open = async () => {
  render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
  return screen.findByTitle<HTMLIFrameElement>("Preview of the report");
};

describe("the preview", () => {
  it("is of the saved pipeline, in a frame that may do nothing", async () => {
    const frame = await open();
    expect(flush).toHaveBeenCalled();
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toBe("<p>hello</p>");
    expect(frame.hasAttribute("src")).toBe(false);
    const [body] = bodies(PREVIEW) as { options: { labels: Record<string, string> } }[];
    // The report names things as the app does.
    expect(body?.options.labels).toMatchObject({
      "blocks.preprocess.snv.title": "Standard normal variate (SNV)",
      "blocks.model.pls.params.algorithm.options.simpls": "SIMPLS",
    });
    expect(Object.keys(body?.options.labels ?? {}).some((key) => key.endsWith(".tip"))).toBe(false);
    expect(bodies(PREVIEW)).toEqual([
      {
        pipeline_id: "ppl_1",
        format: "html",
        options: {
          language: "en",
          labels: expect.any(Object) as unknown,
          number_format: "sigfigs",
          precision: 4,
          decimal_sign: ".",
          scope: "pipeline",
          form: "full",
          include_canvas_image: false,
          include_settings: true,
          include_warnings: true,
          include_tables: true,
          include_plots: true,
          include_versions: true,
          include_seed: true,
          include_bibliography: true,
          bib_format: "bibtex",
        },
      },
    ]);
  });

  it("follows every choice, and names the blocks of a part of the pipeline", async () => {
    await open();
    choose("Range", "selected_blocks");
    fireEvent.click(screen.getByLabelText("Figures"));
    choose("Contents", "summary");
    // The previous preview stays on screen, pale, until the new one arrives.
    const waiting = screen.getByTitle("Preview of the report");
    expect(waiting.getAttribute("srcdoc")).toBe("<p>hello</p>");
    expect(waiting.className).toContain("opacity-60");
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({
        scope: "selected_blocks",
        node_ids: ["nd_1"],
        form: "summary",
        include_plots: false,
      });
    });
    expect(bodies(PREVIEW)).toHaveLength(2); // three quick changes, one request
  });

  it("keeps the old preview pale until the next one is ready", async () => {
    const answers: ((value: { html: string }) => void)[] = [];
    request.mockImplementation(((_c: unknown, _m: string, route: string) =>
      route === PREVIEW
        ? new Promise((done) => answers.push(done as never))
        : Promise.resolve({})) as never);
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    await waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    await act(async () => {
      answers[0]?.({ html: "<p>old</p>" });
    });
    const first = await screen.findByTitle("Preview of the report");
    expect(first.getAttribute("srcdoc")).toBe("<p>old</p>");
    expect(first.className).not.toContain("opacity-60");
    choose("Contents", "summary");
    await waitFor(() => {
      expect(answers).toHaveLength(2);
    });
    const waiting = screen.getByTitle("Preview of the report");
    expect(waiting.getAttribute("srcdoc")).toBe("<p>old</p>");
    expect(waiting.className).toContain("opacity-60");
    await act(async () => {
      answers[1]?.({ html: "<p>new</p>" });
    });
    await waitFor(() => {
      const next = screen.getByTitle("Preview of the report");
      expect(next.getAttribute("srcdoc")).toBe("<p>new</p>");
      expect(next.className).not.toContain("opacity-60");
    });
  });

  it("sends number format, precision, decimal sign from prefs and content toggles", async () => {
    useAppPrefs.setState({ decimal_sign: "comma" });
    await open();
    expect(lastPreview().options).toMatchObject({
      number_format: "sigfigs",
      precision: 4,
      decimal_sign: ",",
    });
    choose("Number format", "decimals");
    const precision = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Precision" });
    fireEvent.change(precision, { target: { value: "2" } });
    fireEvent.blur(precision);
    fireEvent.click(screen.getByRole("checkbox", { name: "Canvas snapshot" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Versions" }));
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({
        number_format: "decimals",
        precision: 2,
        decimal_sign: ",",
        include_canvas_image: true,
        include_versions: false,
      });
    });
  });

  it("lets the user clear and edit precision safely and reverts on Escape or invalid input", async () => {
    await open();
    const precision = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Precision" });
    expect(precision.value).toBe("4");
    // Clearing mid-edit does not immediately force a fallback value.
    fireEvent.change(precision, { target: { value: "" } });
    expect(precision.value).toBe("");
    // Blurring while empty reverts cleanly to the previous valid value.
    fireEvent.blur(precision);
    expect(precision.value).toBe("4");
    // Pressing Escape reverts an uncommitted edit without closing the dialog.
    fireEvent.change(precision, { target: { value: "9" } });
    fireEvent.keyDown(precision, { key: "Escape" });
    expect(precision.value).toBe("4");
    // Pressing Enter commits a valid edit cleanly.
    fireEvent.change(precision, { target: { value: "6" } });
    fireEvent.keyDown(precision, { key: "Enter" });
    expect(precision.value).toBe("6");
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({ precision: 6 });
    });
  });

  it("controls citations & bibliography, switches BibTeX/RIS, and copies citations", async () => {
    const bibHtml = `<section id="bibliography"><pre>@article{ref1, year={2024}}</pre></section>`;
    const risHtml = `<section id="bibliography"><pre>TY  - JOUR\nPY  - 2024\nER  -</pre></section>`;
    request.mockImplementation(((_c: unknown, _m: string, route: string, options: unknown) => {
      if (route === PREVIEW) {
        const bib = (options as { body: { options: { bib_format?: string } } }).body.options
          .bib_format;
        return Promise.resolve({ html: bib === "ris" ? risHtml : bibHtml });
      }
      return Promise.resolve({});
    }) as never);
    // The app refuses `navigator.clipboard` (main/security.ts), so the copy event has to do it.
    const writeText = vi.fn<(text: string) => void>();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    document.execCommand = () => {
      const clipboardData = { setData: (_type: string, text: string) => writeText(text) };
      document.dispatchEvent(Object.assign(new Event("copy"), { clipboardData }));
      return true;
    };

    await open();
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", { name: "Citations and reference list" })
        .checked,
    ).toBe(true);
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Citation format" }).value).toBe(
      "bibtex",
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy citations" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("@article{ref1, year={2024}}");
    });
    expect(screen.getByRole("button", { name: "Copied" })).toBeDefined();

    choose("Citation format", "ris");
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({
        include_bibliography: true,
        bib_format: "ris",
      });
    });

    // Disabling citations hides both the format selector and Copy citations button.
    fireEvent.click(screen.getByRole("checkbox", { name: "Citations and reference list" }));
    expect(screen.queryByRole("combobox", { name: "Citation format" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy citations|Copied/ })).toBeNull();
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({ include_bibliography: false });
    });
  });

  it("runs a project report when finished results live in another tab", async () => {
    useRun.setState({ ...EMPTY });
    request.mockImplementation(((_c: unknown, _m: string, route: string) => {
      if (route === PREVIEW) return Promise.resolve({ html: "<p>other tab</p>" });
      if (route.endsWith("/runs")) {
        return Promise.resolve({
          runs: [{ pipeline_id: "ppl_2", nodes: [{ node_id: "nd_9", state: "done" }] }],
        });
      }
      return Promise.resolve({});
    }) as never);
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    expect(await screen.findByText(/needs at least one finished node/)).toBeTruthy();
    choose("Range", "project");
    expect((await screen.findByTitle("Preview of the report")).getAttribute("srcdoc")).toBe(
      "<p>other tab</p>",
    );
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({ scope: "project" });
    });
    expect(screen.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(false);
  });

  it("offers only the contents that the kind of report and the file can hold", async () => {
    await open();
    const shown = () =>
      screen.getAllByRole("checkbox").map((box) => box.parentElement?.textContent);
    expect(shown()).toEqual([
      "Figures",
      "Tables",
      "Warnings",
      "Canvas snapshot",
      "Settings",
      "Versions",
      "Random seed",
      "Citations and reference list",
    ]);
    choose("File type", "txt");
    expect(shown()).toEqual(["Tables", "Warnings", "Settings", "Versions", "Random seed"]);
    choose("File type", "pdf");
    choose("Contents", "methods_text");
    expect(shown()).toEqual([
      "Warnings",
      "Versions",
      "Random seed",
      "Citations and reference list",
    ]);
  });

  it("writes in the chosen language, with the names of that language", async () => {
    await open();
    choose("Language", "vi");
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({
        language: "vi",
        labels: { "blocks.model.pls.title": "Hồi quy PLS" },
      });
    });
  });

  it("offers no block when none is selected, and shows why there is no preview", async () => {
    usePipeline.setState({ nodes: [node("nd_1", false)] });
    request.mockRejectedValue(new client.EngineRequestError(422));
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    expect(await screen.findByRole("alert")).toBeDefined();
    const names = [...screen.getByRole("combobox", { name: "Range" }).children];
    expect(names.map((option) => option.textContent)).toEqual(["This pipeline", "Whole project"]);
  });

  it("keeps an unexpected error for a report and offers to report it there", async () => {
    const open = vi.fn();
    const off = registerCommandHandler("help.report_problem", open);
    request.mockRejectedValue(new client.EngineRequestError(500));
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    fireEvent.click(await screen.findByRole("button", { name: "Report issue" }));
    expect(open).toHaveBeenCalledOnce();
    expect(useLastError.getState().error).toMatchObject({ source: "report_export.preview" });
    expect(useLastError.getState().error?.message).toContain("HTTP 500");
    off();
  });

  it("opens the report over this dialog, which is still there after it", async () => {
    // As App does it: the Help command opens the report, the export dialog stays.
    function Both() {
      const [report, setReport] = useState(false);
      useEffect(
        () =>
          registerCommandHandler("help.report_problem", () => {
            setReport(true);
          }),
        [],
      );
      return (
        <>
          <ReportProblemModal
            open={report}
            onClose={() => {
              setReport(false);
            }}
          />
          <ReportExportModal open onClose={vi.fn()} text={TEXT} />
        </>
      );
    }
    request.mockRejectedValue(new client.EngineRequestError(500));
    render(<Both />);
    fireEvent.click(await screen.findByRole("button", { name: "Report issue" }));
    const report = await screen.findByRole("dialog", { name: "Report a problem" });
    expect(screen.getByRole("region", { name: "Captured error" })).toBeDefined();
    fireEvent.keyDown(report, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Report a problem" })).toBeNull();
    });
    expect(screen.getByRole("dialog", { name: TEXT.title })).toBeDefined();
  });

  it("offers no report for an error the user can put right", async () => {
    const problem = { status: 409, code: "X", message_key: "errors.x", params: {} };
    request.mockRejectedValue(new client.EngineRequestError(409, problem as never));
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Report issue" })).toBeNull();
    expect(useLastError.getState().error).toBeNull();
  });

  it("reports one selected block as single_block", async () => {
    await open();
    choose("Range", "single_block");
    await waitFor(() => {
      expect(lastPreview().options).toMatchObject({ scope: "single_block", node_id: "nd_1" });
      expect(lastPreview().options).not.toHaveProperty("node_ids");
    });
  });

  it("shows an empty state and asks the engine for no preview before any block has finished", async () => {
    useRun.setState({ ...EMPTY });
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    expect(await screen.findByText(/needs at least one finished node/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(bodies(PREVIEW)).toEqual([]);
    expect(screen.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(true);
  });

  it("never shows a late answer to earlier choices", async () => {
    const answers: ((value: { html: string }) => void)[] = [];
    request.mockImplementation((() => new Promise((done) => answers.push(done as never))) as never);
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    await waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    choose("Contents", "summary");
    await waitFor(() => {
      expect(answers).toHaveLength(2);
    });
    await act(async () => {
      answers[1]?.({ html: "new" });
      answers[0]?.({ html: "old" });
      await Promise.resolve();
    });
    expect((await screen.findByTitle("Preview of the report")).getAttribute("srcdoc")).toBe("new");
  });
});

describe("saved presets", () => {
  const KEY = "vibechem.reportPresets";
  const name = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: "Preset name" }), { target: { value } });
  const press = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));
  const valueOf = (label: string) =>
    screen.getByRole<HTMLSelectElement>("combobox", { name: label }).value;

  it("keeps the choices under a name, for the next time the dialog opens", async () => {
    await open();
    expect(screen.queryByRole("combobox", { name: "Saved preset" })).toBeNull();
    choose("File type", "md");
    choose("Contents", "summary");
    fireEvent.click(screen.getByRole("checkbox", { name: "Figures" }));
    name(" For the lab ");
    press("Save preset");
    expect(valueOf("Saved preset")).toBe("For the lab");
    cleanup();

    await open();
    expect(valueOf("File type")).toBe("html"); // a preset is applied only when it is chosen
    choose("Saved preset", "For the lab");
    expect([valueOf("File type"), valueOf("Contents")]).toEqual(["md", "summary"]);
    await waitFor(() => {
      expect(bodies(PREVIEW).at(-1)).toMatchObject({
        format: "md",
        options: { form: "summary", include_plots: false, include_warnings: true },
      });
    });
    // The engine refuses fields that it does not know.
    expect(lastPreview().options).not.toHaveProperty("name");
  });

  it("changes and deletes a preset", async () => {
    await open();
    name("A");
    press("Save preset");
    choose("File type", "txt");
    press("Update preset");
    expect(JSON.parse(localStorage.getItem(KEY) ?? "")).toMatchObject([
      { name: "A", choices: { type: "txt" } },
    ]);
    press("Delete preset");
    expect(localStorage.getItem(KEY)).toBe("[]");
    expect(screen.queryByRole("combobox", { name: "Saved preset" })).toBeNull();
  });

  it("does not ask for a selected block when none is selected", async () => {
    await open();
    choose("Range", "single_block");
    name("One block");
    press("Save preset");
    cleanup();
    usePipeline.setState({ nodes: [node("nd_1", false)] });
    await open();
    choose("Saved preset", "One block");
    expect(valueOf("Range")).toBe("pipeline");
  });

  it("offers no preset that is damaged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    localStorage.setItem(KEY, JSON.stringify([null, { name: "x", choices: { form: "<b>" } }]));
    await open();
    expect(screen.queryByRole("combobox", { name: "Saved preset" })).toBeNull();
    cleanup();
    localStorage.setItem(KEY, "{");
    await open();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("says so when this computer does not keep it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await open();
    name("A");
    press("Save preset");
    expect(screen.getByRole("alert").textContent).toContain("could not be saved");
    full.mockRestore();
    warn.mockRestore();
  });
});

describe("saving", () => {
  const save = async (type: string) => {
    await open();
    choose("File type", type);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
  };

  it("writes HTML where the dialog says", async () => {
    await save("html");
    expect(await screen.findByText(/NIR_one-report\.html/)).toBeDefined();
    expect(bodies(EXPORT)).toMatchObject([
      { kind: "report", format: "html", output_path: "C:/out/NIR_one-report.html" },
    ]);
  });

  it("shows Exporting… and blocks closing while the report is being written", async () => {
    let release: (value: string) => void = () => undefined;
    bridge.saveFile.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        release = resolve;
      }) as never,
    );
    const onClose = vi.fn();
    render(<ReportExportModal open onClose={onClose} text={TEXT} />);
    await screen.findByTitle("Preview of the report");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    const busy = screen.getByRole<HTMLButtonElement>("button", { name: "Exporting…" });
    expect(busy.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Close" }).disabled).toBe(true);
    release("C:/out/NIR_one-report.html");
    expect(await screen.findByText(/NIR_one-report\.html/)).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("writes Markdown where the dialog says", async () => {
    await save("md");
    expect(await screen.findByText(/NIR_one-report\.md/)).toBeDefined();
    expect(bridge.saveFile).toHaveBeenCalledWith("Export report", "NIR_one-report.md", "md");
    expect(bodies(EXPORT)).toMatchObject([
      { format: "md", output_path: "C:/out/NIR_one-report.md" },
    ]);
  });

  it("prints the engine's HTML for PDF, and cleans up when that fails", async () => {
    await save("pdf");
    expect(await screen.findByText(/NIR_one-report\.pdf/)).toBeDefined();
    expect(bodies(EXPORT)).toMatchObject([{ format: "html", output_path: "C:/tmp/report.html" }]);
    expect(bridge.printReportPdf).toHaveBeenCalledWith("C:/out/NIR_one-report.pdf");
    expect(bridge.discardReport).not.toHaveBeenCalled();
    bridge.printReportPdf.mockRejectedValueOnce(new Error("printer"));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(bridge.discardReport).toHaveBeenCalledOnce();
    expect(useLastError.getState().error).toMatchObject({ source: "report_export.save" });
    expect(screen.getByRole("button", { name: "Report issue" })).toBeDefined();
  });

  it("stops waiting for the engine when the dialog goes away with its project", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    request.mockImplementation(((_c: unknown, method: string, route: string, options: unknown) => {
      if (route === PREVIEW) return Promise.resolve({ html: "<p>hello</p>" });
      if (method === "post") return Promise.resolve({ export_id: "e", status: "running" });
      const { fetchFn } = options as { fetchFn: typeof fetch };
      vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
        signals.push(init?.signal);
        return new Promise(() => undefined);
      });
      return fetchFn("x");
    }) as never);
    await save("html");
    await waitFor(() => {
      expect(signals).toHaveLength(1);
    });
    expect(signals[0]?.aborted).toBe(false);
    cleanup();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("does nothing when the user cancels", async () => {
    bridge.saveFile.mockResolvedValueOnce(null as never);
    await save("html");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(false);
    });
    expect(bodies(EXPORT)).toEqual([]);
  });
});
