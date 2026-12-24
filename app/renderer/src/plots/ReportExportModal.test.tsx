// SPDX-License-Identifier: GPL-3.0-or-later
// The report dialog: what it asks of the engine, its locked-down preview, and where each type is saved.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import * as client from "@/api/client";
import { type PipelineMeta, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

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
  selected: "Selected blocks",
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
  pickFolder: vi.fn(() => Promise.resolve("C:\\out")),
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
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  useProject.setState({ project: null });
  usePipeline.setState({ meta: null, nodes: [] });
});

const open = async () => {
  render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
  return screen.findByTitle<HTMLIFrameElement>("Live preview");
};

describe("the preview", () => {
  it("is of the saved pipeline, in a frame that may do nothing", async () => {
    const frame = await open();
    expect(flush).toHaveBeenCalled();
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toBe("<p>hello</p>");
    expect(frame.hasAttribute("src")).toBe(false);
    expect(bodies(PREVIEW)).toEqual([
      {
        pipeline_id: "ppl_1",
        format: "html",
        options: {
          language: "en",
          scope: "pipeline",
          form: "full",
          include_warnings: true,
          include_tables: true,
          include_plots: true,
        },
      },
    ]);
  });

  it("follows every choice, and names the blocks of a part of the pipeline", async () => {
    await open();
    choose("Range", "single_block");
    choose("Contents", "methods_text");
    fireEvent.click(screen.getByLabelText("Figures"));
    // The preview of the old choices is gone at once.
    expect(screen.queryByTitle("Live preview")).toBeNull();
    await screen.findByTitle("Live preview");
    expect(lastPreview().options).toMatchObject({
      scope: "single_block",
      node_id: "nd_1",
      form: "methods_text",
      include_plots: false,
    });
    expect(bodies(PREVIEW)).toHaveLength(2); // three quick changes, one request
    choose("Range", "selected_blocks");
    await screen.findByTitle("Live preview");
    expect(lastPreview().options).toMatchObject({ node_ids: ["nd_1"] });
    expect(lastPreview().options).not.toHaveProperty("node_id");
  });

  it("offers no block when none is selected, and shows why there is no preview", async () => {
    usePipeline.setState({ nodes: [node("nd_1", false)] });
    request.mockRejectedValue(new client.EngineRequestError(422));
    render(<ReportExportModal open onClose={vi.fn()} text={TEXT} />);
    expect(await screen.findByRole("alert")).toBeDefined();
    const names = [...screen.getByRole("combobox", { name: "Range" }).children];
    expect(names.map((option) => option.textContent)).toEqual(["Whole project", "Pipeline"]);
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
    expect((await screen.findByTitle("Live preview")).getAttribute("srcdoc")).toBe("new");
  });
});

describe("saving", () => {
  const save = async (type: string) => {
    await open();
    choose("Format", type);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
  };

  it("writes HTML where the dialog says", async () => {
    await save("html");
    expect(await screen.findByText(/NIR_one-report\.html/)).toBeDefined();
    expect(bodies(EXPORT)).toMatchObject([
      { kind: "report", format: "html", output_path: "C:/out/NIR_one-report.html" },
    ]);
  });

  it("writes Markdown and text into a folder: the save dialog does not know them", async () => {
    await save("md");
    expect(await screen.findByText(/NIR_one-report\.md/)).toBeDefined();
    expect(bridge.saveFile).not.toHaveBeenCalled();
    expect(bodies(EXPORT)).toMatchObject([
      { format: "md", output_path: "C:\\out\\NIR_one-report.md" },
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
