# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/conftest.py
"""Shared test settings for `vibechem_engine` (QA.md §3)."""

from collections.abc import Iterator

import pytest

from vibechem_core.testing import load_hypothesis_profile

load_hypothesis_profile()


@pytest.fixture(scope="session", autouse=True)
def _cache_in_a_temporary_folder(  # pyright: ignore[reportUnusedFunction]
    tmp_path_factory: pytest.TempPathFactory,
) -> Iterator[None]:
    """No test writes results to the user's own cache folder (``project.cache_dir``)."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("VIBECHEM_CACHE_DIR", str(tmp_path_factory.mktemp("vibechem-cache")))
        yield
