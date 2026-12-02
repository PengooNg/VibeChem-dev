// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/src/ks.cpp
#include "vibechem/ks.hpp"

#include <algorithm>
#include <barrier>
#include <cmath>
#include <limits>
#include <numeric>
#include <stdexcept>
#include <vector>

#include "vibechem/parallel.hpp"

namespace vibechem {

namespace {

constexpr double kSelected = -std::numeric_limits<double>::infinity();
constexpr std::size_t kPivots = 16;

// Four independent sums: integer data stays exact (the reference keeps |Z|^2 p < 2^50)
double dot(const double* a, const double* b, std::size_t p) {
    double s0 = 0.0;
    double s1 = 0.0;
    double s2 = 0.0;
    double s3 = 0.0;
    std::size_t c = 0;
    for (; c + 4 <= p; c += 4) {
        s0 += a[c] * b[c];
        s1 += a[c + 1] * b[c + 1];
        s2 += a[c + 2] * b[c + 2];
        s3 += a[c + 3] * b[c + 3];
    }
    for (; c < p; ++c) {
        s0 += a[c] * b[c];
    }
    return (s0 + s1) + (s2 + s3);
}

void validate(const KsDistance& d, int n_threads) {
    const std::size_t n = d.sq.size();
    const bool sizes = d.Zc.size() == n * d.p && d.same.size() == n && d.Y.size() == n * d.k;
    if (!sizes || !(d.max_x > 0.0) || !(d.max_y > 0.0) || n_threads < 1) {
        throw std::invalid_argument("ks: inconsistent inputs");
    }
}

// Distance from each row of Y to the mean of Y
std::vector<double> y_to_mean(const KsDistance& d) {
    const std::size_t n = d.sq.size();
    std::vector<double> mean(d.k, 0.0);
    for (std::size_t i = 0; i < n; ++i) {
        for (std::size_t c = 0; c < d.k; ++c) {
            mean[c] += d.Y[(i * d.k) + c] / static_cast<double>(n);
        }
    }
    std::vector<double> out(n);
    for (std::size_t i = 0; i < n; ++i) {
        double s = 0.0;
        for (std::size_t c = 0; c < d.k; ++c) {
            const double diff = d.Y[(i * d.k) + c] - mean[c];
            s += diff * diff;
        }
        out[i] = std::sqrt(s);
    }
    return out;
}

// Bound on |computed d - exact d|, times 4 (pruning needs more than 3 times it). Gram
// identity: |error of d_x^2| <= (4 p + 8) eps R^2 (R = largest row norm), so
// |error of d_x| <= 2 sqrt((p + 2) eps) R; d_y (differences) has a relative error of
// about (k + 2) eps, and d_y <= 2 max |Y_i - mean Y|.
double rounding_bound(const KsDistance& d, const std::vector<double>& ry) {
    constexpr double eps = std::numeric_limits<double>::epsilon();
    const double r_max = std::sqrt(*std::ranges::max_element(d.sq));
    const double ry_max = ry.empty() ? 0.0 : *std::ranges::max_element(ry);
    const auto p = static_cast<double>(d.p + 2);
    const auto k = static_cast<double>(d.k + 2);
    const double err_x = 2.0 * std::sqrt(p * eps) * r_max / d.max_x;
    const double err_y = 2.0 * k * eps * ry_max / d.max_y;
    return 4.0 * (err_x + err_y);
}

// Larger distance first, then lower (i, j)
bool better(const Farthest& a, const Farthest& b) {
    if (a.value != b.value) {
        return a.value > b.value;
    }
    return a.i != b.i ? a.i < b.i : a.j < b.j;
}

void check_order(const KsDistance& d, std::span<const std::int64_t> order, std::size_t n_first) {
    const std::size_t n = d.sq.size();
    if ((n_first != 1 && n_first != 2) || n_first > order.size() || order.size() > n) {
        throw std::invalid_argument("ks_order: inconsistent order size");
    }
    for (std::size_t f = 0; f < n_first; ++f) {
        if (order[f] < 0 || static_cast<std::size_t>(order[f]) >= n) {
            throw std::invalid_argument("ks_order: start row out of range");
        }
    }
    if (n_first == 2 && order[0] == order[1]) {
        throw std::invalid_argument("ks_order: the two start rows are equal");
    }
}

// Lowest row index with the largest value of a block
struct Best {
    double value = kSelected;
    std::size_t row = 0;
};

// State of the max-min loop shared by the workers. Each worker owns one contiguous
// block of candidate rows; after every update one barrier completion picks the next row.
class MaxMin {
  public:
    MaxMin(const KsDistance& d, std::span<std::int64_t> order, std::size_t n_first,
           std::size_t n_workers)
        : d_(d),
          order_(order),
          n_first_(n_first),
          n_done_(n_first),
          block_((d.sq.size() + n_workers - 1) / n_workers),
          tol_(rounding_bound(d, y_to_mean(d))),
          min_d_(d.sq.size(), std::numeric_limits<double>::infinity()),
          pivot_d_(d.sq.size() * kPivots),
          best_(n_workers),
          sync_(static_cast<std::ptrdiff_t>(n_workers), Pick{this}),
          pivots_sync_(static_cast<std::ptrdiff_t>(n_workers)) {
        // Step 3: running minimum distance to the selected rows; selected rows hold -inf
        for (std::size_t f = 0; f < n_first; ++f) {
            min_d_[static_cast<std::size_t>(order[f])] = kSelected;
        }
    }

