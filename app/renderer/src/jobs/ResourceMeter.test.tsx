// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.test.tsx — unit tests with recorded `system.usage` events
// (TASKS.md T4.09c): initial state, GPU present, no GPU, > 90% warning, multi-GPU, formatting.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { type SystemUsage, useSystemUsage } from "@/state/run";

import { clampPercent, formatGb, formatUsageTooltip, ramPercent } from "./format";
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

  it("formats the exact hover label with GPU and without GPU", () => {
    const t = i18n.t.bind(i18n);
    expect(formatUsageTooltip(null, t)).toBe("Waiting for system usage…");
    expect(formatUsageTooltip(WITH_GPU, t)).toBe(
      "CPU 63 % · 7 / 8 cores · RAM 9.1 / 32 GB · GPU RTX 4070 41 % · 3.2 / 12 GB",
    );
    expect(formatUsageTooltip(NO_GPU, t)).toBe(
      "CPU 25 % · 2 / 8 cores · RAM 8 / 32 GB · No supported GPU detected",
    );
  });
});

describe("ResourceMeter component", () => {
  const chip = () => screen.getByRole("button");

  it("shows waiting placeholders before the first system.usage event", () => {
    render(<ResourceMeter />);
    expect(screen.getByTestId("meter-cpu").textContent).toBe("CPU —");
    expect(screen.getByTestId("meter-ram").textContent).toBe("RAM —");
    expect(screen.getByTestId("meter-cpu").getAttribute("data-warning")).toBe("false");
    expect(screen.queryByTestId("meter-gpu-0")).toBeNull();
    // The name holds the visible text (WCAG 2.5.3, axe `label-content-name-mismatch`).
    expect(chip().textContent).toBe("CPU — · RAM —");
    expect(chip().getAttribute("aria-label")).toBe(
      "System resources: CPU — · RAM — (Waiting for system usage…)",
    );
  });

  it("is one plain chip: one button, one name that holds what it shows, no battery (U18)", () => {
    useSystemUsage.setState({ usage: NO_GPU });
    render(<ResourceMeter />);
    expect(chip().textContent).toBe("CPU 25% · RAM 25%");
    expect(chip().getAttribute("aria-label")).toBe("System resources: CPU 25% · RAM 25%");
    expect(chip().querySelector("button, svg, [style]")).toBeNull();
    expect(screen.queryByTestId("meter-gpu-0")).toBeNull();
  });

  it("adds each GPU", () => {
    useSystemUsage.setState({ usage: WITH_GPU });
    const { unmount } = render(<ResourceMeter />);
    expect(chip().textContent).toBe("CPU 63% · RAM 28% · GPU 41%");
    unmount();
    useSystemUsage.setState({ usage: { ...WITH_GPU, gpus: [...WITH_GPU.gpus, ...WITH_GPU.gpus] } });
    render(<ResourceMeter />);
    expect(screen.getByTestId("meter-gpu-0").textContent).toBe("GPU 1 41%");
    expect(screen.getByTestId("meter-gpu-1").textContent).toBe("GPU 2 41%");
  });

  it("marks usage above 90% on the chip and in its name", () => {
    useSystemUsage.setState({ usage: HIGH_LOAD });
    render(<ResourceMeter />);
    for (const id of ["meter-cpu", "meter-ram", "meter-gpu-0"]) {
      expect(screen.getByTestId(id).getAttribute("data-warning")).toBe("true");
    }
    expect(chip().getAttribute("aria-label")).toContain("CPU 94% (high usage)");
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
    expect(within(popover).getByText("CPU 63 % · 7 / 8 cores")).toBeDefined();
    expect(within(popover).getByText("GPU RTX 4070 41 % · 3.2 / 12 GB")).toBeDefined();
    expect(within(popover).getByLabelText("CPU cores to use")).toBeDefined();
    expect(within(popover).getByRole("region", { name: "Jobs" })).toBeDefined();
    fireEvent.keyDown(popover, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });
});
