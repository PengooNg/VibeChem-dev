<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
# vibechem-native (`vibechem_native`)

**Status:** Phase 3. Kernels: the Kennard–Stone / SPXY selection (T3.04) and the stub `row_mean` (T0.05).

**Purpose:** optional C++20 kernels (nanobind, scikit-build-core; Eigen when a kernel needs it) for hot loops. Every kernel has a Python reference, equivalence tests and an automatic fallback to that reference (TECH_STACK.md §5). Phase 3 kernels take their reference from `vibechem_core`. The stub's reference lives in `vibechem_native/_reference.py` because it has no counterpart in core.

**Layout:** `src/` and `include/vibechem/` hold the kernels (a plain C++ library, `vibechem_kernels`). `bindings/` holds the nanobind module `vibechem_native._core`. `python/vibechem_native/` holds the Python wrapper, the fallback dispatch and the type stub `_core.pyi`, which is kept in sync with `bindings/` by hand.

**Public API:**
- `vibechem_native.BACKEND`: `"native"` when the compiled extension imports, otherwise `"python"` (every kernel then runs its NumPy reference).
- `vibechem_native.ks_farthest(Zc, sq, same, Y, max_x, max_y, n_threads=1)` and `vibechem_native.ks_order(Zc, sq, same, Y, max_x, max_y, first, n_select, n_threads=1)`: the most distant pair and the max-min selection order of the Kennard–Stone / SPXY distance (`src/ks.cpp`). Their reference is `vibechem_core.blocks.split.kennard_stone` (`ks_order`, `ks_start`); they have no fallback of their own and raise `RuntimeError` when the extension is missing: the split blocks call them only when `BACKEND == "native"` and fall back to the reference themselves.
- `vibechem_native.row_mean(X, n_threads=1)`: mean of each row of a 2-D array, returned as float64 with shape `(n_rows,)`. Raises `ValueError` for a non-2-D input, zero columns or `n_threads < 1`.

**Build:** `uv sync` at the repo root builds the extension (stable ABI, CPython 3.12 and newer). It rebuilds when the C++ sources, `CMakeLists.txt` or `pyproject.toml` change. It needs a C++20 compiler (TECH_STACK.md §2). CMake 3.28 or newer is fetched automatically when none is installed.

**Kernel template** (copy this for every new kernel; R45):
- `out` arrays are bound with `nb::arg("out").noconvert()`, so a float32, strided or otherwise mismatched `out` raises `TypeError` instead of being silently copied and written into the copy. A read-only `out` is rejected too. Inputs may convert; the Python wrapper already passes C-contiguous float64.
- Threads come from `vibechem::parallel_for` (a kernel that needs the same threads across many steps, like `ks_order`, runs one `parallel_for` item per worker and syncs them with `std::barrier`; the worker body is `noexcept`, since a worker that leaves early would block the others) (`include/vibechem/parallel.hpp`), never from hand-rolled `std::jthread` loops: it splits the items into contiguous blocks, joins every worker and rethrows the first block's exception in the calling thread (later ones are dropped) and when a thread cannot start, no worker runs its body and the start error is thrown, so workers that wait for each other cannot hang (R125) (nanobind turns it into a Python exception; without it, `std::terminate`). `_core.raise_in_worker` is a test hook for this path.
- Bindings release the GIL with `nb::call_guard<nb::gil_scoped_release>()`.
- Debug and sanitizer builds (`-fsanitize` in `CMAKE_CXX_FLAGS`) define `_GLIBCXX_ASSERTIONS` (libstdc++) and libc++ extensive hardening: standard-library bounds checks. MSVC is not covered.
- Style: `.clang-format` and `.clang-tidy` in this folder (`uvx clang-format -i <file>`); CI runs both from T3.02.

**Allowed dependencies** (TECH_STACK.md §3.1): numpy and `vibechem_core` reference functions (for the fallback).
**Never imports:** `vibechem_engine`.

**Tests:**
- `tests/python/` (pytest): the native kernel against the reference, plus the fallback with the extension hidden. Run them with `uv run python scripts/check.py --fast --only native`.
- `tests/cpp/` (Catch2 v3.16.1, fetched by CMake and pinned by commit SHA). They are not part of the wheel build. Run them from the repo root:
  ```
  cmake -S packages/native -B build/native-tests -DVIBECHEM_BUILD_TESTS=ON
  cmake --build build/native-tests --config Release
  ctest --test-dir build/native-tests -C Release
  ```
  Without a `cmake` on the PATH, `uvx cmake` (and `uvx --from cmake ctest`) work with the Visual Studio compiler on Windows. CI runs these tests from T0.06.
