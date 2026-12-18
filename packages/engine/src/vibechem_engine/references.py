# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/references.py
"""Method references: bundled BibTeX parsing, LaTeX text, BibTeX/RIS export and citations.

The bibliography lives in ``vibechem_core`` (``references.bib``, a byte-identical copy of
``docs/references.bib``); blocks name their keys in ``BlockMeta.references``. Reports cite
exactly the keys of the blocks they used, formatted here.
"""

from __future__ import annotations

import functools
import importlib.resources
import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

__all__ = [
    "Reference",
    "cite",
    "format_reference",
    "get",
    "latex_to_text",
    "load_references",
    "parse_bib",
    "to_bibtex",
    "to_ris",
]

_HEADER = re.compile(r"^@([A-Za-z]+)\{([^,\s]+),")
_FIELD_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_\-]*")
_BARE_VALUE = re.compile(r"[^,\s}]+")

_ACCENTS: dict[str, str] = {
    "'": "\u0301",
    "`": "\u0300",
    "^": "\u0302",
    '"': "\u0308",
    "~": "\u0303",
    "=": "\u0304",
    ".": "\u0307",
    "v": "\u030c",
    "u": "\u0306",
    "c": "\u0327",
    "r": "\u030a",
    "H": "\u030b",
    "k": "\u0328",
}
_SPECIAL_LETTERS: dict[str, str] = {
    "o": "ø",
    "O": "Ø",
    "ae": "æ",
    "AE": "Æ",
    "aa": "å",
    "AA": "Å",
    "ss": "ß",
    "i": "i",
    "j": "j",
    "l": "ł",
    "L": "Ł",
}
_BRACED_SPECIAL = re.compile(r"\{\\(AA|aa|ae|AE|ss|o|O|i|j|l|L)\}")
_BRACED_ACCENT = re.compile(
    r"\{\\(?:(?P<sym>['\"`~=.^])|(?P<let>[vucrkH])(?=[\s{]))\s*\{?(?P<base>\\?[A-Za-z])\}?\}"
)
_BARE_ACCENT = re.compile(
    r"\\(?:(?P<sym>['\"`~=.^])|(?P<let>[vucrkH])(?=[\s{]))\s*\{?(?P<base>\\?[A-Za-z])\}?"
)
_BARE_SPECIAL = re.compile(r"\\(AA|aa|ae|AE|ss|o|O|i|j|l|L)(?![A-Za-z])")

_RIS_TYPES: dict[str, str] = {
    "article": "JOUR",
    "book": "BOOK",
    "incollection": "CHAP",
    "inproceedings": "CONF",
    "techreport": "RPRT",
}


@dataclass(frozen=True)
class Reference:
    """One bibliography entry; ``fields`` keep their LaTeX source."""

    key: str
    entry_type: str
    fields: Mapping[str, str]
    raw: str


