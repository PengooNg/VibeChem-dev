// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/FieldRow.test.tsx — what stands on the line of a setting's name (Config D):
// the control, and "Tune" as a chip, last for the keyboard.
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { FieldRow } from "./FieldRow";
import type { UiParam } from "./paramUi";
import { type RowTry, RowTryContext } from "./rowTry";

const param = {
  param_id: "mode",
  label_key: "x.mode",
  tooltip_key: "x.mode.tip",
  type: "bool",
  default: false,
  advanced: false,
} as unknown as UiParam;

const show = (tries: RowTry | null) =>
  render(
    <RowTryContext value={tries}>
      <FieldRow param={param} aside={<button type="button">value</button>}>
        <button type="button">wide</button>
      </FieldRow>
    </RowTryContext>,
  );
const row = () => document.querySelector('[data-param-id="mode"]') as HTMLElement;

afterEach(cleanup);

describe("FieldRow", () => {
  it("lets a control that does not fit beside the name wrap below it", () => {
    show(null);
    expect(row().className.split(" ")).toContain("flex-wrap");
    expect(row().querySelector(".try-slot")).toBeNull();
    expect(row().querySelector("[data-previewing]")).toBeNull();
  });

  it("has Tune in the row, after the control in Tab order", () => {
    show({ editor: <button type="button">try</button>, previewing: null });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "", // the "?" beside the name
      "value",
      "wide",
      "try",
    ]);
    expect(row().lastElementChild?.className).toContain("try-slot");
    expect(row().querySelector("[data-previewing]")).toBeNull();
  });

  it("says that a value is only previewed while several are tried, and dims it, not the editor", () => {
    show({ editor: <button type="button">try</button>, previewing: "Previewing" });
    expect(screen.getByText("Previewing")).toBeTruthy();
    const dimmed = row().querySelector("[data-previewing]");
    expect(dimmed?.contains(screen.getByText("value"))).toBe(true);
    expect(dimmed?.className).toContain("opacity-70");
    expect(screen.getByText("try").closest(".opacity-70")).toBeNull();
  });

  it("replaces the single-mode control in place when morphed into Tune mode", () => {
    show({
      editor: <div data-testid="morphed-tune">tune controls</div>,
      previewing: "Previewing",
      morphed: true,
    });
    expect(row().dataset["morphed"]).toBe("true");
    expect(screen.queryByText("value")).toBeNull();
    expect(screen.queryByText("wide")).toBeNull();
    expect(screen.queryByText("Previewing")).toBeNull();
    expect(screen.getByTestId("morphed-tune")).toBeTruthy();
  });

  it("draws the chip 24 px high with 32 px to hit (C1)", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../index.css"), "utf8");
    const rule = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start).toBeGreaterThanOrEqual(0);
      return css.slice(start, css.indexOf("}", start));
    };
    const chip = ".try-slot > [data-try-editor]:not([role]) > button";
    // 24 px less two border lines, and 5 px more above and below.
    expect(rule(chip)).toMatch(/min-height: 24px;[^}]*border: 1px solid/);
    expect(rule(`${chip}::after`)).toMatch(/inset: -5px -1px;/);
  });
});
