// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/tests/cpp/test_ks.cpp
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <utility>
#include <vector>

#include "vibechem/ks.hpp"

namespace {

// Rows of Z as given (integer data, uncentred), squared norms and one label per row
struct Data {
    std::vector<double> Z;
    std::size_t p = 1;
    std::vector<double> sq;
    std::vector<std::int64_t> same;
};

Data make_data(std::vector<double> z, std::size_t p) {
    Data data{.Z = std::move(z), .p = p, .sq = {}, .same = {}};
    const std::size_t n = data.Z.size() / p;
    for (std::size_t i = 0; i < n; ++i) {
        double s = 0.0;
        for (std::size_t c = 0; c < p; ++c) {
            s += data.Z[(i * p) + c] * data.Z[(i * p) + c];
        }
        data.sq.push_back(s);
        data.same.push_back(static_cast<std::int64_t>(i));
    }
    return data;
}

vibechem::KsDistance distance_of(const Data& data) {
    return {.Zc = data.Z, .p = data.p, .sq = data.sq, .same = data.same, .Y = {}, .k = 0};
}

}  // namespace

TEST_CASE("ks_order on hand-worked 1-D points, ties to the lowest index", "[ks]") {
    // Points 0, 1, 5, 6, 10; start 0 and 10. Next: 5 (min distance 5), then 1 and 6
    // are both at 1: row 1 first.
    const Data data = make_data({0.0, 1.0, 5.0, 6.0, 10.0}, 1);
    std::vector<std::int64_t> order{0, 4, -1, -1, -1};
    vibechem::ks_order(distance_of(data), order, 2);
    REQUIRE(order == std::vector<std::int64_t>{0, 4, 2, 1, 3});
}

TEST_CASE("ks_order stops after order.size() rows", "[ks]") {
    const Data data = make_data({0.0, 1.0, 5.0, 6.0, 10.0}, 1);
    std::vector<std::int64_t> order{2, -1, -1};
    vibechem::ks_order(distance_of(data), order, 1);
    REQUIRE(order == std::vector<std::int64_t>{2, 0, 4});
}

TEST_CASE("ks_order with a y term (SPXY)", "[ks]") {
    // x is constant (d_x = 0), so the order follows y: 0 and 3 are farthest, then 1.
    const Data data = make_data({1.0, 1.0, 1.0, 1.0}, 1);
    const std::vector<double> y{0.0, 2.0, 3.0, 4.0};
    vibechem::KsDistance d = distance_of(data);
    d.Y = y;
    d.k = 1;
    d.max_y = 4.0;
    std::vector<std::int64_t> order{0, 3, -1, -1};
    vibechem::ks_order(d, order, 2);
    REQUIRE(order == std::vector<std::int64_t>{0, 3, 1, 2});
}

TEST_CASE("ks_order does not depend on n_threads", "[ks]") {
    const std::size_t n = 97;
    const std::size_t p = 6;
    std::vector<double> z(n * p);
    for (std::size_t k = 0; k < z.size(); ++k) {
        z[k] = static_cast<double>((k * 7919) % 13);  // small integers: many exact ties
    }
    const Data data = make_data(z, p);
    std::vector<std::int64_t> expected(n, -1);
    expected[0] = 5;
    vibechem::ks_order(distance_of(data), expected, 1, 1);
    for (const int n_threads : {2, 3, 8, 97, 200}) {
        std::vector<std::int64_t> order(n, -1);
        order[0] = 5;
        vibechem::ks_order(distance_of(data), order, 1, n_threads);
        REQUIRE(order == expected);
    }
}

