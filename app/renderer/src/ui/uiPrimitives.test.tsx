// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/uiPrimitives.test.tsx — Switch, SplitButton and Button, the settings that use
// the Switch, and the plots' repaint on a theme change.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DendrogramCanvas } from "@/plots/DendrogramCanvas";
import { ExplorationChart } from "@/plots/ExplorationChart";
import type { ExplorationChartSpec } from "@/plots/explorationCharts";
import { HeatmapCanvas } from "@/plots/HeatmapCanvas";
import { flushThemeRedraws } from "@/plots/palette";
import { ScatterPlot } from "@/plots/ScatterPlot";
import { SpectraViewer } from "@/plots/SpectraViewer";
import { useShowTips } from "@/settings/appSettings";
import * as themeModule from "@/settings/theme";
import { ThemeSelect } from "@/settings/ThemeSelect";
import { TipsToggle } from "@/settings/TipsToggle";

import { Button } from "./Button";
import { SplitButton } from "./SplitButton";
import { Switch } from "./Switch";

const createChart = vi.hoisted(() => vi.fn());
vi.mock("@/plots/spectraChart", () => ({ createSpectraChart: createChart }));
vi.mock("@/plots/scatterChart", () => ({ createScatterChart: createChart }));
vi.mock("@/plots/explorationCharts", () => ({ createExplorationChart: createChart }));

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Switch", () => {
  it("is a named switch that reports the new value", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Switch aria-label="Tips" checked={false} onCheckedChange={onChange} />,
    );
    const control = screen.getByRole("switch", { name: "Tips" });
    expect(control.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<Switch aria-label="Tips" checked onCheckedChange={onChange} />);
    expect(control.getAttribute("aria-checked")).toBe("true");
  });

  it("does nothing when disabled", () => {
    const onChange = vi.fn();
    render(<Switch aria-label="Tips" checked={false} disabled onCheckedChange={onChange} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("settings switches", () => {
  it("ThemeSelect turns Night on, revealing from the centre of its switch", () => {
    themeModule.setTheme("daylight");
    const toggleTheme = vi.spyOn(themeModule, "toggleTheme");
    render(<ThemeSelect />);
    const control = screen.getByRole("switch", { name: "Night theme" });
    expect(control.getAttribute("aria-checked")).toBe("false");
    control.getBoundingClientRect = () => new DOMRect(100, 40, 44, 32);
    fireEvent.click(control);
    expect(toggleTheme).toHaveBeenCalledWith({ x: 122, y: 56 });
    expect(themeModule.useTheme.getState().theme).toBe("moonlight");
    expect(control.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(control);
    expect(themeModule.useTheme.getState().theme).toBe("daylight");
  });

  it("TipsToggle is named by its label", () => {
    useShowTips.setState({ showStudentTips: true });
    render(<TipsToggle />);
    const control = screen.getByRole("switch", { name: "Show tooltips" });
    fireEvent.click(control);
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(useShowTips.getState().showStudentTips).toBe(false);
  });
});

describe("SplitButton", () => {
  function setup() {
    const spies = { primary: vi.fn(), exportCsv: vi.fn(), locked: vi.fn() };
    render(
      <SplitButton
        variant="primary"
        onClick={spies.primary}
        menuLabel="More save options"
        items={[
          { label: "Export CSV", shortcut: "Ctrl+E", onSelect: spies.exportCsv },
          {
            label: "Export report",
            disabled: true,
            disabledReason: "Run the pipeline first",
            onSelect: spies.locked,
          },
          { label: "Discard", destructive: true, separator: true, onSelect: vi.fn() },
        ]}
      >
        Save
      </SplitButton>,
    );
    return spies;
  }

  it("runs the main action without opening the menu", () => {
    const spies = setup();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(spies.primary).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens from the keyboard, moves with the arrows and picks an item", async () => {
    const spies = setup();
    fireEvent.keyDown(screen.getByRole("button", { name: "More save options" }), {
      key: "ArrowDown",
    });
    const item = await screen.findByRole("menuitem", { name: /Export CSV/ });
    expect(item.textContent).toContain("Ctrl+E");
    await vi.waitFor(() => expect(document.activeElement).toBe(item));
    // The disabled item is skipped.
    fireEvent.keyDown(item, { key: "ArrowDown" });
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Discard" })),
    );
    fireEvent.click(item);
    expect(spies.exportCsv).toHaveBeenCalledTimes(1);
    expect(spies.primary).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("says why an item is disabled and never runs it", async () => {
    const spies = setup();
    fireEvent.keyDown(screen.getByRole("button", { name: "More save options" }), { key: "Enter" });
    const item = await screen.findByRole("menuitem", { name: /Export report/ });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.textContent).toContain("Run the pipeline first");
    fireEvent.click(item);
    expect(spies.locked).not.toHaveBeenCalled();
    expect(screen.getAllByRole("separator")).toHaveLength(1);
  });

  it("draws the divider of a data split button like a primary one, and no divider on an outline", () => {
    const props = {
      items: [],
      menuLabel: "More options",
      onClick: vi.fn(),
    };
    render(
      <SplitButton {...props} variant="data">
        Import data
      </SplitButton>,
    );
    let menu = screen.getByRole("button", { name: "More options" });
    expect(menu.className.split(" ")).toEqual(
      expect.arrayContaining(["border-l", "border-primary-foreground/30"]),
    );
    expect(screen.getByRole("button", { name: "Import data" }).classList).toContain(
      "bg-(--import-action)",
    );
    cleanup();
    render(
      <SplitButton {...props} variant="outline">
        Import data
      </SplitButton>,
    );
    menu = screen.getByRole("button", { name: "More options" });
    expect(menu.classList).toContain("border-l-0");
    expect(menu.classList).not.toContain("border-l");
  });
});

describe("Button", () => {
  it("looks disabled when it is disabled (F-13)", () => {
    render(
      <Button variant="primary" disabled>
        Run
      </Button>,
    );
    const classes = screen.getByRole("button").className.split(" ");
    for (const name of [
      "cursor-pointer",
      "disabled:cursor-not-allowed",
      "disabled:opacity-45",
      "disabled:saturate-50",
    ]) {
      expect(classes).toContain(name);
    }
  });

  it("has a filled data variant in the blue of Import data", () => {
    render(<Button variant="data">Import data</Button>);
    const classes = screen.getByRole("button").className.split(" ");
    for (const name of [
      "bg-(--import-action)",
      "text-(--import-action-fg)",
      "min-w-10",
      "justify-center",
      "enabled:hover:bg-[color-mix(in_oklab,var(--import-action)_88%,var(--foreground))]",
    ]) {
      expect(classes).toContain(name);
    }
  });

  it("uses the hover tint, never the grey fill, on the outline variant", () => {
    render(<Button>Open</Button>);
    const classes = screen.getByRole("button").className.split(" ");
    expect(classes).toContain("hover:bg-hover");
    expect(classes).not.toContain("hover:bg-surface-2");
  });

  it("is a flat control: a hairline, a small lift, and a press that reduced motion turns off", () => {
    render(<Button>Open</Button>);
    const { classList } = screen.getByRole("button");
    for (const name of [
      "bg-surface",
      "border",
      "border-border",
      "shadow-(--shadow-control)",
      "active:scale-[0.98]",
      "motion-reduce:active:scale-100",
      "in-data-[motion=reduced]:active:scale-100",
    ])
      expect(classList).toContain(name);
    cleanup();
    render(<Button variant="primary">Run</Button>);
    expect(screen.getByRole("button").classList).toContain("shadow-(--shadow-solid)");
  });
});

describe("plots on a theme change", () => {
  /** A chart handle that records what the repaint does with it. */
  function fakeChart() {
    const plot = {
      scales: { x: { min: 2, max: 5 }, y: { min: 0, max: 1 } },
      setSize: vi.fn(),
      setScale: vi.fn(),
      batch: vi.fn((run: () => void) => {
        run();
      }),
    };
    return { plot, setDisplay: vi.fn(), reset: vi.fn(), destroy: vi.fn() };
  }
  type Fake = ReturnType<typeof fakeChart>;
  let built: Fake[] = [];

  beforeEach(() => {
    built = [];
    createChart.mockReset();
    createChart.mockImplementation(() => {
      const chart = fakeChart();
      built.push(chart);
      return chart;
    });
  });

  const spec: ExplorationChartSpec = {
    kind: "line",
    title: "Line",
    xLabel: "x",
    yLabel: "y",
    summary: "",
    x: Float64Array.from([1, 2]),
    y: Float64Array.from([1, 2]),
    readouts: [],
    xRange: [1, 2],
    yRange: [1, 2],
  };
  const x = Float32Array.from([1, 2, 3]);
  const preview = { mode: "lines" as const, x, y: [x], rows: [0] };
  const values = Float64Array.from([1, 2, 3]);
  const column = { name: "octane", measured: values, predicted: values, residual: values };
  const none: number[] = [];
  const ids = ["a", "b", "c"];
  const repeats = [0, 0, 0];

  it.each([
    [
      "SpectraViewer",
      <SpectraViewer
        key="s"
        preview={preview}
        xUnit="nm"
        yLabel="A"
        selectedRows={none}
        onSelectedRowsChange={vi.fn()}
      />,
    ],
    [
      "ScatterPlot",
      <ScatterPlot key="p" kind="pred_vs_meas" sampleIds={ids} repeats={repeats} column={column} />,
    ],
    ["ExplorationChart", <ExplorationChart key="e" spec={spec} />],
  ])("%s is rebuilt and painted at once, at the same zoom", async (_name, element) => {
    const { unmount } = render(element);
    await vi.waitFor(() => expect(built).toHaveLength(1));
    flushThemeRedraws();
    expect(built).toHaveLength(2);
    expect(built[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(built[1]?.plot.batch).toHaveBeenCalledTimes(1); // uPlot paints inside `batch`
    expect(built[1]?.plot.setScale).toHaveBeenCalledWith("x", { min: 2, max: 5 });
    unmount();
    expect(built[1]?.destroy).toHaveBeenCalledTimes(1);
    flushThemeRedraws();
    expect(built).toHaveLength(2);
  });

  it.each([
    [
      "HeatmapCanvas",
      <HeatmapCanvas
        key="h"
        model={{
          kind: "heatmap",
          title: "Heat",
          summary: "",
          xLabel: "x",
          yLabel: "y",
          valueLabel: "v",
          rows: 1,
          cols: 1,
          values: Float64Array.from([1]),
          rowLabels: ["r"],
          colLabels: ["c"],
          min: 0,
          max: 1,
          sourceRows: 1,
          sourceCols: 1,
        }}
      />,
    ],
    [
      "DendrogramCanvas",
      <DendrogramCanvas
        key="d"
        model={{
          kind: "dendrogram",
          title: "Tree",
          summary: "",
          xLabel: "x",
          yLabel: "y",
          geometry: { segments: [], leaves: [], nodes: new Map(), maxDistance: 1 },
        }}
      />,
    ],
  ])("%s reads the new colours and repaints at once", (_name, element) => {
    const fills: unknown[] = [];
    const context = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) => target[key] ?? (() => undefined),
      set: (target, key: string, value) => {
        if (key === "fillStyle") fills.push(value);
        target[key] = value;
        return true;
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    const root = document.documentElement;
    root.style.setProperty("--surface", "#ffffff");
    const { unmount } = render(element);
    expect(fills[0]).toBe("#ffffff");
    fills.length = 0;
    root.style.setProperty("--surface", "#14181e");
    flushThemeRedraws();
    expect(fills[0]).toBe("#14181e");
    unmount();
    fills.length = 0;
    flushThemeRedraws();
    expect(fills).toEqual([]);
    root.removeAttribute("style");
  });
});
