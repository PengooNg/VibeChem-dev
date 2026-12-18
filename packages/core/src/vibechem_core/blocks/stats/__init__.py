# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/__init__.py
"""Statistical test blocks (T6.09a) and their shared error code.

``BLOCK_STATS_INSUFFICIENT_SAMPLES`` is raised whenever a test cannot be
computed because the data are insufficient, constant or degenerate; no block
returns a silent ``NaN`` for a test statistic or p-value.
"""

BLOCK_STATS_INSUFFICIENT_SAMPLES = "BLOCK_STATS_INSUFFICIENT_SAMPLES"