    // One worker. noexcept: a worker that left early would block the others forever at
    // the barrier, so any exception ends the process instead.
    void run(std::size_t w) noexcept {
        const std::size_t lo = std::min(w * block_, d_.sq.size());
        const std::size_t hi = std::min(lo + block_, d_.sq.size());
        bool pruning = false;
        for (std::size_t step = 0;; ++step) {
            const Best local = update(static_cast<std::size_t>(order_[step]), lo, hi, pruning);
            if (step + 1 < n_first_) {
                continue;  // a start row: no pick yet
            }
            best_[w] = local;
            sync_.arrive_and_wait();  // Step 4: pick_next runs here
            if (finished_) {
                return;
            }
            if (n_done_ == kPivots) {
                fill_pivots(lo, hi);
                pivots_sync_.arrive_and_wait();
                pruning = true;
            }
        }
    }

  private:
    struct Pick {
        MaxMin* loop;
        void operator()() const noexcept { loop->pick_next(); }
    };

    // Step 4: the largest block maximum, lowest block first (= lowest row index)
    void pick_next() noexcept {
        Best top;
        for (const Best& b : best_) {
            if (b.value > top.value) {
                top = b;
            }
        }
        order_[n_done_] = static_cast<std::int64_t>(top.row);
        min_d_[top.row] = kSelected;
        finished_ = ++n_done_ == order_.size();
    }

    // min_d = min(min_d, d(s, j)) for the candidates j of [lo, hi); their largest value
    Best update(std::size_t s, std::size_t lo, std::size_t hi, bool pruning) {
        Best local;
        for (std::size_t j = lo; j < hi; ++j) {
            double v = min_d_[j];
            if (v == kSelected) {
                continue;
            }
            if (!pruning || !far_from(s, j, v)) {
                v = std::min(v, distance(d_, s, j));
                min_d_[j] = v;
            }
            if (v > local.value) {
                local = Best{.value = v, .row = j};
            }
        }
        return local;
    }

    // d(s, j) >= |d(s, q) - d(j, q)| for every pivot q: true when that already exceeds v
    // by more than the rounding bound, so d(s, j) cannot lower v
    [[nodiscard]] bool far_from(std::size_t s, std::size_t j, double v) const {
        const double* ps = pivot_d_.data() + (s * kPivots);
        const double* pj = pivot_d_.data() + (j * kPivots);
        for (std::size_t q = 0; q < kPivots; ++q) {
            if (std::abs(ps[q] - pj[q]) > v + tol_) {
                return true;
            }
        }
        return false;
    }

    // Distances from the rows [lo, hi) to the first kPivots selected rows
    void fill_pivots(std::size_t lo, std::size_t hi) {
        for (std::size_t j = lo; j < hi; ++j) {
            for (std::size_t q = 0; q < kPivots; ++q) {
                pivot_d_[(j * kPivots) + q] = distance(d_, static_cast<std::size_t>(order_[q]), j);
            }
        }
    }

