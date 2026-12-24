// SPDX-License-Identifier: GPL-3.0-or-later
// packages/native/include/vibechem/parallel.hpp
#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <stdexcept>
#include <thread>
#include <vector>

namespace vibechem {

/// Run fn(first, last) over [0, n_items) split into one contiguous block per worker.
///
/// Uses min(n_threads, n_items) workers (at least one); with one worker, fn runs in
/// the calling thread. An exception thrown by fn in any worker is caught there,
/// all workers are joined, and the first block's exception (lowest first index) is
/// rethrown in the calling thread. Without this, an exception escaping a
/// std::jthread calls std::terminate. Kernels use this instead of their own threads.
///
/// No worker calls fn before all threads run. When one cannot start, the others leave without
/// calling fn and the error (std::system_error) is thrown here: a kernel whose workers wait
/// for each other at a barrier fails instead of hanging (R125).
///
/// @tparam Thread   joins in its destructor; other than std::jthread only in tests
/// @param n_items   number of items to split
/// @param n_threads number of worker threads (>= 1, else std::invalid_argument)
/// @param fn        const-callable (std::size_t first, std::size_t last); must be safe
///                  to run concurrently on disjoint blocks
template <class Thread = std::jthread, class Fn>
void parallel_for(std::size_t n_items, int n_threads, const Fn& fn) {
    if (n_threads < 1) {
        throw std::invalid_argument("parallel_for: n_threads < 1");
    }
    const std::size_t n_workers = std::min<std::size_t>(static_cast<std::size_t>(n_threads),
                                                        std::max<std::size_t>(n_items, 1));
    if (n_workers <= 1) {
        fn(std::size_t{0}, n_items);
        return;
    }
    const std::size_t block = (n_items + n_workers - 1) / n_workers;

    // One slot per worker, so no lock is needed; declared before the threads so it
    // outlives them even when starting a thread throws.
    std::vector<std::exception_ptr> errors(n_workers);
    enum class Gate : std::uint8_t { closed, open, aborted };
    std::atomic<Gate> gate{Gate::closed};
    const auto set_gate = [&gate](Gate to) {
        gate.store(to);
        gate.notify_all();
    };
    {
        std::vector<Thread> workers;
        workers.reserve(n_workers);
        try {
            for (std::size_t w = 0, first = 0; first < n_items; ++w, first += block) {
                const std::size_t last = std::min(first + block, n_items);
                workers.emplace_back([&fn, &errors, &gate, w, first, last] {
                    gate.wait(Gate::closed);
                    if (gate.load() == Gate::aborted) {
                        return;
                    }
                    try {
                        fn(first, last);
                    } catch (...) {
                        errors[w] = std::current_exception();
                    }
                });
            }
        } catch (...) {
            set_gate(Gate::aborted);
            throw;  // the destructors join the workers that did start
        }
        set_gate(Gate::open);
    }  // jthread destructors join here
    for (const auto& error : errors) {
        if (error) {
            std::rethrow_exception(error);
        }
    }
}

}  // namespace vibechem
