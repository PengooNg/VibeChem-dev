// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Select.test.tsx — unit tests for the shared `<Select>` primitive.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "./Select";

afterEach(cleanup);

describe("Select", () => {
  it("renders a native select with appearance-none, custom chevron, and token styling", () => {
    const { container } = render(
      <Select aria-label="Method" defaultValue="pls">
        <option value="pls">PLS</option>
        <option value="pcr">PCR</option>
      </Select>,
    );
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Method" });
    for (const token of [
      "appearance-none",
      "pr-7",
      "bg-surface",
      "text-foreground",
      "border-border",
      "hover:border-node-border",
      "h-8",
      "rounded-md",
      "border",
      "text-xs",
      "focus-visible:outline-focus",
    ]) {
      expect(select.classList).toContain(token);
    }
    const chevron = container.querySelector("svg");
    expect(chevron).not.toBeNull();
    expect(chevron?.getAttribute("aria-hidden")).toBe("true");
    expect(chevron?.classList).toContain("pointer-events-none");
    expect(chevron?.classList).toContain("right-2");
  });

  it("supports sm and md sizes, ref forwarding, className, aria attributes, and change events", () => {
    const ref = createRef<HTMLSelectElement>();
    const onChange = vi.fn();
    const { rerender } = render(
      <Select
        ref={ref}
        size="sm"
        aria-label="Axis"
        aria-describedby="hint"
        className="font-mono"
        wrapperClassName="w-full"
        value="nm"
        onChange={onChange}
      >
        <option value="nm">nm</option>
        <option value="cm-1">cm⁻¹</option>
      </Select>,
    );
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Axis" });
    expect(ref.current).toBe(select);
    expect(select.classList).toContain("h-7");
    expect(select.classList).toContain("font-mono");
    expect(select.getAttribute("aria-describedby")).toBe("hint");
    expect(select.parentElement?.classList).toContain("w-full");

    fireEvent.change(select, { target: { value: "cm-1" } });
    expect(onChange).toHaveBeenCalledOnce();

    rerender(
      <Select size="md" aria-label="Axis" disabled value="nm" onChange={onChange}>
        <option value="nm">nm</option>
      </Select>,
    );
    expect(select.classList).toContain("h-8");
    expect(select.disabled).toBe(true);
    expect(select.classList).toContain("disabled:cursor-not-allowed");
  });
});
