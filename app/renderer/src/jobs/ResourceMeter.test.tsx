// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ResourceMeter.test.tsx — unit tests with recorded `system.usage` events
// (TASKS.md T4.09c): initial state, GPU present, no GPU, > 90% warning, multi-GPU, formatting.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { type SystemUsage, useSystemUsage } from "@/state/run";

import { clampPercent, formatGb, formatUsageTooltip, ramPercent } from "./format";
import { ResourceMeter } from "./ResourceMeter";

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
  it("shows waiting placeholders before the first system.usage event", () => {
    render(<ResourceMeter />);
    const cpu = screen.getByTestId("meter-cpu");
    const ram = screen.getByTestId("meter-ram");
    expect(cpu.textContent).toContain("—");
    expect(ram.textContent).toContain("—");
    expect(cpu.getAttribute("data-warning")).toBe("false");
    expect(screen.queryByTestId("meter-gpu-0")).toBeNull();
  });

  it("renders CPU, RAM and GPU bars from a recorded system.usage event", () => {
    useSystemUsage.setState({ usage: WITH_GPU });
    render(<ResourceMeter />);
    const cpu = screen.getByTestId("meter-cpu");
    const ram = screen.getByTestId("meter-ram");
    const gpu = screen.getByTestId("meter-gpu-0");
    expect(cpu.textContent).toContain("63%");
    expect(ram.textContent).toContain("28%");
    expect(gpu.textContent).toContain("41%");
    expect(cpu.getAttribute("data-warning")).toBe("false");
    expect(ram.getAttribute("data-warning")).toBe("false");
    expect(gpu.getAttribute("data-warning")).toBe("false");
  });

  it("hides GPU bars when gpus is empty", () => {
    useSystemUsage.setState({ usage: NO_GPU });
    render(<ResourceMeter />);
    expect(screen.getByTestId("meter-cpu").textContent).toContain("25%");
    expect(screen.getByTestId("meter-ram").textContent).toContain("25%");
    expect(screen.queryByTestId("meter-gpu-0")).toBeNull();
  });

  it("switches to warning state above 90% with visible numbers and accessible suffix", () => {
    useSystemUsage.setState({ usage: HIGH_LOAD });
    render(<ResourceMeter />);
    const cpu = screen.getByTestId("meter-cpu");
    const ram = screen.getByTestId("meter-ram");
    const gpu = screen.getByTestId("meter-gpu-0");
    expect(cpu.getAttribute("data-warning")).toBe("true");
    expect(ram.getAttribute("data-warning")).toBe("true");
    expect(gpu.getAttribute("data-warning")).toBe("true");
    expect(cpu.getAttribute("aria-label")).toContain("94%");
    expect(cpu.getAttribute("aria-label")).toContain("high usage");
  });

  it("renders one bar per GPU when multiple GPUs are reported", () => {
    useSystemUsage.setState({
      usage: {
        ...WITH_GPU,
        gpus: [
          ...WITH_GPU.gpus,
          {
            name: "RTX 4090",
            util_percent: 12,
            mem_used_bytes: 2 * GB,
            mem_total_bytes: 24 * GB,
          },
        ],
      },
    });
    render(<ResourceMeter />);
    expect(screen.getByTestId("meter-gpu-0").textContent).toContain("GPU 1");
    expect(screen.getByTestId("meter-gpu-1").textContent).toContain("GPU 2");
  });
});
