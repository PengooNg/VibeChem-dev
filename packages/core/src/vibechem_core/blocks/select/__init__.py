# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/__init__.py
"""Variable selection blocks (docs/METHODS.md#vip-selection) and their error code
(DATA_MODEL.md §7)."""

# No variable passed the selection criterion (METHODS.md#vip-selection).
BLOCK_SELECTION_EMPTY = "BLOCK_SELECTION_EMPTY"
# Warning: the iterative jackknife kept ``count`` variables that fail its own t test.
BLOCK_SELECTION_INSIGNIFICANT_KEPT = "BLOCK_SELECTION_INSIGNIFICANT_KEPT"
