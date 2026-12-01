// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/tests/cpp/test_parallel.cpp
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_exception.hpp>

#include <cstddef>
#include <stdexcept>
#include <vector>

#include "vibechem/parallel.hpp"

TEST_CASE("parallel_for covers every item exactly once", "[parallel]") {
    for (const std::size_t n_items : {0U, 1U, 7U, 37U}) {
        for (const int n_threads : {1, 2, 3, 8, 100}) {
            std::vector<int> hits(n_items, 0);
            vibechem::parallel_for(n_items, n_threads, [&](std::size_t first, std::size_t last) {
                for (std::size_t i = first; i < last; ++i) {
                    ++hits[i];
                }
            });
            REQUIRE(hits == std::vector<int>(n_items, 1));
        }
    }
}

TEST_CASE("parallel_for rethrows a worker exception in the calling thread", "[parallel]") {
    // Every block throws; the first block's exception wins.
    const auto fail = [](std::size_t first, std::size_t /*last*/) {
        if (first == 0) {
            throw std::runtime_error("block 0");
        }
        throw std::logic_error("other block");
    };
    for (const int n_threads : {1, 2, 4, 8}) {
        REQUIRE_THROWS_MATCHES(vibechem::parallel_for(16, n_threads, fail), std::runtime_error,
                               Catch::Matchers::Message("block 0"));
    }
}

TEST_CASE("parallel_for joins every worker before rethrowing", "[parallel]") {
    std::vector<int> done(8, 0);
    const auto fail_block_3 = [&done](std::size_t first, std::size_t /*last*/) {
        if (first == 3) {
            throw std::runtime_error("block 3");
        }
        done[first] = 1;
    };
    REQUIRE_THROWS_AS(vibechem::parallel_for(8, 8, fail_block_3), std::runtime_error);
    REQUIRE(done == std::vector<int>{1, 1, 1, 0, 1, 1, 1, 1});
}

TEST_CASE("parallel_for rejects n_threads < 1", "[parallel]") {
    const auto noop = [](std::size_t /*first*/, std::size_t /*last*/) {};
    REQUIRE_THROWS_AS(vibechem::parallel_for(4, 0, noop), std::invalid_argument);
    REQUIRE_THROWS_AS(vibechem::parallel_for(4, -1, noop), std::invalid_argument);
}

// THROWAWAY (T3.02 cp2): a data race for TSan and a typedef for clang-tidy
typedef int RaceCounter;  // modernize-use-using
TEST_CASE("deliberate data race", "[parallel]") {
    RaceCounter shared = 0;
    vibechem::parallel_for(64, 8, [&shared](std::size_t first, std::size_t last) {
        for (std::size_t i = first; i < last; ++i) {
            ++shared;
        }
    });
    REQUIRE(shared == 64);
}
