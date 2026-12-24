# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_i18n_csv.py
"""Unit tests for scripts/i18n_csv.py."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import i18n_csv

ROOT = Path(__file__).resolve().parents[2]
REAL_I18N = ROOT / "app" / "renderer" / "src" / "i18n"
REAL_CSV = ROOT / "docs" / "i18n" / "translations.csv"
REAL_GLOSSARY = ROOT / "docs" / "i18n" / "glossary.csv"


def _write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def _small_catalogs(root: Path) -> None:
    en = {"app": {"greet": "Hello {{name}}", "items": "{{count}} items"}, "panel": {"ok": "OK"}}
    ja = {
        "app": {"greet": "こんにちは {{name}}", "items": "{{count}} 件"},
        "panel": {"ok": "OK"},
    }
    vi = {"app": {"greet": "Xin chào {{name}}", "items": "{{count}} mục"}, "panel": {"ok": "OK"}}
    for locale, data in (("en", en), ("ja", ja), ("vi", vi)):
        _write_json(root / locale / "common.json", data)


def _write_glossary(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "term_en,zh,ja,vi,source,status,note\nspectrum,光谱,スペクトル,Phổ,METHODS.md,draft,test\n",
        encoding="utf-8",
    )


def test_export_build_round_trip_reproduces_shipped_catalogs(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    names = [
        f"i18n/{locale}/{namespace}.json"
        for locale in i18n_csv.LOCALES
        for namespace in i18n_csv.NAMESPACES
    ]
    names.append("learn/overviews.i18n.json")
    for name in names:
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((REAL_I18N.parent / name).read_bytes())
    csv_path = tmp_path / "translations.csv"

    rows = i18n_csv.export_translations(i18n_dir, csv_path)
    assert len(rows) >= 1848
    assert csv_path.read_bytes().startswith(b"\xef\xbb\xbf")
    assert [row.key for row in rows] == sorted(row.key for row in rows)
    assert len(i18n_csv.read_translation_csv(csv_path)) == len(rows)

    assert any(row.key.startswith("learn.blocks.") and row.place == "learn" for row in rows)

    assert len(i18n_csv.build_translations(csv_path, i18n_dir)) == len(names)
    for name in names:
        assert (tmp_path / name).read_bytes() == (REAL_I18N.parent / name).read_bytes(), (
            f"{name} changed on round-trip"
        )


def test_learn_texts_go_to_the_csv_and_back_to_learn_json(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)
    for locale, text in (("en", "About {{name}}"), ("ja", "{{name}} について"), ("vi", "")):
        _write_json(i18n_dir / locale / "learn.json", {"panel": {"about": text}})
    csv_path = tmp_path / "translations.csv"
    glossary = tmp_path / "glossary.csv"
    _write_glossary(glossary)

    rows = i18n_csv.export_translations(i18n_dir, csv_path)
    by_key = {row.key: row for row in rows}
    assert by_key["learn.panel.about"].ja == "{{name}} について"
    assert by_key["learn.panel.about"].place == "learn"

    # A stale learn.json is reported, an edited CSV cell is built into learn.json only.
    text = csv_path.read_text(encoding="utf-8-sig")
    updated = text.replace("{{name}} について", "{{name}} の説明")
    assert updated != text
    csv_path.write_text("\ufeff" + updated, encoding="utf-8", newline="\n")
    errors = i18n_csv.check_translations(i18n_dir, csv_path, glossary)
    assert "translations CSV is out of sync with ja/learn.json" in errors

    i18n_csv.build_translations(csv_path, i18n_dir)
    ja = json.loads((i18n_dir / "ja" / "learn.json").read_text(encoding="utf-8"))
    assert ja == {"panel": {"about": "{{name}} の説明"}}
    vi = json.loads((i18n_dir / "vi" / "learn.json").read_text(encoding="utf-8"))
    assert vi == {"panel": {"about": "About {{name}}"}}
    common = json.loads((i18n_dir / "ja" / "common.json").read_text(encoding="utf-8"))
    assert common == {"app": common["app"], "panel": {"ok": "OK"}}


def test_overviews_keep_their_own_file_except_for_a_locale_without_a_section(
    tmp_path: Path,
) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)
    for locale in ("en", "ja", "vi"):
        _write_json(i18n_dir / locale / "learn.json", {"panel": {"back": "Back"}})
    _write_json(
        i18n_dir / "zh" / "learn.json",
        {"panel": {"back": "返回"}, "overviews": {"splits": {"title": "划分", "rule": "规则"}}},
    )
    section = {"overviews": {"splits": {"title": "Splits", "rule": "Rule"}}}
    overviews = tmp_path / "learn" / "overviews.i18n.json"
    _write_json(overviews, {"en": section, "ja": section, "vi": section})
    csv_path = tmp_path / "translations.csv"

    rows = i18n_csv.export_translations(i18n_dir, csv_path)
    by_key = {row.key: row for row in rows}
    title = by_key["learn.overviews.splits.title"]
    assert (title.en, title.zh) == ("Splits", "划分")

    out_dir = tmp_path / "built" / "i18n"
    i18n_csv.build_translations(csv_path, out_dir, order_from=i18n_dir / "en" / "common.json")
    assert (out_dir.parent / "learn" / "overviews.i18n.json").read_bytes() == overviews.read_bytes()
    for locale in ("en", "zh"):
        built = out_dir / locale / "learn.json"
        assert built.read_bytes() == (i18n_dir / locale / "learn.json").read_bytes()


def test_a_common_key_may_not_use_the_learn_prefix(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _write_json(i18n_dir / "en" / "common.json", {"learn": {"title": "Learn"}})

    with pytest.raises(i18n_csv.I18nCsvError, match=r"reserved for learn\.json"):
        i18n_csv.export_translations(i18n_dir, tmp_path / "translations.csv")


def test_empty_zh_cells_fall_back_to_english(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)
    csv_path = tmp_path / "translations.csv"
    i18n_csv.export_translations(i18n_dir, csv_path)

    # Translate one zh cell, leave the rest empty.
    text = csv_path.read_text(encoding="utf-8-sig")
    updated = text.replace(
        "app.greet,app,Hello {{name}},,", "app.greet,app,Hello {{name}},你好 {{name}},"
    )
    assert updated != text
    csv_path.write_text("\ufeff" + updated, encoding="utf-8", newline="\n")

    out_dir = tmp_path / "built"
    i18n_csv.build_translations(csv_path, out_dir, order_from=i18n_dir / "en" / "common.json")
    zh = json.loads((out_dir / "zh" / "common.json").read_text(encoding="utf-8"))
    assert zh == {
        "app": {"greet": "你好 {{name}}", "items": "{{count}} items"},
        "panel": {"ok": "OK"},
    }


def _statuses(rows: list[i18n_csv.TranslationRow]) -> dict[str, str]:
    return {row.key: row.status for row in rows}


def _mark_all_reviewed(csv_path: Path) -> None:
    text = csv_path.read_text(encoding="utf-8-sig").replace(",draft,", ",reviewed,")
    csv_path.write_text("\ufeff" + text, encoding="utf-8", newline="\n")


def test_a_row_is_draft_until_a_person_reviews_it(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)
    _write_json(
        i18n_dir / "zh" / "common.json",
        {"app": {"greet": "你好 {{name}}", "items": "{{count}} items"}, "panel": {"ok": "OK"}},
    )
    csv_path = tmp_path / "translations.csv"

    rows = i18n_csv.export_translations(i18n_dir, csv_path)

    # Filled cells, also ones equal to English, are not a review.
    assert set(_statuses(rows).values()) == {"draft"}


def test_reviewed_is_kept_only_for_the_texts_that_were_reviewed(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)
    zh = {"app": {"greet": "你好 {{name}}", "items": "{{count}} 项"}, "panel": {"ok": "OK"}}
    _write_json(i18n_dir / "zh" / "common.json", zh)
    csv_path = tmp_path / "translations.csv"
    i18n_csv.export_translations(i18n_dir, csv_path)
    _mark_all_reviewed(csv_path)

    # Unchanged: kept, also for "OK", which is the same as English on purpose.
    assert set(_statuses(i18n_csv.export_translations(i18n_dir, csv_path)).values()) == {"reviewed"}

    zh["app"]["greet"] = "您好 {{name}}"
    _write_json(i18n_dir / "zh" / "common.json", zh)
    statuses = _statuses(i18n_csv.export_translations(i18n_dir, csv_path))
    assert statuses == {"app.greet": "draft", "app.items": "reviewed", "panel.ok": "reviewed"}


def test_an_empty_translation_is_never_reviewed(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)  # no zh catalog: every zh cell is empty
    csv_path = tmp_path / "translations.csv"
    i18n_csv.export_translations(i18n_dir, csv_path)
    _mark_all_reviewed(csv_path)

    rows = i18n_csv.export_translations(i18n_dir, csv_path)

    assert set(_statuses(rows).values()) == {"draft"}


def test_placeholder_mismatch_is_caught_by_check(tmp_path: Path) -> None:
    i18n_dir = tmp_path / "i18n"
    _small_catalogs(i18n_dir)
    csv_path = tmp_path / "translations.csv"
    glossary = tmp_path / "glossary.csv"
    _write_glossary(glossary)
    i18n_csv.export_translations(i18n_dir, csv_path)
    # Drop {{count}} from one JA translation.
    text = csv_path.read_text(encoding="utf-8-sig")
    bad = text.replace("{{count}} 件", "件")
    assert bad != text
    csv_path.write_text("\ufeff" + bad, encoding="utf-8", newline="\n")

    errors = i18n_csv.check_translations(i18n_dir, csv_path, glossary)
    assert errors
    assert any("placeholder" in error.lower() and "app.items" in error for error in errors)


def test_glossary_missing_columns_is_reported(tmp_path: Path) -> None:
    glossary = tmp_path / "glossary.csv"
    glossary.write_text("term,zh,ja\nspectrum,光谱,スペクトル\n", encoding="utf-8")
    errors = i18n_csv.check_glossary(glossary)
    assert errors
    assert any("expected columns" in error for error in errors)


def test_override_csv_parses_and_validates() -> None:
    parsed = i18n_csv.parse_override_csv(
        "key,place,en,zh,ja,vi,status,note\n"
        "app.greet,,Hello {{name}},你好 {{name}},,,draft,\n"
        "app.ok,,OK,,,,draft,\n"
    )
    assert parsed == {
        "app.greet": {"en": "Hello {{name}}", "zh": "你好 {{name}}"},
        "app.ok": {"en": "OK"},
    }
    with pytest.raises(i18n_csv.I18nCsvError, match="placeholders"):
        i18n_csv.parse_override_csv("key,en,ja\napp.greet,Hello {{name}},こんにちは\n")


def test_repo_translations_and_glossary_validate() -> None:
    errors = i18n_csv.check_translations(REAL_I18N, REAL_CSV, REAL_GLOSSARY)
    assert errors == []