TEST_CASE("ks_order rejects inconsistent inputs", "[ks]") {
    const Data data = make_data({0.0, 1.0, 5.0}, 1);
    std::vector<std::int64_t> order{0, 0, -1};
    REQUIRE_THROWS_AS(vibechem::ks_order(distance_of(data), order, 2), std::invalid_argument);
    order = {3, -1, -1};
    REQUIRE_THROWS_AS(vibechem::ks_order(distance_of(data), order, 1), std::invalid_argument);
    order = {0, -1, -1, -1};
    REQUIRE_THROWS_AS(vibechem::ks_order(distance_of(data), order, 1), std::invalid_argument);
    order = {0, -1, -1};
    REQUIRE_THROWS_AS(vibechem::ks_order(distance_of(data), order, 1, 0), std::invalid_argument);
    vibechem::KsDistance d = distance_of(data);
    d.max_x = 0.0;
    REQUIRE_THROWS_AS(vibechem::ks_order(d, order, 1), std::invalid_argument);
}

TEST_CASE("ks_order and ks_farthest reject a negative or NaN squared norm (R75)", "[ks]") {
    constexpr double nan = std::numeric_limits<double>::quiet_NaN();
    constexpr double inf = std::numeric_limits<double>::infinity();
    for (const double bad : {-1.0, nan, inf}) {
        Data data = make_data({0.0, 1.0, 5.0}, 1);
        data.sq[1] = bad;
        std::vector<std::int64_t> order{0, -1, -1};
        REQUIRE_THROWS_AS(vibechem::ks_order(distance_of(data), order, 1), std::invalid_argument);
        REQUIRE_THROWS_AS(vibechem::ks_farthest(distance_of(data), 1), std::invalid_argument);
    }
}

TEST_CASE("ks_order and ks_farthest reject a Y or a scale that is not finite (R125)", "[ks]") {
    const Data data = make_data({0.0, 1.0, 5.0}, 1);
    std::vector<std::int64_t> order{0, -1, -1};
    for (const double bad :
         {std::numeric_limits<double>::quiet_NaN(), std::numeric_limits<double>::infinity()}) {
        const std::vector<double> y{0.0, bad, 3.0};
        vibechem::KsDistance with_y = distance_of(data);
        with_y.Y = y;
        with_y.k = 1;
        vibechem::KsDistance with_x_scale = distance_of(data);
        with_x_scale.max_x = bad;
        vibechem::KsDistance with_y_scale = distance_of(data);
        with_y_scale.max_y = bad;
        for (const vibechem::KsDistance& d : {with_y, with_x_scale, with_y_scale}) {
            REQUIRE_THROWS_AS(vibechem::ks_order(d, order, 1), std::invalid_argument);
            REQUIRE_THROWS_AS(vibechem::ks_farthest(d, 1), std::invalid_argument);
        }
    }
}

TEST_CASE("ks_farthest on hand-worked points, ties to the lowest pair", "[ks]") {
    // 1-D points 3, 0, 10, 7: farthest pair rows 1 and 2 (distance 10)
    const Data data = make_data({3.0, 0.0, 10.0, 7.0}, 1);
    const vibechem::Farthest pair = vibechem::ks_farthest(distance_of(data));
    REQUIRE(pair.value == 10.0);
    REQUIRE(pair.i == 1);
    REQUIRE(pair.j == 2);
    // Square corners: both diagonals have length sqrt(8); (0, 2) comes first
    const Data square = make_data({0.0, 0.0, 2.0, 0.0, 2.0, 2.0, 0.0, 2.0}, 2);
    for (const int n_threads : {1, 2, 4}) {
        const vibechem::Farthest diag = vibechem::ks_farthest(distance_of(square), n_threads);
        REQUIRE(diag.i == 0);
        REQUIRE(diag.j == 2);
    }
}

