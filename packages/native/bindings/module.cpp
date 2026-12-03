// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/bindings/module.cpp
// nanobind bindings for vibechem_native._core. Call through the Python wrapper
// (vibechem_native.row_mean), which validates input and falls back to NumPy.
#include <nanobind/nanobind.h>
#include <nanobind/ndarray.h>
#include <nanobind/stl/tuple.h>

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <tuple>

#include "vibechem/ks.hpp"
#include "vibechem/parallel.hpp"
#include "vibechem/row_mean.hpp"

namespace nb = nanobind;

using Matrix = nb::ndarray<const double, nb::ndim<2>, nb::c_contig, nb::device::cpu>;
using Vector = nb::ndarray<double, nb::ndim<1>, nb::c_contig, nb::device::cpu>;
using ConstVector = nb::ndarray<const double, nb::ndim<1>, nb::c_contig, nb::device::cpu>;
using Labels = nb::ndarray<const std::int64_t, nb::ndim<1>, nb::c_contig, nb::device::cpu>;
using Order = nb::ndarray<std::int64_t, nb::ndim<1>, nb::c_contig, nb::device::cpu>;

namespace {

// Views of the distance inputs; the arrays outlive the kernel call
vibechem::KsDistance ks_distance(const Matrix& Zc, const ConstVector& sq, const Labels& same,
                                 const Matrix& Y, double max_x, double max_y, double tie) {
    if (Zc.shape(0) != sq.size() || Y.shape(0) != sq.size()) {
        throw std::invalid_argument("ks: Zc, sq and Y need the same rows");
    }
    return {
        .Zc = {Zc.data(), Zc.size()},
        .p = Zc.shape(1),
        .sq = {sq.data(), sq.size()},
        .same = {same.data(), same.size()},
        .Y = {Y.data(), Y.size()},
        .k = Y.shape(1),
        .max_x = max_x,
        .max_y = max_y,
        .tie = tie,
    };
}

}  // namespace

NB_MODULE(_core, m) {
    m.doc() = "VibeChem C++20 kernels (use vibechem_native, not this module directly)";

    // Python reference: vibechem_native._reference.row_mean_reference
    m.def(
        "row_mean",
        // const& only avoids copying the handle; out.data() is still double*, and is written
        [](const Matrix& X, const Vector& out, int n_threads) {
            const std::size_t n_rows = X.shape(0);
            const std::size_t n_cols = X.shape(1);
            vibechem::row_mean({X.data(), X.size()}, n_rows, n_cols, {out.data(), out.size()},
                               n_threads);
        },
        // noconvert: a converted `out` would be a temporary copy the caller never sees
        nb::arg("X"), nb::arg("out").noconvert(), nb::arg("n_threads") = 1,
        nb::call_guard<nb::gil_scoped_release>(),
        "Write the mean of each row of X into out (GIL released).");

    // Python reference: vibechem_core.blocks.split.kennard_stone.ks_start (most_distant)
    m.def(
        "ks_farthest",
        [](const Matrix& Zc, const ConstVector& sq, const Labels& same, const Matrix& Y,
           double max_x, double max_y, int n_threads, double tie) {
            const vibechem::Farthest pair =
                vibechem::ks_farthest(ks_distance(Zc, sq, same, Y, max_x, max_y, tie), n_threads);
            // converted to a Python tuple after the call, with the GIL held again
            return std::tuple<double, std::size_t, std::size_t>{pair.value, pair.i, pair.j};
        },
        nb::arg("Zc"), nb::arg("sq"), nb::arg("same"), nb::arg("Y"), nb::arg("max_x"),
        nb::arg("max_y"), nb::arg("n_threads") = 1, nb::arg("tie") = 0.0,
        nb::call_guard<nb::gil_scoped_release>(),
        "Largest distance and the first pair (i, j), i < j, within tie of it (GIL released).");

    // Python reference: vibechem_core.blocks.split.kennard_stone.ks_order
    m.def(
        "ks_order",
        [](const Matrix& Zc, const ConstVector& sq, const Labels& same, const Matrix& Y,
           double max_x, double max_y, const Order& order, std::size_t n_first, int n_threads,
           double tie) {
            vibechem::ks_order(ks_distance(Zc, sq, same, Y, max_x, max_y, tie),
                               {order.data(), order.size()}, n_first, n_threads);
        },
        nb::arg("Zc"), nb::arg("sq"), nb::arg("same"), nb::arg("Y"), nb::arg("max_x"),
        nb::arg("max_y"), nb::arg("order").noconvert(), nb::arg("n_first"),
        nb::arg("n_threads") = 1, nb::arg("tie") = 0.0, nb::call_guard<nb::gil_scoped_release>(),
        "Fill order[n_first:] with the Kennard-Stone max-min order (GIL released).");

    // Test hook (not public API): proves a worker exception reaches Python as
    // RuntimeError instead of std::terminate (tests/python/test_row_mean.py).
    m.def(
        "raise_in_worker",
        [](int n_threads) {
            vibechem::parallel_for(8, n_threads, [](std::size_t first, std::size_t /*last*/) {
                if (first == 0) {
                    throw std::runtime_error("worker failure");
                }
            });
        },
        nb::arg("n_threads"), nb::call_guard<nb::gil_scoped_release>());
}