def _parse_fields(body: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    pos = 0
    size = len(body)
    while pos < size:
        while pos < size and (body[pos].isspace() or body[pos] == ","):
            pos += 1
        if pos >= size:
            break
        match = _FIELD_NAME.match(body, pos)
        if match is None:
            raise ValueError(f"invalid BibTeX field near {body[pos : pos + 20]!r}")
        name = match.group(0).lower()
        pos = match.end()
        while pos < size and body[pos].isspace():
            pos += 1
        if pos >= size or body[pos] != "=":
            raise ValueError(f"BibTeX field {name!r} has no '='")
        pos += 1
        while pos < size and body[pos].isspace():
            pos += 1
        if pos >= size:
            raise ValueError(f"BibTeX field {name!r} has no value")
        if body[pos] == "{":
            start = pos + 1
            pos = start
            depth = 0
            while pos < size:
                char = body[pos]
                if char == "\\":
                    pos += 2
                    continue
                if char == "{":
                    depth += 1
                elif char == "}":
                    if depth == 0:
                        break
                    depth -= 1
                pos += 1
            if pos >= size:
                raise ValueError(f"BibTeX field {name!r} has an unclosed brace")
            value = body[start:pos]
            pos += 1
        elif body[pos] == '"':
            pos += 1
            chars: list[str] = []
            while pos < size and body[pos] != '"':
                if body[pos] == "\\" and pos + 1 < size:
                    chars.append(body[pos])
                    pos += 1
                chars.append(body[pos])
                pos += 1
            if pos >= size:
                raise ValueError(f"BibTeX field {name!r} has an unclosed quote")
            value = "".join(chars)
            pos += 1
        else:
            match = _BARE_VALUE.match(body, pos)
            if match is None:
                raise ValueError(f"BibTeX field {name!r} has no value")
            value = match.group(0)
            pos = match.end()
        fields[name] = value
    return fields


def parse_bib(text: str) -> dict[str, Reference]:
    """Parse BibTeX ``text`` into references keyed by entry key, in file order."""
    lines = text.splitlines()
    refs: dict[str, Reference] = {}
    index = 0
    while index < len(lines):
        line = lines[index]
        if not line.startswith("@"):
            index += 1
            continue
        header = _HEADER.match(line)
        if header is None:
            raise ValueError(f"invalid BibTeX entry header: {line!r}")
        entry_type = header.group(1).lower()
        key = header.group(2)
        start = index
        index += 1
        while index < len(lines) and not lines[index].startswith("}"):
            index += 1
        if index >= len(lines):
            raise ValueError(f"BibTeX entry {key!r} has no closing brace")
        body = "\n".join(lines[start + 1 : index])
        raw = "\n".join(lines[start : index + 1])
        refs[key] = Reference(key=key, entry_type=entry_type, fields=_parse_fields(body), raw=raw)
        index += 1
    return refs


@functools.cache
def load_references() -> dict[str, Reference]:
    """The bundled bibliography (``vibechem_core/references.bib``), parsed once."""
    resource = importlib.resources.files("vibechem_core") / "references.bib"
    return parse_bib(resource.read_text(encoding="utf-8"))


def _accent(match: re.Match[str]) -> str:
    command = match.group("sym") or match.group("let")
    base = match.group("base").removeprefix("\\")
    return unicodedata.normalize("NFC", base + _ACCENTS[command])


def latex_to_text(text: str) -> str:
    """Convert the LaTeX in a BibTeX field to plain Unicode text."""
    result = _BRACED_SPECIAL.sub(lambda m: _SPECIAL_LETTERS[m.group(1)], text)
    result = _BRACED_ACCENT.sub(_accent, result)
    result = _BARE_ACCENT.sub(_accent, result)
    result = _BARE_SPECIAL.sub(lambda m: _SPECIAL_LETTERS[m.group(1)], result)
    for escaped, plain in (("_", "_"), ("&", "&"), ("%", "%"), ("$", "$"), ("#", "#")):
        result = result.replace("\\" + escaped, plain)
    result = result.replace("---", "\u2014").replace("--", "\u2013")
    result = result.replace("{", "").replace("}", "")
    return unicodedata.normalize("NFC", result)


def to_bibtex(refs: Iterable[Reference]) -> str:
    """Raw BibTeX entries joined by a blank line, with a trailing newline."""
    entries = [ref.raw for ref in refs]
    if not entries:
        return ""
    return "\n\n".join(entries) + "\n"


def _pages(pages: str) -> list[str]:
    for separator in ("--", "-"):
        if separator in pages:
            first, second = pages.split(separator, 1)
            return [first.strip(), second.strip()]
    return [pages.strip()]


def _ris_entry(ref: Reference) -> list[str]:
    fields = {name: latex_to_text(value).strip() for name, value in ref.fields.items()}
    lines = [f"TY  - {_RIS_TYPES.get(ref.entry_type, 'GEN')}"]
    author = fields.get("author", "")
    for raw_name in author.split(" and ") if author else ():
        author_name = raw_name.strip()
        if author_name:
            lines.append(f"AU  - {author_name}")
    for tag, field in (("TI", "title"), ("T2", "journal")):
        if fields.get(field):
            lines.append(f"{tag}  - {fields[field]}")
    if not fields.get("journal") and fields.get("booktitle"):
        lines.append(f"T2  - {fields['booktitle']}")
    for tag, field in (("PY", "year"), ("VL", "volume"), ("IS", "number")):
        if fields.get(field):
            lines.append(f"{tag}  - {fields[field]}")
    raw_pages = ref.fields.get("pages", "").strip()
    if raw_pages:
        parts = [latex_to_text(part).strip() for part in _pages(raw_pages)]
        if parts[0]:
            lines.append(f"SP  - {parts[0]}")
        if len(parts) > 1 and parts[1]:
            lines.append(f"EP  - {parts[1]}")
    for tag, field in (("PB", "publisher"), ("DO", "doi"), ("N1", "note")):
        if fields.get(field):
            lines.append(f"{tag}  - {fields[field]}")
    lines.append("ER  - ")
    return lines


def to_ris(refs: Iterable[Reference]) -> str:
    """RIS records (one per reference, separated by a blank line), with a trailing newline."""
    records = ["\n".join(_ris_entry(ref)) for ref in refs]
    if not records:
        return ""
    return "\n\n".join(records) + "\n"


def _authors(ref: Reference) -> list[str]:
    author = latex_to_text(ref.fields.get("author", "")).strip()
    if not author:
        return []
    return [name.strip() for name in author.split(" and ") if name.strip()]


def _surname(name: str) -> str:
    return name.split(",", 1)[0].strip()


def cite(ref: Reference) -> str:
    """Short citation: ``Savitzky, 1964``; ``A & B, 1964``; ``Barnes et al., 1989``."""
    authors = _authors(ref)
    year = latex_to_text(ref.fields.get("year", "")).strip()
    if not authors:
        label = ""
    elif len(authors) == 1:
        label = _surname(authors[0])
    elif len(authors) == 2 and authors[1] != "others":
        label = f"{_surname(authors[0])} & {_surname(authors[1])}"
    else:
        label = f"{_surname(authors[0])} et al."
    if label and year:
        return f"{label}, {year}"
    return label or year


def format_reference(ref: Reference) -> str:
    """APA-like one-line reference; missing parts are omitted."""
    fields = {name: latex_to_text(value).strip() for name, value in ref.fields.items()}
    parts: list[str] = []
    names = [name for name in _authors(ref) if name != "others"]
    author_text = ", ".join(names)
    if any(name == "others" for name in _authors(ref)):
        author_text = f"{author_text}, et al." if author_text else "et al."
    year = fields.get("year", "")
    if author_text and year:
        parts.append(f"{author_text} ({year}).")
    elif author_text:
        parts.append(f"{author_text}.")
    elif year:
        parts.append(f"({year}).")
    title = fields.get("title", "")
    if title:
        parts.append(title if title.endswith((".", "?", "!")) else f"{title}.")
    venue = fields.get("journal") or fields.get("booktitle") or ""
    volume = fields.get("volume", "")
    number = fields.get("number", "")
    pages = fields.get("pages", "")
    publisher = fields.get("publisher", "")
    if venue:
        line = venue
        if volume:
            line += f", {volume}"
            if number:
                line += f"({number})"
        elif number:
            line += f", {number}"
        if pages:
            line += f", {pages}"
        parts.append(f"{line}.")
    elif publisher:
        line = publisher
        if pages:
            line += f", {pages}"
        parts.append(f"{line}.")
    doi = fields.get("doi", "")
    if doi:
        parts.append(f"doi:{doi}")
    return " ".join(parts)


def get(keys: Iterable[str]) -> list[Reference]:
    """References for ``keys``, in order; ``KeyError`` naming the first unknown key."""
    refs = load_references()
    result: list[Reference] = []
    for key in keys:
        if key not in refs:
            raise KeyError(f"references.bib has no entry {key!r}")
        result.append(refs[key])
    return result