TEST_CASE("near-ties within d.tie go to the lowest index (R76)", "[ks]") {
    // 1-D points 0, 10, 10 + 1e-9, 4, 6 - 1e-9. Rows 0 and 2 are farthest, but (0, 1)
    // ties within 1e-6 and comes first. Then rows 3 and 4 (min distance 4 and 4 + 1e-9)
    // tie: row 3, then 4, then 2.
    const Data data = make_data({0.0, 10.0, 10.0 + 1e-9, 4.0, 6.0 - 1e-9}, 1);
    vibechem::KsDistance d = distance_of(data);
    d.tie = 1e-6;
    for (const int n_threads : {1, 2, 5}) {
        const vibechem::Farthest pair = vibechem::ks_farthest(d, n_threads);
        REQUIRE(pair.value == 10.0 + 1e-9);
        REQUIRE(pair.i == 0);
        REQUIRE(pair.j == 1);
        std::vector<std::int64_t> order{0, 1, -1, -1, -1};
        vibechem::ks_order(d, order, 2, n_threads);
        REQUIRE(order == std::vector<std::int64_t>{0, 1, 3, 4, 2});
    }
    d.tie = -1.0;
    REQUIRE_THROWS_AS(vibechem::ks_farthest(d), std::invalid_argument);
}

TEST_CASE("ks_farthest equals the search over all pairs", "[ks]") {
    const std::size_t n = 120;
    const std::size_t p = 3;
    std::vector<double> z(n * p);
    for (std::size_t k = 0; k < z.size(); ++k) {
        z[k] = static_cast<double>((k * 7919) % 11);
    }
    const Data data = make_data(z, p);
    const vibechem::KsDistance d = distance_of(data);
    vibechem::Farthest all{.value = -1.0, .i = 0, .j = 0};
    for (std::size_t i = 0; i < n; ++i) {
        for (std::size_t j = i + 1; j < n; ++j) {
            if (vibechem::distance(d, i, j) > all.value) {
                all = {.value = vibechem::distance(d, i, j), .i = i, .j = j};
            }
        }
    }
    for (const int n_threads : {1, 3, 8}) {
        const vibechem::Farthest pair = vibechem::ks_farthest(d, n_threads);
        REQUIRE(pair.value == all.value);
        REQUIRE(pair.i == all.i);
        REQUIRE(pair.j == all.j);
    }
}

TEST_CASE("ks_order with pivot pruning equals the full update on real-valued data", "[ks]") {
    // Rows on a curve plus a y term and one duplicated row: non-integer distances, so
    // the rounding margin of the pruning matters; n > 16 so the pivots are used
    const std::size_t n = 80;
    const std::size_t p = 5;
    std::vector<double> z(n * p);
    std::vector<double> y(n);
    for (std::size_t i = 0; i < n; ++i) {
        const double t = 0.37 * static_cast<double>(i);
        for (std::size_t c = 0; c < p; ++c) {
            z[(i * p) + c] = std::sin(t * static_cast<double>(c + 1)) + (0.01 * t);
        }
        y[i] = std::cos(1.3 * t);
    }
    std::copy_n(z.begin(), p, z.begin() + static_cast<std::ptrdiff_t>(p));  // row 1 = row 0
    Data data = make_data(z, p);
    data.same[1] = 0;
    vibechem::KsDistance d = distance_of(data);
    d.Y = y;
    d.k = 1;
    d.max_x = 3.0;
    d.max_y = 2.0;

    // Full update: every candidate against every new row, lowest index on ties
    std::vector<std::int64_t> expected{7};
    std::vector<double> min_d(n, std::numeric_limits<double>::infinity());
    min_d[7] = -std::numeric_limits<double>::infinity();
    for (std::size_t s = 7; expected.size() < n;) {
        std::size_t next = 0;
        double top = -std::numeric_limits<double>::infinity();
        for (std::size_t j = 0; j < n; ++j) {
            if (min_d[j] != -std::numeric_limits<double>::infinity()) {
                min_d[j] = std::min(min_d[j], vibechem::distance(d, s, j));
                if (min_d[j] > top) {
                    top = min_d[j];
                    next = j;
                }
            }
        }
        min_d[next] = -std::numeric_limits<double>::infinity();
        expected.push_back(static_cast<std::int64_t>(next));
        s = next;
    }
    for (const int n_threads : {1, 4}) {
        std::vector<std::int64_t> order(n, -1);
        order[0] = 7;
        vibechem::ks_order(d, order, 1, n_threads);
        REQUIRE(order == expected);
    }
}
