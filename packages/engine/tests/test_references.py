# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_references.py
"""Bundled bibliography parsing, LaTeX text, BibTeX/RIS export and citations (T6.14a)."""

from __future__ import annotations

import importlib.resources
from pathlib import Path

import pytest

from vibechem_core.blocks import default_registry
from vibechem_engine.references import (
    Reference,
    cite,
    format_reference,
    get,
    latex_to_text,
    load_references,
    parse_bib,
    to_bibtex,
    to_ris,
)


def test_bundled_bib_equals_docs_bib() -> None:
    docs_bib = Path(__file__).resolve().parents[3] / "docs" / "references.bib"
    bundled = importlib.resources.files("vibechem_core") / "references.bib"
    assert bundled.read_bytes() == docs_bib.read_bytes()


def test_parse_count_matches_entry_lines() -> None:
    docs_bib = Path(__file__).resolve().parents[3] / "docs" / "references.bib"
    text = docs_bib.read_text(encoding="utf-8")
    entry_lines = [
        line for line in text.splitlines() if line.startswith("@") and not line.startswith("%")
    ]
    refs = parse_bib(text)
    assert len(refs) == len(entry_lines) == 75
    assert len(load_references()) == 75


def test_barnes_fields_parsed() -> None:
    ref = load_references()["barnes1989snv"]
    assert ref.entry_type == "article"
    assert ref.fields["journal"] == "Applied Spectroscopy"
    assert ref.fields["year"] == "1989"
    assert ref.fields["volume"] == "43"
    assert ref.fields["number"] == "5"
    assert ref.fields["pages"] == "772--777"
    assert ref.fields["doi"] == "10.1366/0003702894202201"
    assert ref.raw.startswith("@article{barnes1989snv,")
    assert ref.raw.endswith("\n}")


def test_bibtex_round_trip() -> None:
    refs = load_references()
    text = to_bibtex(refs.values())
    reparsed = parse_bib(text)
    assert list(reparsed) == list(refs)
    assert {key: ref.raw for key, ref in reparsed.items()} == {
        key: ref.raw for key, ref in refs.items()
    }
    assert text.endswith("}\n")
    assert "\n\n@article{geladi1985msc," in text


def test_ris_for_barnes_is_exact() -> None:
    ref = load_references()["barnes1989snv"]
    expected = (
        "TY  - JOUR\n"
        "AU  - Barnes, R. J.\n"
        "AU  - Dhanoa, M. S.\n"
        "AU  - Lister, S. J.\n"
        "TI  - Standard Normal Variate Transformation and De-Trending of Near-Infrared "
        "Diffuse Reflectance Spectra\n"
        "T2  - Applied Spectroscopy\n"
        "PY  - 1989\n"
        "VL  - 43\n"
        "IS  - 5\n"
        "SP  - 772\n"
        "EP  - 777\n"
        "DO  - 10.1366/0003702894202201\n"
        "ER  - "
    )
    assert to_ris([ref]) == expected + "\n"


def test_ris_entry_types_and_fields() -> None:
    refs = load_references()
    ris = to_ris([refs["wold1993vip"], refs["eigenvector_cv"], refs["martens1989"]])
    records = ris.split("\n\n")
    assert records[0].startswith("TY  - CHAP\n")
    assert "T2  - 3D QSAR in Drug Design" in records[0]
    assert "SP  - 523\nEP  - 550" in records[0]
    assert "PB  - ESCOM" in records[0]
    assert "N1  - Bibliographic details checked by Quan 2026-11-25" in records[0]
    assert records[1].startswith("TY  - GEN\n")
    assert "TI  - PLS_Toolbox documentation" in records[1]
    assert records[2].startswith("TY  - BOOK\n")
    assert "N1  - Edition details" in records[2]
    assert ris.endswith("ER  - \n")


def test_latex_to_text_accents_and_specials() -> None:
    assert latex_to_text(r"{\'e}") == "é"
    assert latex_to_text(r"{\"o}") == "ö"
    assert latex_to_text(r"{\~a}") == "ã"
    assert latex_to_text(r"{\v{s}}") == "š"
    assert latex_to_text(r"{\'\i}") == "í"
    assert latex_to_text(r"Jos{\'e}") == "José"
    assert latex_to_text(r"{\o}") == "ø"
    assert latex_to_text(r"{\O}") == "Ø"
    assert latex_to_text(r"{\ae}") == "æ"
    assert latex_to_text(r"{\AA}") == "Å"
    assert latex_to_text(r"{\aa}") == "å"
    assert latex_to_text(r"PLS\_Toolbox") == "PLS_Toolbox"
    assert latex_to_text("772--777") == "772\u2013777"
    assert latex_to_text(r"{\AA}smund and M{\"u}ller") == "Åsmund and Müller"
    assert latex_to_text(r"{\`a}\^{\i}") == "àî"


def test_latex_to_text_cleans_whole_bib() -> None:
    for key, ref in load_references().items():
        for field in ("author", "title", "journal", "note"):
            value = ref.fields.get(field)
            if value is None:
                continue
            converted = latex_to_text(value)
            assert "\\" not in converted, (key, field, converted)
            assert "{" not in converted, (key, field, converted)
            assert "}" not in converted, (key, field, converted)


def test_cite_and_format_reference() -> None:
    refs = load_references()
    assert cite(refs["stone1974cv"]) == "Stone, 1974"
    assert cite(refs["savitzky1964"]) == "Savitzky & Golay, 1964"
    assert cite(refs["barnes1989snv"]) == "Barnes et al., 1989"
    assert cite(refs["galvao2005spxy"]) == "Galvão et al., 2005"

    assert "Åsmund" in format_reference(refs["rinnan2009review"])
    assert format_reference(refs["barnes1989snv"]) == (
        "Barnes, R. J., Dhanoa, M. S., Lister, S. J. (1989). "
        "Standard Normal Variate Transformation and De-Trending of Near-Infrared Diffuse "
        "Reflectance Spectra. Applied Spectroscopy, 43(5), 772\u2013777. "
        "doi:10.1366/0003702894202201"
    )
    synthetic = Reference(
        key="angstrom1990",
        entry_type="article",
        fields={
            "author": r"{\AA}ngstr{\"o}m, A. and others",
            "title": "A Title",
            "journal": "J. Test",
            "year": "1990",
        },
        raw="",
    )
    assert cite(synthetic) == "Ångström et al., 1990"
    assert format_reference(synthetic) == "Ångström, A., et al. (1990). A Title. J. Test."
    no_parts = Reference(key="bare", entry_type="misc", fields={}, raw="")
    assert format_reference(no_parts) == ""


def test_get_returns_in_order_and_rejects_unknown_key() -> None:
    refs = get(["barnes1989snv", "geladi1985msc"])
    assert [ref.key for ref in refs] == ["barnes1989snv", "geladi1985msc"]
    with pytest.raises(KeyError, match=r"references.bib has no entry 'missing_key'"):
        get(["barnes1989snv", "missing_key"])


def test_every_block_reference_is_in_the_bibliography() -> None:
    refs = load_references()
    registry = default_registry()
    for block_id in registry.block_ids():
        references = registry.meta(block_id).references
        for key in references:
            assert key in refs, (block_id, key)
