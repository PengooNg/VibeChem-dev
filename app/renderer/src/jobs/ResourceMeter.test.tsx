// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.test.tsx — unit tests with recorded `system.usage` events
// (TASKS.md T4.09c): initial state, GPU, no GPU, memory almost full, formatting.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { type SystemUsage, useSystemUsage } from "@/state/run";

import { clampPercent, formatGb, ramPercent, usageRows } from "./format";
import { ResourceMeter } from "./ResourceMeter";

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => new Promise(() => undefined),
}));

const GB = 1024 ** 3;

const WITH_GPU: SystemUsage = {
  cpu_percent: 63,
  cores_used: 7,
  cores_total: 8,
  ram_used_bytes: Math.round(9.1 * GB),
  ram_total_bytes: 32 * GB,
  gpus: [
    {
      name: "RTX 4070",
      util_percent: 41,
      mem_used_bytes: Math.round(3.2 * GB),
      mem_total_bytes: 12 * GB,
    },
  ],
};

const NO_GPU: SystemUsage = {
  cpu_percent: 25,
  cores_used: 2,
  cores_total: 8,
  ram_used_bytes: Math.round(8 * GB),
  ram_total_bytes: 32 * GB,
  gpus: [],
};

const HIGH_LOAD: SystemUsage = {
  cpu_percent: 94.2,
  cores_used: 8,
  cores_total: 8,
  ram_used_bytes: Math.round(30 * GB),
  ram_total_bytes: 32 * GB,
  gpus: [
    {
      name: "RTX 4070",
      util_percent: 91,
      mem_used_bytes: Math.round(11 * GB),
      mem_total_bytes: 12 * GB,
    },
  ],
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useSystemUsage.setState({ usage: null });
});

afterEach(() => {
  cleanup();
});

describe("ResourceMeter formatting helpers", () => {
  it("formats GB cleanly and clamps percentages", () => {
    expect(formatGb(Math.round(9.1 * GB))).toBe("9.1");
    expect(formatGb(32 * GB)).toBe("32");
    expect(formatGb(0)).toBe("0");
    expect(clampPercent(63.4)).toBe(63);
    expect(clampPercent(-5)).toBe(0);
    expect(clampPercent(150)).toBe(100);
    expect(ramPercent(8 * GB, 32 * GB)).toBe(25);
    expect(ramPercent(0, 0)).toBe(0);
  });

  it("describes each part in words, a GPU only where there is one", () => {
    const t = i18n.t.bind(i18n);
    expect(usageRows(WITH_GPU, t)).toEqual([
      { label: "CPU", value: "63%, 7 of 8 cores" },
      { label: "RAM", value: "9.1 of 32 GB" },
      { label: "RTX 4070", value: "41%, 3.2 of 12 GB" },
    ]);
    expect(usageRows(NO_GPU, t)).toHaveLength(2);
  });
});

