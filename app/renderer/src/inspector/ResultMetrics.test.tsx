// SPDX-License-Identifier: GPL-3.0-or-later
// The validation metrics of a `Results` output (T5.05c).
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ResultMetrics } from "./ResultMetrics";

afterEach(() => {
  cleanup();
});

/** Each row as "label: value", in the order shown. */
const rows = () =>
  screen
    .getAllByRole("term")
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`);

describe("ResultMetrics", () => {
  it("lists the prediction error first, three significant figures, units where the value has one", () => {
    render(
      <ResultMetrics
        outdated={false}
        results={{
          kind: "nested_cv",
          y_unit: "%",
          leakage_safe: true,
          metrics: {
            press: 4.5678,
            bias_cv: -0.012345,
            r2cv: 0.98123,
            rmsecv: 0.27649,
            rpd_cv: null,
            new_metric: 2,
          },
        }}
      />,
    );
    expect(rows()).toEqual([
      "Prediction error (RMSECV): 0.276\u2009%",
      "R² (cross-validation): 0.981",
      "Bias: −0.0123\u2009%",
      "RPD: Cannot be computed",
      "PRESS (sum of squared errors): 4.57",
      "new_metric: 2",
    ]);
    expect(screen.queryByText(/out of date/)).toBeNull();
  });

  it("says when the numbers are out of date, and adds no unit the data lacks", () => {
    render(
      <ResultMetrics
        outdated
        results={{ kind: "cv", y_unit: "", leakage_safe: true, metrics: { rmsecv: 1.5, n_lv: 7 } }}
      />,
    );
    expect(rows()).toEqual(["Prediction error (RMSECV): 1.5", "Latent variables: 7"]);
    expect(screen.getByText(/out of date/)).toBeTruthy();
  });

  it("lets the user inspect per-column metrics for PLS2 results", () => {
    render(
      <ResultMetrics
        outdated={false}
        results={{
          kind: "cv",
          y_unit: "%",
          leakage_safe: true,
          metrics: { rmsecv: 0.5, r2cv: 0.9 },
          per_column: {
            octane: { rmsecv: 0.25, r2cv: 0.98 },
            moisture: { rmsecv: 0.75, r2cv: 0.82 },
          },
        }}
      />,
    );
    expect(rows()).toEqual(["Prediction error (RMSECV): 0.5\u2009%", "R² (cross-validation): 0.9"]);
    fireEvent.change(screen.getByLabelText("Response (y)"), { target: { value: "octane" } });
    expect(rows()).toEqual([
      "Prediction error (RMSECV): 0.25\u2009%",
      "R² (cross-validation): 0.98",
    ]);
  });
});
