// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/settingRules.ts — which sentence (`errors.detail.rule.*`) says why a setting
// is refused. The blocks send the broken rule as a short English text for the log
// (`BLOCK_PARAM_INVALID` with `reason` = `constraint`, DATA_MODEL.md §5.3), not for the user.

export interface BrokenRule {
  key: string;
  values: Readonly<Record<string, string>>;
}

const N = String.raw`-?[\d.]+(?:e[-+]?\d+)?`;

/** The first match wins; its named groups fill in the sentence. */
const RULES: readonly (readonly [RegExp, string])[] = [
  [/^n_(?:train|samples) >= (?<count>\d+)$/, "samples"],
  [/^a correlation needs at least (?<count>\d+) rows$/, "samples"],
  [/^n_variables >= (?<count>\d+)$/, "variables"],
  [/^(?:n_train >= \d+ and )?(?:rank\(X\)|p) >= \d+$/, "samples_or_flat"],
  [new RegExp(`^(?<min>${N}) <= n_test <= (?<max>${N})$`), "test_size"],
  [new RegExp(`^(?<min>${N}) <= \\w+ <= (?<max>${N})$`), "between"],
  [new RegExp(`^(?:\\w+ )?<= (?<max>${N})(?: in every fold)?$`), "at_most"],
  [/^at most (?<max>\d+) components/, "at_most"],
  [/^\w+ < (?<max>\d+)$/, "below"],
  [/^\w+ != 0$/, "not_zero"],
  [/^(?<setting>[a-z_]+) < (?<other>[a-z_]+)$/, "setting_below"],
  [/^(?<setting>[a-z_]+) <= (?<other>[a-z_]+)$/, "setting_at_most"],
  [/must (?:be a|give) finite numbers?$/, "finite"],
  [/^values \+ offset must be /, "needs_offset"],
  [/^ward linkage/, "ward"],
  [/^from <=? to\b/, "try_order"],
  [/^(?:at most |2 ≤ n ≤ )(?<max>\d+)(?: values)?$/, "try_count"],
  [/^only steps and models try values$/, "try_where"],
  [/^not in when$/, "try_together"],
  [/^at most (?<max>\d+) combinations of methods$/, "try_fewer"],
  [/^test_value != train_value$/, "same_value"],
  [/^every row is /, "two_values"],
  [/^both train and test must be non-empty$/, "empty_side"],
  [/^groups must not span /, "group_kept"],
  [/^at least 2 groups/, "two_groups"],
  [/^at least one test group/, "test_group"],
  [/^at least one training group/, "training_group"],
  [/^at least one stratum/, "stratum"],
  [/^a metadata column$/, "column"],
  [/^at least 2 values$/, "one_value"],
  [/^group_by != all$/, "needs_groups"],
  [/^at most one test_set$/, "one_test_set"],
  [/^a test_set needs an inner test/, "choose_first"],
  [/^one baseline range per range \((?<count>\d+)\)$/, "baseline_count"],
  [/range must (?:contain|overlap)/, "range_empty"],
  [/of the preset$|y_true and y_pred|an LV curve$/, "preset"],
  [/^error bars need group_by$/, "error_groups"],
  [/^every plot must have|^the plots must hold values$/, "shared_axis"],
  [/^the grid must have at least (?<count>\d+) cells$/, "grid"],
  [/^at most (?<max>\d+) rows or variables$/, "too_large"],
  [/^a constant variable/, "constant_variable"],
  [/^the axis must hold positive/, "axis_unit"],
  [/^every row must have a position$/, "column"],
  [/^the positions must form a grid$|^every position must be used once$/, "positions"],
  [/^every row must be in the input$/, "unknown_row"],
  [/numeric columns?$/, "numeric_column"],
  [/^must name a column/, "column"],
];

/** Settings refused without a rule text; `{value}` is a listed value that no sample has. */
const BY_SETTING: readonly (readonly [RegExp, string])[] = [
  [/^train_value$/, "train_value"],
  [/^drop_missing_y$/, "no_y_left"],
  [/^(?:filter_values|row_sample_ids)$/, "none_left"],
  [/ranges$/, "range_empty"],
  [/^action$/, "all_missing"],
  [/^class_conflict$/, "class_conflict"],
  [/^overwrite$/, "overwrite"],
  [/column(?:s|_by)?$/, "column"],
];
const LISTS = /^(?:filter_values|row_sample_ids|test_groups)$/;
/** Sizes: refused only when too large for the number of points or samples. */
const SIZES = /^(?:window|poly_order|degree|order|n_components)$/;

/** Two decimals at most, no thousands separator: a limit the user can type. */
const plain = (value: string): string => {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 100) / 100) : value;
};

/** The sentence for a refused setting, or `null` when nothing better than "does not fit" is known. */
export function brokenRule(params: Readonly<Record<string, unknown>>): BrokenRule | null {
  const { constraint, param_id: param, value } = params;
  const id = typeof param === "string" ? param : "";
  const shown = typeof value === "string" || typeof value === "number" ? String(value) : "";
  if (typeof constraint === "string" && constraint !== "") {
    for (const [rule, key] of RULES) {
      const match = rule.exec(constraint);
      if (match === null) continue;
      const values = Object.fromEntries(
        Object.entries(match.groups ?? {}).map(([name, text]) => [name, plain(text)]),
      );
      if (Number(values["min"]) > Number(values["max"])) return { key: "too_few", values: {} };
      // the size of the test set as a number is an ordinary limit; as a share it is not
      if (key === "test_size" && id === "n_test") return { key: "between", values };
      return { key, values: { value: shown, ...values } };
    }
    return null;
  }
  if (LISTS.test(id) && shown !== "") return { key: "not_in_data", values: { value: shown } };
  if (SIZES.test(id)) return { key: "too_high", values: {} };
  const found = BY_SETTING.find(([setting]) => setting.test(id));
  return found === undefined ? null : { key: found[1], values: {} };
}
