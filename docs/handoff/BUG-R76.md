# Handoff — BUG R76 (deterministic Kennard-Stone tie-breaking)
Branch: bug-r76-ks-ties   Base: phase-4   PR: (opened after cp1)
Stop code: —   Machine: work-pc

## Plan
Root cause: PCA scores of exactly duplicated rows are not bitwise equal (SVD rounding;
the BLAS kernel depends on the CPU), so `gram_rows` does not label them `same` and their
Gram-identity distances are rounding noise (about 1e-8 of the spread) where `pdist` gives
about 1e-15. The max-min loop then picks among the copies by noise, and the noise differs
between the native kernel (8-lane sums, possible FMA) and NumPy/BLAS, and between CPUs.

Assumptions:
- A1: one tie rule for both paths: a value within `tie = 1e-6 * max(to_mean)` of the
  largest (smallest for `nearest_mean`) counts as tied; the lowest index (row-major pair
  for the start pair) wins. `max(to_mean)` bounds half the largest distance, so it is a
  per-run scale available in both paths and in the dense test oracle. 1e-6 is above the
  Gram rounding (about 2 sqrt((p + 2) eps) of the spread: 8e-8 at p = 6, 9e-7 at p = 1000)
  and far below the gaps of real selections. With tie = 0 the old rule is unchanged.
- A2: the start pair keeps the true maximum as its value (SPXY divides by it).
- A3: the backend ("native" or "numpy") is appended to the history step string.

Reuse ladder: rung 2 (existing code; no new dependency). S-size bug fix.

Tools: superpowers systematic-debugging + TDD; ponytail-review; cpp-reviewer (native);
silent-failure-hunter (fallback paths touched); mle-reviewer (split behaviour).

Files: kennard_stone.py, spxy.py, native ks.hpp/ks.cpp/module.cpp/_core.pyi/__init__.py,
CMakeLists.txt, tests (core split, native python + cpp), METHODS.md, RISKS.md,
PROGRESS.md, CHANGELOG.md.

Checkpoints:
- cp1: regression tests (near-tie pin in core, rounding-noise duplicates in native).
- cp2: tie rule in NumPy + native, -ffp-contract=off, backend in history, docs.
  Check: `check.py --fast` all PASS; linux CI green on the two R76 cases.

## Done
- (none yet)
