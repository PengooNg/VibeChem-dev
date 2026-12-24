// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/CombinedGroupPicker.test.tsx — chips, text box and preview all follow
// the one comma-separated value.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CombinedGroupPicker, type CombinedGroupPickerProps } from "./CombinedGroupPicker";

const onChange = vi.fn();

function Host({ value: first, ...props }: Partial<CombinedGroupPickerProps>) {
  const [value, setValue] = useState(first ?? "");
  return (
    <CombinedGroupPicker
      id="group"
      availableColumns={["Cultivar", "Farm"]}
      {...props}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}
const chip = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => {
  fireEvent.click(chip(name));
};
const input = () => screen.getByRole<HTMLInputElement>("textbox");
const preview = () => screen.queryByTestId("group-preview")?.textContent ?? null;

afterEach(() => {
  cleanup();
  onChange.mockClear();
});

describe("CombinedGroupPicker", () => {
  it("combines the chosen chips and shows the combined label", () => {
    render(<Host hasReplicates />);
    expect(preview()).toBeNull();
    click("Cultivar");
    expect(preview()).toBe("Cultivar");
    click("Farm");
    expect(onChange).toHaveBeenLastCalledWith("Cultivar, Farm");
    expect(preview()).toBe("Cultivar × Farm");
    expect(chip("Farm").getAttribute("aria-pressed")).toBe("true");
    click("Cultivar");
    click("Replicate");
    expect(onChange).toHaveBeenLastCalledWith("Farm, __replicate__");
    expect(preview()).toBe("Farm × Replicate");
    click("Farm");
    click("Replicate");
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("reads a stored value, spaced or not", () => {
    render(<Host hasReplicates value="__replicate__,Farm" />);
    expect(preview()).toBe("Replicate × Farm");
    expect(chip("Replicate").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Cultivar").getAttribute("aria-pressed")).toBe("false");
  });

  it("offers Replicate only when the data has replicates", () => {
    render(<Host />);
    expect(screen.queryByRole("button", { name: "Replicate" })).toBeNull();
  });

  it("takes typed names before data is connected, and keeps the text as typed", () => {
    render(<Host availableColumns={[]} />);
    expect(screen.queryByRole("group")).toBeNull();
    fireEvent.change(input(), { target: { value: "Year, " } });
    expect(input().value).toBe("Year, ");
    expect(preview()).toBe("Year");
  });

  it("keeps a typed column when a chip is toggled", () => {
    render(<Host value="Year" />);
    click("Farm");
    expect(input().value).toBe("Year, Farm");
  });

  it("does not offer a column whose name holds the separator", () => {
    render(<Host availableColumns={["Farm, north"]} />);
    expect(chip("Farm, north")).toHaveProperty("disabled", true);
    expect(chip("Farm, north").title).toContain("comma");
  });

  it("marks the text box when the engine refuses the value", () => {
    render(<Host hasError />);
    expect(input().id).toBe("group");
    expect(input().getAttribute("aria-invalid")).toBe("true");
  });
});