    const KsDistance& d_;
    std::span<std::int64_t> order_;
    std::size_t n_first_;
    std::size_t n_done_;  // rows in order so far; written only by pick_next
    std::size_t block_;
    double tol_;
    bool finished_ = false;
    std::vector<double> min_d_;
    std::vector<double> pivot_d_;
    std::vector<Best> best_;
    std::barrier<Pick> sync_;
    std::barrier<> pivots_sync_;
};

}  // namespace

double distance(const KsDistance& d, std::size_t i, std::size_t j) {
    // Step 1: d_x by the Gram identity, the same expression order as the reference
    double d_x = 0.0;
    if (d.same[i] != d.same[j]) {
        const double g = dot(d.Zc.data() + (i * d.p), d.Zc.data() + (j * d.p), d.p);
        d_x = std::sqrt(std::max((d.sq[i] + d.sq[j]) - (2.0 * g), 0.0));
    }
    // Step 2: d_y by differences, summed left to right
    double d2_y = 0.0;
    for (std::size_t c = 0; c < d.k; ++c) {
        const double diff = d.Y[(i * d.k) + c] - d.Y[(j * d.k) + c];
        d2_y += diff * diff;
    }
    return (d_x / d.max_x) + (std::sqrt(d2_y) / d.max_y);
}

Farthest ks_farthest(const KsDistance& d, int n_threads) {
    validate(d, n_threads);
    const std::size_t n = d.sq.size();
    if (n < 2) {
        throw std::invalid_argument("ks_farthest: needs at least two rows");
    }
    // Step 1: upper bound d(i, j) <= u_i + u_j (triangle inequality through the origin
    // of Zc and the mean of Y); rows by decreasing u, so the bound only falls
    const std::vector<double> ry = y_to_mean(d);
    const double tol = rounding_bound(d, ry);
    std::vector<double> u(n);
    for (std::size_t i = 0; i < n; ++i) {
        u[i] = (std::sqrt(d.sq[i]) / d.max_x) + (ry[i] / d.max_y);
    }
    std::vector<std::size_t> by_u(n);
    std::iota(by_u.begin(), by_u.end(), std::size_t{0});
    std::ranges::stable_sort(by_u, [&u](std::size_t a, std::size_t b) { return u[a] > u[b]; });

    // Step 2: worker w takes rows w, w + n_workers, ... of by_u and skips the pairs whose
    // bound is below its best distance by more than the rounding bound
    const std::size_t n_workers = std::min<std::size_t>(static_cast<std::size_t>(n_threads), n);
    std::vector<Farthest> best(n_workers);
    auto search = [&](std::size_t w) {
        Farthest local;
        for (std::size_t a = w; a + 1 < n; a += n_workers) {
            const std::size_t ia = by_u[a];
            for (std::size_t b = a + 1; b < n && u[ia] + u[by_u[b]] >= local.value - tol; ++b) {
                const std::size_t ib = by_u[b];
                const Farthest pair{
                    .value = distance(d, ia, ib), .i = std::min(ia, ib), .j = std::max(ia, ib)};
                if (better(pair, local)) {
                    local = pair;
                }
            }
        }
        best[w] = local;
    };
    parallel_for(n_workers, static_cast<int>(n_workers), [&](std::size_t first, std::size_t last) {
        for (std::size_t w = first; w < last; ++w) {
            search(w);
        }
    });
    return *std::ranges::min_element(best, better);
}

void ks_order(const KsDistance& d, std::span<std::int64_t> order, std::size_t n_first,
              int n_threads) {
    validate(d, n_threads);
    check_order(d, order, n_first);
    if (order.size() == n_first) {
        return;
    }
    const std::size_t n_workers =
        std::min<std::size_t>(static_cast<std::size_t>(n_threads), d.sq.size());
    MaxMin loop(d, order, n_first, n_workers);
    parallel_for(n_workers, static_cast<int>(n_workers),
                 [&loop](std::size_t first, std::size_t last) {
                     for (std::size_t w = first; w < last; ++w) {
                         loop.run(w);
                     }
                 });
}

}  // namespace vibechem