describe("ResourceMeter component", () => {
  const chip = () => screen.getByRole("button");

  it("shows waiting placeholders before the first system.usage event", () => {
    render(<ResourceMeter />);
    expect(screen.getByTestId("meter-cpu").textContent).toBe("CPU —");
    expect(screen.getByTestId("meter-ram").textContent).toBe("RAM —");
    // The name holds the visible text (WCAG 2.5.3, axe `label-content-name-mismatch`).
    expect(chip().textContent).toBe("CPU — RAM —");
    expect(chip().getAttribute("aria-label")).toBe("System resources: CPU — RAM — (Measuring…)");
  });

  it("is one plain chip: one button, one name that holds what it shows, no battery (U18)", () => {
    useSystemUsage.setState({ usage: WITH_GPU });
    render(<ResourceMeter />);
    expect(chip().textContent).toBe("CPU 63% RAM 28% GPU 41%");
    expect(chip().getAttribute("aria-label")).toBe("System resources: CPU 63% RAM 28% GPU 41%");
    expect(chip().querySelector("button, svg")).toBeNull();
  });

  it("draws a small bar beside each number, amber from 75 %", () => {
    useSystemUsage.setState({ usage: { ...NO_GPU, cpu_percent: 74, ram_used_bytes: 24 * GB } });
    render(<ResourceMeter />);
    const bar = (id: string) =>
      screen.getByTestId(id).querySelector<HTMLElement>("[data-meter-bar] > span");
    expect(bar("meter-cpu")?.style.width).toBe("74%");
    expect(bar("meter-cpu")?.classList).toContain("bg-primary");
    expect(bar("meter-ram")?.style.width).toBe("75%");
    expect(bar("meter-ram")?.classList).toContain("bg-state-warning");
    // Busy is not yet "almost full": only the bar says so.
    expect(screen.getByTestId("meter-ram").getAttribute("data-warning")).toBe("false");
    expect(chip().classList).not.toContain("border-state-warning");
  });

  it("uses a translucent hover so the bar art shows through", () => {
    render(<ResourceMeter />);
    expect(chip().classList).toContain("hover:bg-hover");
    expect(chip().classList).not.toContain("hover:bg-surface-2");
  });

  it("stands out when the CPU, memory or GPU is almost full", () => {
    useSystemUsage.setState({ usage: HIGH_LOAD });
    render(<ResourceMeter />);
    expect(screen.getByTestId("meter-cpu").getAttribute("data-warning")).toBe("true");
    expect(screen.getByTestId("meter-ram").getAttribute("data-warning")).toBe("true");
    expect(screen.getByTestId("meter-gpu-0").getAttribute("data-warning")).toBe("true");
    expect(chip().getAttribute("aria-label")).toBe(
      "System resources: CPU 94% RAM 94% GPU 91% (almost full)",
    );
  });

  it("closes when its trigger is clicked again, also when focus lands on the page body", async () => {
    useSystemUsage.setState({ usage: WITH_GPU });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ResourceMeter />
      </QueryClientProvider>,
    );
    const button = chip();
    fireEvent.click(button);
    const popover = screen.getByRole("dialog", { name: "System resources" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // A mouse click on macOS does not focus the button: the focused panel blurs and focus falls to
    // the page body before the click. That must not dismiss the panel, or the trigger reopens it.
    fireEvent.pointerDown(button);
    fireEvent.focusOut(popover);
    fireEvent.focusIn(document.body);
    expect(screen.getByRole("dialog", { name: "System resources" })).toBe(popover);
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "System resources" })).toBeNull();
    });
    expect(popover.isConnected).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps open when focus lands on the trigger or page body, closes on an outside press or Escape", async () => {
    useSystemUsage.setState({ usage: WITH_GPU });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ResourceMeter />
      </QueryClientProvider>,
    );
    const button = chip();
    fireEvent.click(button);
    const popover = screen.getByRole("dialog", { name: "System resources" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.focusOut(popover);
    fireEvent.focusIn(button);
    expect(screen.getByRole("dialog", { name: "System resources" })).toBe(popover);
    fireEvent.focusOut(popover);
    fireEvent.focusIn(document.body);
    expect(screen.getByRole("dialog", { name: "System resources" })).toBe(popover);
    fireEvent.pointerDown(document.body);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "System resources" })).toBeNull();
    });

    fireEvent.click(button);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(screen.getByRole("dialog", { name: "System resources" }), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "System resources" })).toBeNull();
    });
  });

  it("opens the usage, the cores and the runs; Escape closes it and returns the focus", async () => {
    useSystemUsage.setState({ usage: WITH_GPU });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ResourceMeter />
      </QueryClientProvider>,
    );
    const button = chip();
    fireEvent.click(button);
    const popover = screen.getByRole("dialog", { name: "System resources" });
    expect(within(popover).getByText("63%, 7 of 8 cores")).toBeDefined();
    expect(within(popover).getByText("41%, 3.2 of 12 GB")).toBeDefined();
    expect(within(popover).getByText("RTX 4070")).toBeDefined();
    expect(within(popover).getByLabelText("CPU cores to use")).toBeDefined();
    expect(within(popover).getByRole("region", { name: "Runs" })).toBeDefined();
    fireEvent.keyDown(popover, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });
});
