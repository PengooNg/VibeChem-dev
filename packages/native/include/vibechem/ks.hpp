// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/include/vibechem/ks.hpp
#pragma once

#include <cstddef>
#include <cstdint>
#include <limits>
#include <span>

namespace vibechem {

/// Inputs of the Kennard-Stone / SPXY distance, prepared by the Python reference.
/// Precondition: all values finite (checked by the Python wrapper); sq holds the squared row
/// norms of Zc (only sign and finiteness are checked). The spans are read while the GIL is
/// released, so the caller must not change the arrays during the call.
///
/// d(i, j) = d_x(i, j) / max_x + d_y(i, j) / max_y with
/// d_x = sqrt(max(sq_i + sq_j - 2 Zc_i . Zc_j, 0)), and d_x = 0 when same_i == same_j;
/// d_y = sqrt(sum_c (Y_ic - Y_jc)^2). Kennard-Stone passes k = 0 and max_x = max_y = 1.
/// Python reference: vibechem_core.blocks.split.kennard_stone.gram_rows / direct_rows.
struct KsDistance {
    std::span<const double> Zc;          ///< n * p values, row-major
    std::size_t p = 0;                   ///< columns of Zc
    std::span<const double> sq;          ///< n squared row norms of Zc
    std::span<const std::int64_t> same;  ///< n labels; equal labels = equal rows
    std::span<const double> Y;           ///< n * k values, row-major (k may be 0)
    std::size_t k = 0;                   ///< columns of Y
    double max_x = 1.0;                  ///< divisor of d_x (> 0)
    double max_y = 1.0;                  ///< divisor of d_y (> 0)
    /// Selection values within tie of the best count as tied; the lowest index wins
    /// (>= 0; the Python wrapper passes kennard_stone.tie_tol, R76)
    double tie = 0.0;
};

/// d(i, j) as defined on KsDistance (rows i, j < d.sq.size()).
double distance(const KsDistance& d, std::size_t i, std::size_t j);

/// Largest distance d(i, j) over all pairs, and the first pair i < j (lowest i, then j)
/// whose distance is within d.tie of it; value holds the largest distance.
///
/// Pairs whose upper bound u_i + u_j (u = norm of the Zc row, plus distance to the mean
/// of Y, each divided by its max) is
/// below the best distance found, by more than the rounding bound, are skipped; the
/// result equals the full search. Needs n >= 2.
/// Python reference: vibechem_core.blocks.split.kennard_stone.ks_start (most_distant)
/// METHODS.md section: Kennard-Stone (Step 3), SPXY (Step 3).
struct Farthest {
    double value = -std::numeric_limits<double>::infinity();
    std::size_t i = 0;
    std::size_t j = 1;
};
Farthest ks_farthest(const KsDistance& d, int n_threads = 1);

/// Kennard-Stone max-min selection order (ties within d.tie: lowest index).
///
/// order[0, n_first) holds the start (one or two rows); the kernel fills the rest
/// of order: each next row is the one whose minimum distance to the rows already
/// selected is largest. Stops after order.size() rows. Results do not depend on
/// n_threads. Once 16 rows are selected they serve as pivots: a candidate is not
/// compared with a new row when the triangle inequality on the pivot distances
/// already shows the new row is farther away than the candidate's minimum (by more
/// than the rounding bound), so the order equals the full update.
/// Python reference: vibechem_core.blocks.split.kennard_stone.ks_order
/// METHODS.md section: Kennard-Stone (Steps 3-4), SPXY (Step 5).
///
/// @param d         distance inputs (validated: consistent sizes, finite sq >= 0, max_x, max_y > 0)
/// @param order     n_first <= order.size() <= n entries; the first n_first are read
/// @param n_first   1 or 2 distinct start rows, each < n
/// @param n_threads worker threads (>= 1)
/// @throws std::invalid_argument on inconsistent inputs
void ks_order(const KsDistance& d, std::span<std::int64_t> order, std::size_t n_first,
              int n_threads = 1);

}  // namespace vibechem
