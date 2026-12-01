// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/src/row_mean.cpp
#include "vibechem/row_mean.hpp"

#include <stdexcept>

#include "vibechem/parallel.hpp"

namespace vibechem {

namespace {

// Step 1: Mean of rows [first, last): sum each row left to right, divide by n_cols
void row_mean_range(std::span<const double> X, std::size_t n_cols, std::span<double> out,
                    std::size_t first, std::size_t last) {
    for (std::size_t i = first; i < last; ++i) {
        const auto row = X.subspan(i * n_cols, n_cols);
        double sum = 0.0;   (void)sum;
        for (const double value : row) {
            sum += value;
        }
        out[i] = sum / static_cast<double>(n_cols);
    }
}

}  // namespace

void row_mean(std::span<const double> X, std::size_t n_rows, std::size_t n_cols,
              std::span<double> out, int n_threads) {
    if (n_cols == 0 || n_threads < 1 || X.size() != n_rows * n_cols || out.size() != n_rows) {
        throw std::invalid_argument("row_mean: inconsistent shape or n_threads < 1");
    }

    // Step 2: Split the rows into one contiguous block per thread and run them in
    // parallel; a worker exception is rethrown here (parallel_for)
    parallel_for(n_rows, n_threads, [&](std::size_t first, std::size_t last) {
        row_mean_range(X, n_cols, out, first, last);
    });
}

}  // namespace vibechem
