# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/i18n_csv.py
"""Single-spreadsheet translation pipeline for ``app/renderer/src/i18n``.

The CSV at ``docs/i18n/translations.csv`` (UTF-8 with BOM, Excel friendly) is the
review surface for EN/ZH/JA/VI catalogs.  It holds both namespaces of each locale:
``common.json`` under its own keys and ``learn.json`` under keys prefixed ``learn.``
(as ``app/main/translations.ts`` reads them).  As at runtime, the ``learn`` namespace
includes the family overviews of ``learn/overviews.i18n.json``, the folder beside the
i18n one (a locale without a section there keeps them in its ``learn.json``).  The JSON
files stay the source of truth shipped to the renderer.  Stdlib only: ``csv``, ``json``, ``pathlib``.

Commands::

    uv run python scripts/i18n_csv.py export
    uv run python scripts/i18n_csv.py build
    uv run python scripts/i18n_csv.py check
    uv run python scripts/i18n_csv.py override FILE.csv [--out OUT.json]

``build`` falls back to English for empty cells, so ZH/JA/VI catalogs stay
complete for ``pnpm check:i18n``.  Existing key order is preserved when a locale
catalog already exists at the destination (new keys are appended sorted), which
keeps ``export`` -> ``build`` byte-identical for the shipped files.

``status`` is ``draft`` unless a person set ``reviewed`` in the CSV.  ``export``
keeps that mark only while the row's four texts stay as they were reviewed and
none is empty; a text equal to the English one counts as translated only then.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
import tempfile
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import cast

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_I18N_DIR = ROOT / "app" / "renderer" / "src" / "i18n"
DEFAULT_CSV_PATH = ROOT / "docs" / "i18n" / "translations.csv"
DEFAULT_GLOSSARY_PATH = ROOT / "docs" / "i18n" / "glossary.csv"

LOCALES: tuple[str, ...] = ("en", "zh", "ja", "vi")
NAMESPACES: tuple[str, ...] = ("common", "learn")
LEARN_PREFIX = "learn."
SHIPPED_LOCALES: tuple[str, ...] = ("en", "ja", "vi")
STATUSES: tuple[str, ...] = ("draft", "reviewed")
CSV_COLUMNS: tuple[str, ...] = ("key", "place", "en", "zh", "ja", "vi", "status", "note")
GLOSSARY_COLUMNS: tuple[str, ...] = ("term_en", "zh", "ja", "vi", "source", "status", "note")

# i18next placeholders: {{name}} and {{name, number}}.
_PLACEHOLDER_RE = re.compile(r"\{\{\s*([\w.]+)\s*(?:,[^{}]*)?\}\}")


class I18nCsvError(ValueError):
    """Raised when a translation CSV, glossary or locale catalog is malformed."""


@dataclass(frozen=True)
class TranslationRow:
    """One key across the four locales plus review metadata."""

    key: str
    place: str
    en: str
    zh: str
    ja: str
    vi: str
    status: str
    note: str

    def translations(self) -> dict[str, str]:
        """Return the four locale cells keyed by locale code."""
        return {"en": self.en, "zh": self.zh, "ja": self.ja, "vi": self.vi}


def _valid_key(key: str) -> bool:
    return bool(key) and all(part != "" for part in key.split("."))


def _flatten(node: object, label: str, prefix: str = "") -> dict[str, str]:
    """Flatten nested JSON to dot-path keys; non-string leaves are an error."""
    if not isinstance(node, dict):
        raise I18nCsvError(f"{label}: expected a JSON object at {prefix or '<root>'}")
    out: dict[str, str] = {}
    for raw_name, value in cast("dict[object, object]", node).items():
        if not isinstance(raw_name, str) or raw_name == "":
            raise I18nCsvError(f"{label}: invalid key name {raw_name!r}")
        key = f"{prefix}.{raw_name}" if prefix else raw_name
        if isinstance(value, dict):
            out.update(_flatten(cast("dict[object, object]", value), label, key))
        elif isinstance(value, str):
            out[key] = value
        else:
            raise I18nCsvError(f"{label}: {key} is not a string")
    return out


def _load_raw(path: Path) -> dict[str, object]:
    try:
        data: object = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise I18nCsvError(f"{path}: cannot read JSON ({exc})") from exc
    if not isinstance(data, dict):
        raise I18nCsvError(f"{path}: expected a JSON object at <root>")
    return cast("dict[str, object]", data)


def load_locale(path: Path) -> dict[str, str]:
    """Read one locale JSON file and flatten it to ``{dot.path: text}``."""
    return _flatten(_load_raw(path), str(path))


def _namespace_of(key: str) -> str:
    return "learn" if key.startswith(LEARN_PREFIX) else "common"


def _overviews_path(i18n_dir: Path) -> Path:
    return i18n_dir.parent / "learn" / "overviews.i18n.json"


def _load_overviews(i18n_dir: Path) -> dict[str, dict[str, object]]:
    """``{locale: {"overviews": ...}}`` of the family overview texts; ``{}`` without the file."""
    path = _overviews_path(i18n_dir)
    if not path.exists():
        return {}
    sections: dict[str, dict[str, object]] = {}
    for locale, section in _load_raw(path).items():
        keys = list(cast("dict[str, object]", section)) if isinstance(section, dict) else []
        if locale not in LOCALES or keys != ["overviews"]:
            raise I18nCsvError(f"{path}: {locale!r} must be a locale holding only 'overviews'")
        sections[locale] = cast("dict[str, object]", section)
    return sections


def _read_catalogs(i18n_dir: Path) -> dict[str, dict[str, str]]:
    """``{locale: {csv key: text}}`` over both namespaces; missing files are empty."""
    overviews = _load_overviews(i18n_dir)
    catalogs: dict[str, dict[str, str]] = {}
    for locale in LOCALES:
        flat: dict[str, str] = {}
        for namespace in NAMESPACES:
            path = i18n_dir / locale / f"{namespace}.json"
            if not path.exists():
                continue
            prefix = LEARN_PREFIX if namespace == "learn" else ""
            for name, value in load_locale(path).items():
                key = prefix + name
                if _namespace_of(key) != namespace:
                    raise I18nCsvError(f"{path}: {name} is reserved for learn.json")
                flat[key] = value
        for name, value in _flatten(overviews.get(locale, {}), "overviews.i18n.json").items():
            key = LEARN_PREFIX + name
            if key in flat:
                raise I18nCsvError(f"{locale}: {name} is in learn.json and overviews.i18n.json")
            flat[key] = value
        catalogs[locale] = flat
    return catalogs


def _insert_flat(root: dict[str, object], key: str, value: str) -> None:
    """Insert one dot-path, keeping dotted literal keys beside string prefixes."""
    parts = key.split(".")
    node = root
    for index, part in enumerate(parts[:-1]):
        child = node.get(part)
        if child is None:
            child = {}
            node[part] = child
        if not isinstance(child, dict):
            literal = ".".join(parts[index:])
            if literal in node and isinstance(node[literal], dict):
                raise I18nCsvError(f"key {literal!r} conflicts with a namespace")
            node[literal] = value
            return
        node = cast("dict[str, object]", child)
    leaf = parts[-1]
    if leaf in node and isinstance(node[leaf], dict):
        raise I18nCsvError(f"key {parts[-1]!r} conflicts with a namespace")
    node[leaf] = value


def _fill_from_template(
    template: dict[str, object], flat: dict[str, str], prefix: str, used: set[str]
) -> dict[str, object]:
    out: dict[str, object] = {}
    for raw_name, value in template.items():
        name = raw_name
        key = f"{prefix}.{name}" if prefix else name
        if isinstance(value, dict):
            child = _fill_from_template(cast("dict[str, object]", value), flat, key, used)
            if child or not value:
                out[name] = child
        elif isinstance(value, str) and key in flat:
            out[name] = flat[key]
            used.add(key)
    return out


def _build_nested(flat: dict[str, str], template: dict[str, object] | None) -> dict[str, object]:
    """Rebuild nested JSON following ``template`` structure and key order."""
    if template is None:
        root: dict[str, object] = {}
        for key in sorted(flat):
            _insert_flat(root, key, flat[key])
        return root
    used: set[str] = set()
    root = _fill_from_template(template, flat, "", used)
    for key in sorted(flat):
        if key not in used:
            _insert_flat(root, key, flat[key])
    return root


def _status(values: dict[str, str], existing: TranslationRow | None) -> str:
    """``reviewed`` only if a person set it for exactly these texts, none of them empty.

    Nothing here can tell that a translation is good, so no row starts as reviewed: a filled
    cell may be machine text or the English fallback of ``build``.
    """
    reviewed = (
        existing is not None
        and existing.status == "reviewed"
        and existing.translations() == values
        and all(text.strip() != "" for text in values.values())
    )
    return "reviewed" if reviewed else "draft"


def read_translation_csv(csv_path: Path) -> list[TranslationRow]:
    """Read and structurally validate ``translations.csv``."""
    try:
        with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle)
            header = next(reader, None)
            if header is None:
                raise I18nCsvError(f"{csv_path}: empty CSV (header expected)")
            if header != list(CSV_COLUMNS):
                got = ",".join(header)
                raise I18nCsvError(
                    f"{csv_path}: expected columns {','.join(CSV_COLUMNS)}, got {got}"
                )
            rows: list[TranslationRow] = []
            seen: set[str] = set()
            for line_no, raw in enumerate(reader, start=2):
                if not raw:
                    continue
                if len(raw) != len(CSV_COLUMNS):
                    raise I18nCsvError(
                        f"{csv_path}:{line_no}: expected {len(CSV_COLUMNS)} fields, got {len(raw)}"
                    )
                record = dict(zip(CSV_COLUMNS, raw, strict=True))
                key = record["key"]
                if not _valid_key(key):
                    raise I18nCsvError(f"{csv_path}:{line_no}: invalid key {key!r}")
                if key in seen:
                    raise I18nCsvError(f"{csv_path}:{line_no}: duplicate key {key!r}")
                seen.add(key)
                status = record["status"]
                if status not in ("", *STATUSES):
                    raise I18nCsvError(
                        f"{csv_path}:{line_no}: status must be draft or reviewed, got {status!r}"
                    )
                rows.append(
                    TranslationRow(
                        key=key,
                        place=record["place"],
                        en=record["en"],
                        zh=record["zh"],
                        ja=record["ja"],
                        vi=record["vi"],
                        status=status,
                        note=record["note"],
                    )
                )
            return rows
    except OSError as exc:
        raise I18nCsvError(f"{csv_path}: cannot read CSV ({exc})") from exc


def _write_translation_csv(csv_path: Path, rows: Sequence[TranslationRow]) -> None:
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(CSV_COLUMNS)
        for row in rows:
            writer.writerow(
                [row.key, row.place, row.en, row.zh, row.ja, row.vi, row.status, row.note]
            )


def export_translations(i18n_dir: Path, csv_path: Path) -> list[TranslationRow]:
    """Write the single CSV from the locale catalogs, preserving review metadata."""
    if not (i18n_dir / "en" / "common.json").exists():
        raise I18nCsvError(f"missing EN catalog: {i18n_dir / 'en' / 'common.json'}")
    catalogs = _read_catalogs(i18n_dir)
    metadata: dict[str, TranslationRow] = {}
    if csv_path.exists():
        metadata = {row.key: row for row in read_translation_csv(csv_path)}
    keys_set: set[str] = set()
    for catalog in catalogs.values():
        keys_set.update(catalog)
    keys = sorted(keys_set)
    rows: list[TranslationRow] = []
    for key in keys:
        values = {locale: catalogs[locale].get(key, "") for locale in LOCALES}
        existing = metadata.get(key)
        rows.append(
            TranslationRow(
                key=key,
                place=key.split(".", 1)[0],
                en=values["en"],
                zh=values["zh"],
                ja=values["ja"],
                vi=values["vi"],
                status=_status(values, existing),
                note=existing.note if existing is not None else "",
            )
        )
    _write_translation_csv(csv_path, rows)
    return rows


def placeholders(text: str) -> list[str]:
    """Return sorted i18next placeholder names (with multiplicity) in ``text``."""
    return sorted(match.group(1) for match in _PLACEHOLDER_RE.finditer(text))


def _validate_rows(rows: Sequence[TranslationRow]) -> list[str]:
    errors: list[str] = []
    for row in rows:
        if row.en.strip() == "":
            errors.append(f"{row.key}: en is empty")
        top = row.key.split(".", 1)[0]
        if row.place not in ("", top):
            errors.append(f"{row.key}: place {row.place!r} does not match key prefix {top!r}")
    return errors


def _placeholder_errors(rows: Sequence[TranslationRow]) -> list[str]:
    errors: list[str] = []
    for row in rows:
        en_placeholders = placeholders(row.en)
        for locale, value in row.translations().items():
            if locale == "en" or value.strip() == "":
                continue
            found = placeholders(value)
            if found != en_placeholders:
                errors.append(
                    f"{row.key}: {locale} placeholders {found} do not match en {en_placeholders}"
                )
    return errors


def _template_for(
    namespace: str, locale: str, i18n_dir: Path, explicit: Path | None
) -> dict[str, object] | None:
    if explicit is not None:
        if not explicit.exists():
            raise I18nCsvError(f"missing order template: {explicit}")
        if namespace == "common":
            return _load_raw(explicit)
        sibling = explicit.with_name(f"{namespace}.json")
        if sibling.exists():
            return _load_raw(sibling)
    own = i18n_dir / locale / f"{namespace}.json"
    if own.exists():
        return _load_raw(own)
    en_path = i18n_dir / "en" / f"{namespace}.json"
    if en_path.exists():
        return _load_raw(en_path)
    return None


def _apply_overrides(rows: list[TranslationRow], override_file: Path) -> list[TranslationRow]:
    overrides = parse_override_csv(override_file.read_text(encoding="utf-8-sig"))
    updated = list(rows)
    index_by_key = {row.key: index for index, row in enumerate(updated)}
    for key, cells in overrides.items():
        if key not in index_by_key:
            raise I18nCsvError(f"override key not in translations CSV: {key}")
        index = index_by_key[key]
        row = updated[index]
        values = row.translations()
        for locale, value in cells.items():
            values[locale] = value
        updated[index] = replace(
            row,
            en=values["en"],
            zh=values["zh"],
            ja=values["ja"],
            vi=values["vi"],
        )
    return updated


def build_translations(
    csv_path: Path,
    i18n_dir: Path,
    order_from: Path | None = None,
    override_file: Path | None = None,
) -> list[Path]:
    """Rebuild the ``common.json``, ``learn.json`` and overview texts from the CSV.

    Empty non-EN cells fall back to English.  ``order_from`` names a ``common.json``
    that sets the key order (its sibling ``learn.json`` sets that file's order;
    default: the destination locale's existing catalog, then its EN catalog).  The
    order template also says which locales keep ``overviews.*`` in
    ``overviews.i18n.json``.  A file with no texts is not written.  Returns the written
    file paths.
    """
    if not csv_path.exists():
        raise I18nCsvError(f"missing translations CSV: {csv_path}")
    rows = read_translation_csv(csv_path)
    if override_file is not None:
        rows = _apply_overrides(rows, override_file)
    errors = _validate_rows(rows) + _placeholder_errors(rows)
    if errors:
        raise I18nCsvError("; ".join(errors))
    written: list[Path] = []
    # Read every order template before the first write: they may be among the outputs.
    templates = {
        (namespace, locale): _template_for(namespace, locale, i18n_dir, order_from)
        for namespace in NAMESPACES
        for locale in LOCALES
    }
    overviews = _load_overviews(order_from.parent.parent if order_from else i18n_dir)
    overview_texts: dict[str, object] = {}
    for locale in LOCALES:
        # A learn order template without the overviews (EN's) takes their order from the
        # overviews file, so a locale that keeps them in learn.json gets the same order.
        section = overviews.get(locale, overviews.get("en"))
        if section is not None:
            merged = dict(templates["learn", locale] or {})
            merged.setdefault("overviews", section["overviews"])
            templates["learn", locale] = merged
    for (namespace, locale), template in templates.items():
        flat: dict[str, str] = {}
        for row in rows:
            if _namespace_of(row.key) != namespace:
                continue
            name = row.key.removeprefix(LEARN_PREFIX) if namespace == "learn" else row.key
            value = row.translations()[locale]
            flat[name] = row.en if locale != "en" and value.strip() == "" else value
        if not flat:
            continue
        nested = _build_nested(flat, template)
        if namespace == "learn" and locale in overviews and "overviews" in nested:
            overview_texts[locale] = {"overviews": nested.pop("overviews")}
        if nested:
            written.append(_write_json(i18n_dir / locale / f"{namespace}.json", nested))
    if overview_texts:
        ordered = {name: overview_texts[name] for name in overviews if name in overview_texts}
        written.append(_write_json(_overviews_path(i18n_dir), ordered))
    return written


def _write_json(path: Path, data: dict[str, object]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")
    return path


def check_glossary(glossary_path: Path) -> list[str]:
    """Validate that the glossary exists with the exact columns and clean rows."""
    if not glossary_path.exists():
        return [f"glossary not found: {glossary_path}"]
    errors: list[str] = []
    seen: set[str] = set()
    try:
        with glossary_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle)
            header = next(reader, None)
            if header != list(GLOSSARY_COLUMNS):
                got = ",".join(header or [])
                return [
                    f"{glossary_path}: expected columns {','.join(GLOSSARY_COLUMNS)}, got {got}"
                ]
            for line_no, raw in enumerate(reader, start=2):
                if not raw:
                    continue
                if len(raw) != len(GLOSSARY_COLUMNS):
                    errors.append(
                        f"{glossary_path}:{line_no}: expected {len(GLOSSARY_COLUMNS)} fields, "
                        f"got {len(raw)}"
                    )
                    continue
                record = dict(zip(GLOSSARY_COLUMNS, raw, strict=True))
                term = record["term_en"]
                if term.strip() == "":
                    errors.append(f"{glossary_path}:{line_no}: empty term_en")
                    continue
                if term in seen:
                    errors.append(f"{glossary_path}:{line_no}: duplicate term_en {term!r}")
                seen.add(term)
                status = record["status"]
                if status not in STATUSES:
                    errors.append(
                        f"{glossary_path}:{line_no}: status must be draft or reviewed, "
                        f"got {status!r}"
                    )
    except (OSError, csv.Error) as exc:
        errors.append(f"{glossary_path}: cannot read glossary ({exc})")
        return errors
    if not seen and not errors:
        errors.append(f"{glossary_path}: glossary has no terms")
    return errors


def _check_round_trip(
    i18n_dir: Path, csv_path: Path, rows: Sequence[TranslationRow], errors: list[str]
) -> None:
    en_path = i18n_dir / "en" / "common.json"

    def catalog_files(root: Path) -> dict[str, Path]:
        files = {
            f"{locale}/{namespace}.json": root / locale / f"{namespace}.json"
            for locale in LOCALES
            for namespace in NAMESPACES
        }
        files["learn/overviews.i18n.json"] = _overviews_path(root)
        return files

    def differing(built: Path) -> list[str]:
        rebuilt = catalog_files(built)
        return [
            name
            for name, path in catalog_files(i18n_dir).items()
            if path.exists()
            and (not rebuilt[name].exists() or path.read_bytes() != rebuilt[name].read_bytes())
        ]

    with tempfile.TemporaryDirectory() as tmp:
        tmp_root = Path(tmp)
        tmp_csv = tmp_root / "translations.csv"
        tmp_i18n = tmp_root / "export" / "i18n"
        try:
            export_translations(i18n_dir, tmp_csv)
            build_translations(tmp_csv, tmp_i18n, order_from=en_path)
        except I18nCsvError as exc:
            errors.append(f"round-trip failed: {exc}")
        else:
            errors.extend(f"round-trip differs for {name}" for name in differing(tmp_i18n))
        if not rows or _validate_rows(rows) or _placeholder_errors(rows):
            return
        sync_i18n = tmp_root / "sync" / "i18n"  # its own parent, for its own overviews file
        try:
            build_translations(csv_path, sync_i18n, order_from=en_path)
        except I18nCsvError as exc:
            errors.append(f"build from translations CSV failed: {exc}")
            return
        errors.extend(
            f"translations CSV is out of sync with {name}" for name in differing(sync_i18n)
        )


def check_translations(i18n_dir: Path, csv_path: Path, glossary_path: Path) -> list[str]:
    """Return every integrity error; an empty list means the pipeline is clean."""
    errors: list[str] = []
    rows: list[TranslationRow] = []
    if not csv_path.exists():
        errors.append(f"translations CSV not found: {csv_path}")
    else:
        try:
            rows = read_translation_csv(csv_path)
        except I18nCsvError as exc:
            errors.append(str(exc))
        else:
            errors.extend(_validate_rows(rows))
            errors.extend(_placeholder_errors(rows))
    errors.extend(check_glossary(glossary_path))
    en_path = i18n_dir / "en" / "common.json"
    if not en_path.exists():
        errors.append(f"missing EN catalog: {en_path}")
        return errors
    _check_round_trip(i18n_dir, csv_path, rows, errors)
    return errors


def parse_override_csv(text: str) -> dict[str, dict[str, str]]:
    """Parse an override CSV into ``{key: {locale: text}}`` for non-empty cells.

    Accepts the full ``translations.csv`` columns or a subset with ``key`` and at
    least one locale column.  Placeholders in non-empty cells must match the
    ``en`` cell when that column is present.
    """
    reader = csv.reader(io.StringIO(text.lstrip("\ufeff")))
    header = next(reader, None)
    if header is None:
        raise I18nCsvError("override CSV is empty")
    unknown = [name for name in header if name not in CSV_COLUMNS]
    if unknown:
        raise I18nCsvError(f"override CSV has unknown columns: {','.join(unknown)}")
    if "key" not in header:
        raise I18nCsvError("override CSV needs a key column")
    locales = [locale for locale in LOCALES if locale in header]
    if not locales:
        raise I18nCsvError("override CSV needs at least one of en, zh, ja, vi columns")
    index = {name: position for position, name in enumerate(header)}
    overrides: dict[str, dict[str, str]] = {}
    for line_no, raw in enumerate(reader, start=2):
        if not raw:
            continue
        if len(raw) != len(header):
            raise I18nCsvError(
                f"override CSV:{line_no}: expected {len(header)} fields, got {len(raw)}"
            )
        key = raw[index["key"]]
        if not _valid_key(key):
            raise I18nCsvError(f"override CSV:{line_no}: invalid key {key!r}")
        if key in overrides:
            raise I18nCsvError(f"override CSV:{line_no}: duplicate key {key!r}")
        cells = {locale: raw[index[locale]] for locale in locales if raw[index[locale]] != ""}
        if not cells:
            continue
        en_value = cells.get("en")
        if "en" in cells and en_value is not None and en_value.strip() == "":
            raise I18nCsvError(f"override CSV:{line_no}: en is blank for {key!r}")
        if en_value is not None and en_value.strip() != "":
            expected = placeholders(en_value)
            for locale, value in cells.items():
                if locale == "en" or value.strip() == "":
                    continue
                found = placeholders(value)
                if found != expected:
                    raise I18nCsvError(
                        f"override CSV:{line_no}: {key!r} {locale} placeholders {found} "
                        f"do not match en {expected}"
                    )
        overrides[key] = cells
    return overrides


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="i18n_csv.py",
        description="Round-trip translation CSV for app/renderer/src/i18n.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    export_cmd = sub.add_parser("export", help="write translations.csv from the locale JSON")
    export_cmd.add_argument("--i18n-dir", type=Path, default=DEFAULT_I18N_DIR)
    export_cmd.add_argument("--out", type=Path, default=DEFAULT_CSV_PATH)

    build_cmd = sub.add_parser("build", help="write locale JSON from translations.csv")
    build_cmd.add_argument("--csv", type=Path, default=DEFAULT_CSV_PATH)
    build_cmd.add_argument("--i18n-dir", type=Path, default=DEFAULT_I18N_DIR)
    build_cmd.add_argument("--order-from", type=Path, default=None)
    build_cmd.add_argument("--override-file", type=Path, default=None)

    check_cmd = sub.add_parser("check", help="validate CSV, glossary and round-trip")
    check_cmd.add_argument("--i18n-dir", type=Path, default=DEFAULT_I18N_DIR)
    check_cmd.add_argument("--csv", type=Path, default=DEFAULT_CSV_PATH)
    check_cmd.add_argument("--glossary", type=Path, default=DEFAULT_GLOSSARY_PATH)

    override_cmd = sub.add_parser("override", help="validate an override CSV and print JSON")
    override_cmd.add_argument("csv_file", type=Path)
    override_cmd.add_argument("--out", type=Path, default=None)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    command: str = args.command
    try:
        if command == "export":
            rows = export_translations(args.i18n_dir, args.out)
            print(f"exported {len(rows)} rows to {args.out}")
            return 0
        if command == "build":
            paths = build_translations(args.csv, args.i18n_dir, args.order_from, args.override_file)
            print(f"built {len(paths)} locale files in {args.i18n_dir}")
            return 0
        if command == "check":
            errors = check_translations(args.i18n_dir, args.csv, args.glossary)
            for error in errors:
                print(f"ERROR: {error}", file=sys.stderr)
            if errors:
                print(f"i18n csv check: {len(errors)} error(s)")
                return 1
            print("i18n csv check: OK")
            return 0
        if command == "override":
            overrides = parse_override_csv(args.csv_file.read_text(encoding="utf-8-sig"))
            text = json.dumps(overrides, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
            if args.out is None:
                sys.stdout.write(text)
            else:
                args.out.parent.mkdir(parents=True, exist_ok=True)
                args.out.write_text(text, encoding="utf-8", newline="\n")
            return 0
    except (I18nCsvError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    return 2


if __name__ == "__main__":
    sys.exit(main())
