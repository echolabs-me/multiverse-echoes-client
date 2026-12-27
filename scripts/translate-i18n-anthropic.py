#!/usr/bin/env python3
"""The client's one translation tool (R852).

It translates every catalogue that `i18n-catalogues.json` lists into the 20
languages `i18n-tone.yaml` describes. `claude-opus-5-6` translates, each value
sent with what it means and where it stands; `claude-sonnet-5-6` reads every
answer; and no answer is written that a check or the reader faults. The
workflow `.github/workflows/translate-client.yml` runs it with the
repository's key, and `docs/runbooks/translation-generation.md` says how.

What it reads, beside the catalogues (all in `client/scripts/`)
    i18n-tone.yaml              each language's register and form of address
    i18n-do-not-translate.yaml  names that stay in English everywhere
    i18n-notes.json             what an unclear English text means, the words
                                its translation must hold as they are, and the
                                texts whose translations it goes with
    i18n-plural-forms.json      the plural forms each language has
    i18n-glossary/en.json       the platform's terms: a catalogue, translated
                                first and given with every later question

What it writes
    each language's file of each catalogue, and i18n-sources/<locale>.json:
    for each value it translated, the first eight hex digits of the SHA-256
    of the English it was made from. A value whose digits are missing or
    differ is pending, so a changed English text asks for its translations
    again, and an answer that equals its English is not asked for again.

Modes
    (none)    translate what is pending
    --check   say what is pending, and call nothing
    --sync    give every language the keys and files the English has, a
              missing plural form from the language's own text and any other
              missing value in English, as one with a placeholder that the
              English has no longer, remove what the English no longer has,
              and call nothing
    --force   translate the chosen values whether pending or not: each is
              pending until an answer to it is accepted, and keeps its text
    --locale, --catalogue and --keys choose what is worked on. The glossary's
    pending terms are translated first whatever is chosen, and no other text
    is asked for while one of them is still pending. One English text with
    one note is asked for once: its answer is written to every key that has it.
    A term of the glossary that gets another translation makes every text
    that uses it pending, and so does a text for each one whose note names it.

Usage (the key is read from the environment variable `ANTHROPIC_API_KEY`,
never typed on a command line; `--check` and `--sync` need none)
    python client/scripts/translate-i18n-anthropic.py --check
    python client/scripts/translate-i18n-anthropic.py --sync
    python client/scripts/translate-i18n-anthropic.py --locale ja
    python client/scripts/translate-i18n-anthropic.py --catalogue client --keys moods.content --force

Exit codes
    0  finished, and nothing chosen is left pending
    1  the run could not start (no key, no SDK, a wrong argument or file), or
       it stopped because calls kept failing; what was finished is written
    2  finished, with values left pending, each named with why
"""
from __future__ import annotations

import argparse
import graphlib
import hashlib
import itertools
import json
import os
import re
import sys
import time
import unicodedata
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, NoReturn

import yaml

REPO = Path(__file__).resolve().parents[2]
SCRIPTS = Path("client/scripts")

# Every language but English. `config/default.toml`'s supported_locales, held
# equal by scripts/test_locale_lists.py.
LOCALES = [
    "zh-Hans", "zh-Hant", "hi", "es", "ar", "fr", "bn", "pt-BR", "ru", "ur",
    "id", "de", "ja", "vi", "tr", "ko", "tl", "it", "th", "ms",
]
RIGHT_TO_LEFT = ("ar", "ur")

# The letters of each language not written in Latin ones, by the start of
# their Unicode names.
SCRIPTS_OF = {
    "zh-Hans": ("CJK",), "zh-Hant": ("CJK",), "ja": ("CJK", "HIRAGANA", "KATAKANA"),
    "ko": ("HANGUL",), "hi": ("DEVANAGARI",), "bn": ("BENGALI",), "ar": ("ARABIC",),
    "ur": ("ARABIC",), "ru": ("CYRILLIC",), "th": ("THAI",),
}


@dataclass(frozen=True)
class Model:
    """A model and what it costs, in US dollars for a million tokens
    (https://platform.claude.com/docs/en/about-claude/pricing, 2026-12-23)."""

    name: str
    effort: str
    input: float
    output: float
    cache_write: float
    cache_read: float


TRANSLATOR = Model("claude-opus-5-6", "medium", input=4.0, output=20.0, cache_write=5.0, cache_read=0.20)
READER = Model("claude-sonnet-5-6", "medium", input=2.0, output=10.0, cache_write=2.5, cache_read=0.10)

# What one language may cost, in US dollars. A call that could pass it is not made.
LIMIT = 5.00

# The most one call carries: values, and characters of their English.
BATCH_VALUES = 40
BATCH_CHARACTERS = 5_000
# Room for the model's thinking, over twice the answer it is expected to give.
THINKING_TOKENS = 8_000
# Seconds for one try of a call, how many tries it has, and the seconds waited
# after the first that failed, which double. Never more than the last of these,
# whatever the API asks for. The SDK itself tries nothing again, since it would
# not say so, and each try can cost money.
SDK_TIMEOUT = 600.0
TRIES = 3
FIRST_WAIT = 10.0
LONGEST_WAIT = 60.0
# Calls that fail one after another before the language stops.
FAILED_CALLS = 3
# A value this short is translated before the longer ones, which may quote it.
SHORT_WORDS = 3


class ToolError(Exception):
    """A file or an argument the tool cannot work with: exit code 1."""


# ---------------------------------------------------------------------------
# The files it reads
# ---------------------------------------------------------------------------
def read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ToolError(f"{path}: {e}") from e


def _width(text: str) -> int:
    """How many columns `text` takes, as Prettier counts them."""
    return sum(
        0 if unicodedata.category(c) in ("Mn", "Me") else 2 if unicodedata.east_asian_width(c) in "WF" else 1
        for c in text
    )


def dump_json(node: Any) -> str:
    """`node` as Prettier writes a JSON file, since `npm run format:check`
    reads the client's: an object is always broken over lines, and an array
    is when it holds one, holds several arrays, or passes 80 columns."""

    def flat(value: Any) -> str | None:
        """`value` on one line, or None when it has to be broken."""
        if isinstance(value, dict):
            return None if value else "{}"
        if isinstance(value, list):
            if len(value) > 1 and all(isinstance(x, list) and len(x) > 1 for x in value):
                return None
            parts = [flat(x) for x in value]
            return None if None in parts else f"[{', '.join(p for p in parts if p is not None)}]"
        return json.dumps(value, ensure_ascii=False)

    def write(value: Any, indent: str, used: int) -> str:
        line = flat(value)
        if line is not None and (not isinstance(value, list) or used + _width(line) <= 80):
            return line
        inner = indent + "  "
        if isinstance(value, dict):
            rows = []
            for i, (key, child) in enumerate(value.items()):
                name = f"{inner}{json.dumps(key, ensure_ascii=False)}: "
                rows.append(name + write(child, inner, _width(name) + (i < len(value) - 1)))
            return "{\n" + ",\n".join(rows) + f"\n{indent}}}"
        rows = [inner + write(x, inner, len(inner) + (i < len(value) - 1)) for i, x in enumerate(value)]
        return "[\n" + ",\n".join(rows) + f"\n{indent}]"

    return write(node, "", 0) + "\n"


TONE_FIELDS = ("locale", "register", "dialect_variant", "notes")


def load_tone() -> dict[str, dict[str, str]]:
    """`i18n-tone.yaml`: an entry for English and for each language, each with
    the four fields as text."""
    path = REPO / SCRIPTS / "i18n-tone.yaml"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or set(data) != {"en", *LOCALES}:
        named = set(data) if isinstance(data, dict) else set()
        lost, unknown = sorted({"en", *LOCALES} - named), sorted(named - {"en", *LOCALES})
        raise ToolError(f"{path.name}: missing {lost}, not a language {unknown}")
    for locale, entry in data.items():
        for name in TONE_FIELDS:
            if not isinstance(entry, dict) or not isinstance(entry.get(name), str):
                raise ToolError(f"{path.name}: {locale} has no text for {name}")
        if entry["locale"] != locale:
            raise ToolError(f"{path.name}: {locale}'s locale field is {entry['locale']}")
    return data


NAME_SECTIONS = ("product_nouns", "brand_technical_terms", "shard_proper_nouns")


def load_names(path: Path | None = None) -> list[str]:
    """The names of `i18n-do-not-translate.yaml`, in the file's order within
    each section. `i18n-brand-words.js` reads the same words (R266)."""
    path = path or REPO / SCRIPTS / "i18n-do-not-translate.yaml"
    try:
        raw = path.read_text(encoding="utf-8")
        data = yaml.safe_load(raw)
        root = yaml.compose(raw, Loader=yaml.SafeLoader)
    except (UnicodeDecodeError, yaml.YAMLError) as e:
        raise ToolError(f"{path.name}: {e}") from e
    if not isinstance(data, dict) or not isinstance(root, yaml.MappingNode):
        raise ToolError(f"{path.name}: not a mapping of sections")
    # safe_load keeps the last copy of a repeated key and says nothing, which
    # would drop the words of every copy before it (R266.3).
    sections = [key.value for key, _ in root.value]
    if sorted(sections) != sorted(NAME_SECTIONS):
        raise ToolError(f"{path.name}: its sections are {sections}, not {list(NAME_SECTIONS)} once each")
    names: list[str] = []
    for section in NAME_SECTIONS:
        entries = data[section]
        if not isinstance(entries, list) or not entries:
            raise ToolError(f"{path.name}: {section} is not a list of names")
        for entry in entries:
            if not isinstance(entry, str) or not entry.strip():
                raise ToolError(f"{path.name}: {section} holds {entry!r}, which is no name")
            names.append(entry)
    return names


def load_plural_forms() -> dict[str, list[str]]:
    """Each language's plural forms, from `i18n-plural-forms.json`."""
    forms = read_json(REPO / SCRIPTS / "i18n-plural-forms.json")["forms"]
    if set(forms) != {"en", *LOCALES}:
        raise ToolError("i18n-plural-forms.json: `forms` does not hold English and each language")
    return dict(forms)


def load_plural_examples() -> dict[str, dict[str, list[float]]]:
    """Numbers that take each of a language's plural forms, from the same file."""
    return dict(read_json(REPO / SCRIPTS / "i18n-plural-forms.json")["examples"])


# ---------------------------------------------------------------------------
# Catalogues
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Value:
    """One text of one catalogue, as one language has to hold it."""

    catalogue: str
    key: str
    english: str
    # For a counted text, the key without its form, and the form.
    base: str = ""
    form: str = ""

    @property
    def name(self) -> tuple[str, str]:
        """What a note's `with` calls it, whichever its form."""
        return self.catalogue, self.base or self.key


@dataclass(frozen=True)
class Catalogue:
    """An entry of `i18n-catalogues.json`. `json` is one file of keys per
    language, and `template` one file per text and language, whose key is what
    `{text}` stands for in its path. `skip` names the keys of a JSON file that
    hold no text, as a block's `type`."""

    name: str
    kind: str
    english: str
    path: str
    skip: tuple[str, ...] = ()

    def english_tree(self) -> Any:
        if self.kind == "json":
            return read_json(REPO / self.english)
        tree = self._read_templates(self.english)
        if not tree:
            raise ToolError(f"{self.name}: no file is at {self.english}")
        return tree

    def _read_templates(self, pattern: str) -> dict[str, str]:
        before, after = pattern.split("{text}")
        return {
            path.relative_to(REPO).as_posix()[len(before) : len(before) + path_length]: path.read_text(encoding="utf-8")
            for path in sorted(REPO.glob(f"{before}*{after}"))
            for path_length in [len(path.relative_to(REPO).as_posix()) - len(before) - len(after)]
        }

    def values(self, locale: str, forms: dict[str, list[str]], tree: Any = None) -> dict[str, Value]:
        """What `locale` has to hold, by key, in the English's order."""
        found: dict[str, Value] = {}

        def walk(node: Any, prefix: str) -> None:
            pairs = node.items() if isinstance(node, dict) else enumerate(node)
            for name, child in pairs:
                key = f"{prefix}{name}"
                if isinstance(child, dict | list):
                    walk(child, f"{key}.")
                elif name in self.skip:
                    continue
                elif not isinstance(child, str):
                    raise ToolError(f"{self.name}: {key} is not a text")
                elif isinstance(node, dict) and (base := counted(node, str(name))):
                    whole = f"{prefix}{base}"
                    for form in forms[locale]:
                        english = node[f"{base}_{form}"] if f"{base}_{form}" in node else node[f"{base}_other"]
                        found[f"{whole}_{form}"] = Value(self.name, f"{whole}_{form}", english, whole, form)
                else:
                    found[key] = Value(self.name, key, child)

        walk(self.english_tree() if tree is None else tree, "")
        return found

    def held(self, locale: str) -> dict[str, str]:
        """The texts `locale` has today, by key: none when it has no file."""
        if self.kind == "template":
            return self._read_templates(self.path.replace("{locale}", locale))
        path = REPO / self.path.replace("{locale}", locale)
        held: dict[str, str] = {}

        def walk(node: Any, prefix: str) -> None:
            for name, child in node.items() if isinstance(node, dict) else enumerate(node):
                if isinstance(child, dict | list):
                    walk(child, f"{prefix}{name}.")
                elif isinstance(child, str):
                    held[f"{prefix}{name}"] = child

        if path.exists():
            walk(read_json(path), "")
        return held

    def write(self, locale: str, texts: dict[str, str], forms: dict[str, list[str]]) -> None:
        """Write `locale`'s files, holding `texts` and nothing else."""
        if self.kind == "template":
            for key, text in texts.items():
                _write(REPO / self.path.replace("{locale}", locale).replace("{text}", key), text)
            for key in self.held(locale).keys() - texts.keys():
                (REPO / self.path.replace("{locale}", locale).replace("{text}", key)).unlink()
            return

        def build(node: Any, prefix: str) -> Any:
            if isinstance(node, list):
                return [build(x, f"{prefix}{i}.") if isinstance(x, dict | list) else texts[f"{prefix}{i}"]
                        for i, x in enumerate(node)]
            built: dict[str, Any] = {}
            for name, child in node.items():
                if isinstance(child, dict | list):
                    built[name] = build(child, f"{prefix}{name}.")
                elif name in self.skip:
                    built[name] = child
                elif base := counted(node, name):
                    built.update({f"{base}_{form}": texts[f"{prefix}{base}_{form}"] for form in forms[locale]})
                else:
                    built[name] = texts[f"{prefix}{name}"]
            return built

        _write(REPO / self.path.replace("{locale}", locale), dump_json(build(self.english_tree(), "")))


def counted(node: dict[str, Any], name: str) -> str:
    """The base of `name` when the English counts it: `node` holds it as
    `<base>_one` and `<base>_other`. Empty when it does not."""
    match = re.fullmatch(r"(.+)_(?:one|other)", name)
    if match and f"{match[1]}_one" in node and f"{match[1]}_other" in node:
        if match[1] in node:
            raise ToolError(f"{match[1]} is counted and also stands without a form")
        return match[1]
    return ""


def _write(path: Path, text: str) -> None:
    """Write `text` when it differs from what `path` holds. It takes the
    file's place whole, so a run stopped in the middle leaves no half file."""
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    # In a folder git ignores, so that what a stopped run leaves there is not
    # taken for a translation, and at the file's own path there, since every
    # language has an email of the same name.
    part = REPO / ".tmp" / path.relative_to(REPO)
    part.parent.mkdir(parents=True, exist_ok=True)
    part.write_text(text, encoding="utf-8", newline="\n")
    part.replace(path)


def load_catalogues() -> list[Catalogue]:
    """`i18n-catalogues.json`, the one list of what is translated. The
    glossary is its first entry."""
    found: list[Catalogue] = []
    for entry in read_json(REPO / SCRIPTS / "i18n-catalogues.json"):
        catalogue = Catalogue(
            entry["name"], entry["kind"], entry["english"], entry["path"], tuple(entry.get("skip", []))
        )
        wants_text = catalogue.kind == "template"
        if (
            catalogue.kind not in ("json", "template")
            or (catalogue.english.count("{text}"), catalogue.path.count("{text}")) != (wants_text, wants_text)
            or "{locale}" not in catalogue.path
            or catalogue.name in [x.name for x in found]
        ):
            raise ToolError(f"i18n-catalogues.json: {catalogue.name} is in no form this tool knows, or is listed twice")
        found.append(catalogue)
    if not found or found[0].name != "glossary":
        raise ToolError("i18n-catalogues.json: its first catalogue is not the glossary")
    return found


@dataclass(frozen=True)
class Note:
    """What an English text means, words its translation holds as they are,
    of a glossary term its forms that do not begin as it does, and the texts
    whose translations it goes with, each its catalogue and its key."""

    note: str = ""
    keep: tuple[str, ...] = ()
    forms: tuple[str, ...] = ()
    named: tuple[tuple[str, str], ...] = ()


def load_notes() -> dict[str, dict[str, Note]]:
    """`i18n-notes.json`, by catalogue and key. A name in `with` is written
    `<catalogue>:<key>`."""

    def named(of: str, x: dict[str, Any]) -> tuple[tuple[str, str], ...]:
        found: list[tuple[str, str]] = []
        for name in x.get("with", []):
            catalogue, _, key = name.partition(":")
            if not (catalogue and key):
                raise ToolError(f"i18n-notes.json: {of} goes with {name}, not <catalogue>:<key>")
            found.append((catalogue, key))
        return tuple(found)

    return {
        catalogue: {
            key: Note(
                x.get("note", ""), tuple(x.get("keep", [])), tuple(x.get("forms", [])), named(f"{catalogue}: {key}", x)
            )
            for key, x in notes.items()
        }
        for catalogue, notes in read_json(REPO / SCRIPTS / "i18n-notes.json").items()
    }


def note_of(notes: dict[str, dict[str, Note]], value: Value) -> Note:
    """The note of `value`: its own key's, its counted text's, or that of
    the nearest group above it, written `<group>.*`. A group's note can name
    one of the group, which the others then go with, and not it with itself."""
    listed = notes.get(value.catalogue, {})
    parts = value.key.split(".")
    groups = [".".join(parts[:i]) + ".*" for i in range(len(parts) - 1, 0, -1)]
    for key in (value.key, value.base):
        if key in listed:
            return listed[key]
    for key in groups:
        if key in listed:
            note = listed[key]
            return replace(note, named=tuple(name for name in note.named if name != value.name))
    return Note()


def question_of(notes: dict[str, dict[str, Note]], value: Value) -> tuple[str, Note, tuple[str, ...]]:
    """What makes one question of several values: the same English with the
    same note. A plural form is always its own."""
    return value.english, note_of(notes, value), (value.catalogue, value.key) if value.form else ()


def quoting(notes: dict[str, dict[str, Note]], values: list[Value]) -> list[Value]:
    """Those of `values` that wait for the short texts they quote: the longer
    ones, but for the glossary's terms and each text that shares a term's
    question, which is asked before every other text."""
    terms = {question_of(notes, value) for value in values if value.catalogue == "glossary"}
    return [value for value in values if not is_short(value.english) and question_of(notes, value) not in terms]


def waits_of(notes: dict[str, dict[str, Note]], values: list[Value]) -> dict[Value, list[Value]]:
    """The others of `values` that each one waits for: those its note names,
    in each of their plural forms, and, as `quoting` says, the short ones it
    quotes. Two short texts can have the same English, and nothing says which
    of them is quoted, so it waits for both. The texts of one question wait
    for the same ones."""
    named: dict[tuple[str, str], list[Value]] = {}
    short: dict[str, list[Value]] = {}
    for value in values:
        named.setdefault(value.name, []).append(value)
        if is_short(value.english):
            short.setdefault(value.english, []).append(value)
    waits = {value: [x for name in note_of(notes, value).named for x in named[name]] for value in values}
    for value in quoting(notes, values):
        waits[value] += [x for english in quoted(value.english) for x in short.get(english, [])]
    return waits


def check_named(notes: dict[str, dict[str, Note]], catalogues: list[Catalogue], forms: dict[str, list[str]]) -> None:
    """Raise for a name in a note's `with` that no text has, and for texts
    that would wait for each other for ever: a ring of names, or of names and
    quotes, or a glossary term that names a text which waits for the whole
    glossary. They are looked for in every plural form any language has: the
    note of a counted text can reach only a form that English has not."""
    every = {"en": sorted({form for of in forms.values() for form in of})}
    values = [value for catalogue in catalogues for value in catalogue.values("en", every).values()]
    known = {value.name for value in values}
    for catalogue, listed in notes.items():
        for key, note in listed.items():
            for name in note.named:
                if name not in known:
                    raise ToolError(f"i18n-notes.json: {catalogue}: {key} goes with {':'.join(name)}, which is no text")
                if catalogue == "glossary" != name[0]:
                    raise ToolError(f"i18n-notes.json: the term {key} goes with {':'.join(name)}, which is no term")
    try:
        graphlib.TopologicalSorter(waits_of(notes, values)).prepare()
    except graphlib.CycleError as e:
        ring = " and ".join(f"{value.catalogue}:{value.key}" for value in e.args[1][1:])
        raise ToolError(f"i18n-notes.json: these texts wait for each other: {ring}") from e


# ---------------------------------------------------------------------------
# What a translation was made from
# ---------------------------------------------------------------------------
Record = dict[str, dict[str, str]]


def digest(english: str) -> str:
    return hashlib.sha256(english.encode()).hexdigest()[:8]


def record_path(locale: str) -> Path:
    return REPO / SCRIPTS / "i18n-sources" / f"{locale}.json"


def load_record(locale: str) -> Record:
    path = record_path(locale)
    return read_json(path) if path.exists() else {}


def fits(value: Value, text: str) -> bool:
    """Whether `text` can stand where `value` is shown: it is not empty, and
    each placeholder and Tera tag in it is one the English has. A counted
    text is always given its `count`."""

    def filled(text: str) -> set[str]:
        return {re.sub(r"\s+", "", token) for token in re.findall(r"\{\{.*?\}\}|\{%.*?%\}", text, re.DOTALL)}

    given = filled(value.english) | ({"{{count}}"} if value.form else set())
    return text.strip() != "" and filled(text) <= given


def synced(
    values: dict[str, Value], held: dict[str, str], record: dict[str, str]
) -> tuple[dict[str, str], dict[str, str]]:
    """The texts a language holds once it has the English's keys and no
    others, and the record that goes with them.

    A plural form it lacks is copied from its own text, the one without a
    form first, since that is what its readers are shown today, then `_other`.
    A text with a placeholder its English has not, as after a rename, would
    show the reader the placeholder's name, so it is not kept.
    A text in a list has no key of its own, only its place, so one the English
    moved is found again by the digits of what it was made from. Anything
    else that is missing is written in English. None of these is recorded, so
    each is pending.
    """
    texts: dict[str, str] = {}
    kept: dict[str, str] = {}
    in_lists = {key for key in values if re.search(r"(?:^|\.)\d+(?:\.|$)", key)}
    made_from = {record[key]: key for key in record if key in held and re.search(r"(?:^|\.)\d+(?:\.|$)", key)}
    stands_now = {digest(values[key].english) for key in in_lists}
    for key, value in values.items():
        want = digest(value.english)
        if key in in_lists and record.get(key) != want:
            if want in made_from:
                texts[key], kept[key] = held[made_from[want]], want
                continue
            if record.get(key) in stands_now:
                texts[key] = value.english
                continue
        if fits(value, held.get(key, "")):
            texts[key] = held[key]
            if key in record:
                kept[key] = record[key]
        else:
            own = [held[k] for k in (value.base, f"{value.base}_other") if value.base and fits(value, held.get(k, ""))]
            texts[key] = own[0] if own else value.english
    return texts, kept


# ---------------------------------------------------------------------------
# Checks on an answer
# ---------------------------------------------------------------------------
_TOKENS = re.compile(
    r"\{\{.*?\}\}|\{%.*?%\}|\{#.*?#\}|</?[A-Za-z][^>]*>|<![^>]*>|(?<=\])\([^)\s]*\)|\*\*|`", re.DOTALL
)
_SEPARATED = re.compile(r"(?<=\d)[.,\u066b\u066c'’](?=\d)")
# A space, plain, thin or a no-break one of either width, also stands between
# two numbers, so it separates only groups of three digits after a first one of
# at most three: `95 000`, and not `2026 500`.
_SPACES = r"[ \u00a0\u2009\u202f]"
_SPACED = re.compile(rf"(?<!\d)(?<!\d[.,\u066b\u066c'’])\d{{1,3}}(?:{_SPACES}\d{{3}})+(?!\d)")
_MONTHS = (
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December",
)


def tokens(text: str) -> Counter[str]:
    """The placeholders, tags, Tera tokens, link targets and marks of bold and
    code in `text`. An email's `<html>` counts as itself whatever it says,
    since the tool writes it."""
    return Counter(re.sub(r"^<html\b.*>$", "<html>", token, flags=re.DOTALL) for token in _TOKENS.findall(text))


def numbers(text: str) -> Counter[str]:
    """The numbers written in `text`, in any language's digits, without their
    separators."""
    plain = _TOKENS.sub("\n", text)  # a line break, since a space can stand inside a number
    plain = "".join(str(unicodedata.digit(c)) if unicodedata.category(c) == "Nd" else c for c in plain)
    plain = _SPACED.sub(lambda found: re.sub(_SPACES, "", found[0]), plain)
    return Counter(re.findall(r"\d+", _SEPARATED.sub("", plain)))


def contains_word(text: str, word: str) -> bool:
    """Whether `text` has `word` whole, not inside a longer one, as
    `containsWord` in `i18n-brand-words.js` reads it."""
    return re.search(rf"(?<![^\W_]){re.escape(word)}(?![^\W_])", text) is not None


def written_in(text: str, locale: str) -> bool:
    return any(c.isalpha() and unicodedata.name(c, "").startswith(SCRIPTS_OF[locale]) for c in text)


def _difference(lost: Counter[str], added: Counter[str]) -> str:
    return f"lost {sorted(lost.elements())}, added {sorted(added.elements())}"


def faults(english: str, answer: str, locale: str, names: list[str], keep: tuple[str, ...]) -> list[str]:
    """What is wrong with `answer`, each in a sentence. None when it passes."""
    found: list[str] = []
    if not answer.strip():
        return ["It has no text."]
    if "\ufffd" in answer:
        found.append("It holds a replacement character, so a letter was lost.")
    lost, added = tokens(english) - tokens(answer), tokens(answer) - tokens(english)
    if lost or added:
        found.append(f"Its placeholders and tags differ: {_difference(lost, added)}.")
    said = numbers(english)
    lost, added = said - numbers(answer), numbers(answer) - said
    # A language may write a named month as its number, and again where it
    # says the month again.
    for month, name in enumerate(_MONTHS, start=1):
        if contains_word(english, name):
            added.pop(str(month), None)
    # A language may say a thing again where English says "it" or joins two
    # words to one, and its number with it: only another number is a fault.
    added = Counter({number: times for number, times in added.items() if times > 0 and number not in said})
    if lost or added:
        found.append(f"Its numbers differ: {_difference(lost, added)}.")
    needed = [word for word in (*(n for n in names if contains_word(english, n)), *keep) if word not in answer]
    if needed:
        found.append(f"These words have to stand in it as they are: {', '.join(dict.fromkeys(needed))}.")
    if locale in SCRIPTS_OF and not written_in(answer, locale):
        rest = _TOKENS.sub(" ", english)
        for word in sorted({*names, *keep}, key=len, reverse=True):
            rest = rest.replace(word, " ")
        if re.search(r"[^\W\d_]", rest):
            found.append("It has no word in the language's own letters.")
    return found


def finished(english: str, answer: str, locale: str) -> str:
    """`answer` with the English's white space around it, and an email's
    `<html>` tag as the language needs it."""
    text = answer.strip()
    if text:
        text = english[: len(english) - len(english.lstrip())] + text + english[len(english.rstrip()) :]
    direction = ' dir="rtl"' if locale in RIGHT_TO_LEFT else ""
    return re.sub(r"<html\b[^>]*>", f'<html lang="{locale}"{direction}>', text)


# ---------------------------------------------------------------------------
# Questions
# ---------------------------------------------------------------------------
@dataclass
class Question:
    """One English text with one meaning, and every value that holds it."""

    values: list[Value]
    note: Note
    beside: dict[str, str]
    source: list[str]
    plural: str = ""
    quoted: dict[str, list[str]] = field(default_factory=dict)
    fault: str = ""

    @property
    def english(self) -> str:
        return self.values[0].english

    @property
    def names(self) -> list[str]:
        return [f"{value.catalogue}: {value.key}" for value in self.values]

    def asked(self, number: int) -> dict[str, Any]:
        """What the translator is sent for it, without what is empty."""
        sent: dict[str, Any] = {
            "id": number,
            "english": self.english,
            "keys": self.names,
            "note": self.note.note,
            "keep": list(self.note.keep),
            "plural": self.plural,
            "beside": self.beside,
            "source": self.source,
            "quotes": self.quoted,
            "fault": self.fault,
        }
        return {name: x for name, x in sent.items() if x or name == "id"}

    def read(self, number: int, answer: str) -> dict[str, Any]:
        """What the reader is sent for it."""
        sent = self.asked(number)
        for name in ("beside", "source", "fault"):
            sent.pop(name, None)
        return {**sent, "answer": answer}


def form_text(value: Value, examples: dict[str, list[float]]) -> str:
    """Which plural form `value` is, with the numbers that take it in the
    language. Nothing for a text that has no forms."""
    if not value.form:
        return ""
    numbers = ", ".join(str(number) for number in examples[value.form])
    return (
        f"the form `{value.form}` of {value.base}, as the language's plural rules (CLDR) choose it; "
        f"numbers that take it: {numbers}"
    )


def source_lines() -> dict[str, list[str]]:
    """The first two lines of the client's source that name each quoted text
    in the form of a key."""
    found: dict[str, list[str]] = {}
    root = REPO / "client" / "src"
    for path in sorted(p for p in root.rglob("*") if p.suffix in (".ts", ".tsx")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for name in dict.fromkeys(re.findall(r"""['"`]([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)['"`]""", line)):
                lines = found.setdefault(name, [])
                if len(lines) < 2:
                    lines.append(f"{path.relative_to(root).as_posix()}:{number}: {line.strip()[:120]}")
    return found


def beside(value: Value, values: dict[str, Value]) -> dict[str, str]:
    """Up to three keys on each side of `value` in its group, with their
    English. In a list the group is the whole section, and of texts that are
    numbered themselves, all of them."""
    parts = value.key.split(".")
    depth = min(next((i for i, part in enumerate(parts) if part.isdigit()), len(parts)) + 1, len(parts) - 1)
    group = [
        v
        for v in values.values()
        if v.key.split(".")[:depth] == parts[:depth] and (v.key == value.key or not value.base or v.base != value.base)
    ]
    at = next(i for i, v in enumerate(group) if v.key == value.key)
    near = group[max(0, at - 3) : at] + group[at + 1 : at + 4]
    return {v.key.split(".", depth)[-1]: v.english[:80] for v in near}


# ---------------------------------------------------------------------------
# Prompts
# ---------------------------------------------------------------------------
_ABOUT = """\
Multiverse Echoes is an autonomous life simulation platform. A person makes an \
Echo, an AI version of themselves from a "what if", which lives on its own in a \
themed world called a Shard. The person watches, nudges and talks to it, and \
never controls it. It is never called a game, a virtual world or a social network."""


def _language(locale: str, tone: dict[str, str]) -> str:
    return (
        f"The language: {locale}, {tone['dialect_variant']}\n"
        f"The register: {tone['register']}\n"
        f"{tone['notes'].strip()}\n"
        "One form of address is used in every text, the one described here."
    )


def _shared(locale: str, tone: dict[str, str], names: list[str], glossary: str) -> str:
    return (
        f"{_ABOUT}\n\n{_language(locale, tone)}\n\n"
        f"Names that stay in English, in Latin letters, unchanged in every sentence: {'; '.join(names)}. "
        "Where grammar asks for another form of such a name, word the sentence so that the name stays as it is.\n\n"
        + (
            "The glossary. Each of these terms is translated this way everywhere, inflected as the sentence "
            f"needs:\n{glossary}\n\n"
            if glossary
            else ""
        )
    )


def translator_prompt(locale: str, tone: dict[str, str], names: list[str], glossary: str) -> str:
    return _shared(locale, tone, names, glossary) + """\
You translate the platform's texts from English, as a native speaker who writes \
its interface. You are given a JSON list of texts. For each: its `english`; its \
`keys`, which say where it stands; `beside`, the texts next to it; `source`, \
lines of code that show it; `note`, what it means; `keep`, words your \
translation holds exactly as they are; `plural`, the plural form it is; \
`quotes`, how a button, a label or a term that it names or goes with is \
translated, to be said the same way; and `fault`, what was wrong with an earlier translation of it. What is \
missing is empty.

- Translate the meaning the text has in its place, not the word alone. A button \
says what it does, and a label stays as short as the English.
- Every placeholder (`{{name}}`, `{{count, number}}`), tag (`<strong>`), \
template mark (`{% if … %}`), link target and mark of bold or code appears in \
the translation exactly as in the English, as often as there. Text inside a \
placeholder or tag is not translated.
- Numbers stay numbers, the same ones. A number the English writes as a word \
stays a word.
- Quotation marks, ellipses and punctuation follow the language.
- Nothing is explained, added or left out.

Answer with every `id` once, and its translation as `text`."""


def reader_prompt(locale: str, tone: dict[str, str], names: list[str], glossary: str) -> str:
    return _shared(locale, tone, names, glossary) + """\
You check translations of the platform's texts, as a native speaker. You are \
given a JSON list. For each text: its `english`; its `keys`, which say where it \
stands; `note`, what it means; `keep`, words that have to stand as they are; \
`plural`, the plural form it is; `quotes`, how a button, a label or a term that \
it names or goes with is translated elsewhere; and `answer`, the translation.

Report a translation only when it is wrong: it says something else than the \
English does in its place, it loses or adds a meaning, it uses another form of \
address than the one described, it has a mistake in grammar or spelling, it is \
the wrong plural form, or it renders a glossary term another way. Another good \
wording is not a fault, nor is a translation that rightly equals its English.

Answer with the faulty ones alone, each `id` with its `fault` in one sentence \
that says what is wrong and what would be right. Answer with an empty list when \
none is wrong."""


def _schema(rows: str, text: str) -> dict[str, Any]:
    row = {
        "type": "object",
        "properties": {"id": {"type": "integer"}, text: {"type": "string"}},
        "required": ["id", text],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {rows: {"type": "array", "items": row}},
        "required": [rows],
        "additionalProperties": False,
    }


# ---------------------------------------------------------------------------
# Calls
# ---------------------------------------------------------------------------
class NoAnswer(Exception):
    """The call was answered with nothing that can be used, and says why."""


class LimitReached(Exception):
    """The next call could pass the language's limit."""


class CallsFail(Exception):
    """Calls failed one after another, so the language stops."""


class GlossaryPending(Exception):
    """A term of the glossary has no accepted translation, so the texts that
    are to be given the whole glossary wait."""


def is_worth_another_try(error: Exception) -> bool:
    """Whether a failed call can pass when it is sent again as it is: it got
    no answer, or one that says to wait, or the API's own error."""
    status = getattr(error, "status_code", None)
    return status is None or status in (408, 409, 429) or not 400 <= status < 500


def wait_before(again: int, error: Exception) -> float:
    """Seconds to wait before try `again`, counted from 1: what the API's
    answer asks for, else twice as long each time."""
    headers = getattr(getattr(error, "response", None), "headers", {})
    try:
        asked = float(headers.get("retry-after", ""))
    except ValueError:
        asked = -1
    return min(asked if asked >= 0 else FIRST_WAIT * 2 ** (again - 1), LONGEST_WAIT)


class Api:
    """The API for one language, and what it has cost."""

    def __init__(self, client: Any) -> None:
        self.client = client
        self.spent = 0.0
        # Calls that failed in a row, by model: while one model fails, what
        # the other answers is of no use.
        self.failed: Counter[str] = Counter()

    def ask(
        self, model: Model, system: str, items: list[dict[str, Any]], rows: str, text: str, expected: int
    ) -> dict[int, str]:
        """Send `items` and return, by id, what each of the answer's `rows`
        says as its `text`.

        Raises NoAnswer for an answer that was refused, cut short or not in
        the form asked for, or a call that failed at each of its tries.
        """
        user = json.dumps(items, ensure_ascii=False, indent=1)
        most = THINKING_TOKENS + 2 * expected
        # A token is at least two bytes of these texts, so this is over what
        # the call can cost. A call that fails says nothing of what it cost,
        # so it counts as all of that.
        could = (len((system + user).encode()) / 2 * model.cache_write + most * model.output) / 1e6
        request = {
            "model": model.name,
            "max_tokens": most,
            "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            "messages": [{"role": "user", "content": user}],
            "output_config": {
                "effort": model.effort,
                "format": {"type": "json_schema", "schema": _schema(rows, text)},
            },
        }
        message = self._send(model, request, could)
        if message.stop_reason == "schema_enforcement_failed":
            message = self._send(model, request, could)
        if message.stop_reason != "end_turn":
            raise NoAnswer(f"{model.name} stopped with {message.stop_reason}")
        return self._rows(model, message, rows, text, {item["id"] for item in items})

    def _send(self, model: Model, request: dict[str, Any], could: float) -> Any:
        """The message `request` is answered with, in at most `TRIES` tries.
        Each try is one request, is made only when the limit has room for the
        `could` dollars it may cost, and is counted."""
        for again in itertools.count(1):
            if self.spent + could > LIMIT:
                raise LimitReached(f"stopped at ${self.spent:.2f}: the next call could pass the ${LIMIT:.2f} limit")
            try:
                with self.client.messages.stream(**request) as stream:
                    message = stream.get_final_message()
            except BaseException as e:  # the SDK's own errors, the network's, and a stop
                self.spent += could
                if not isinstance(e, Exception):
                    raise
                if again < TRIES and is_worth_another_try(e):
                    time.sleep(wait_before(again, e))
                    continue
                why = f"{type(e).__name__}: {e}"
                self.failed[model.name] += 1
                if self.failed[model.name] >= FAILED_CALLS:
                    raise CallsFail(
                        f"{FAILED_CALLS} calls to {model.name} failed in a row, the last with {why}"
                    ) from e
                raise NoAnswer(f"the call to {model.name} failed: {why}") from e
            self.failed[model.name] = 0
            self._add(model, message.usage)
            return message

    def _add(self, model: Model, usage: Any) -> None:
        self.spent += (
            usage.input_tokens * model.input
            + usage.output_tokens * model.output
            + (usage.cache_creation_input_tokens or 0) * model.cache_write
            + (usage.cache_read_input_tokens or 0) * model.cache_read
        ) / 1e6

    @staticmethod
    def _rows(model: Model, message: Any, rows: str, text: str, sent: set[int]) -> dict[int, str]:
        # An answer may begin with thinking, so its text is found by type.
        texts = [block.text for block in message.content if block.type == "text"]
        try:
            answered = json.loads(texts[-1])[rows]
            found = {row["id"]: row[text] for row in answered}
        except (IndexError, KeyError, TypeError, json.JSONDecodeError) as e:
            raise NoAnswer(f"{model.name}'s answer is not in the form asked for ({type(e).__name__})") from e
        if len(found) != len(answered) or not found.keys() <= sent:
            raise NoAnswer(f"{model.name}'s answer names a text twice, or one it was not sent")
        return found


# ---------------------------------------------------------------------------
# One language
# ---------------------------------------------------------------------------
class Language:
    """One language's catalogues, and the work on them."""

    def __init__(self, locale: str, project: Project) -> None:
        self.locale = locale
        self.project = project
        self.values: dict[str, dict[str, Value]] = {}
        self.texts: dict[str, dict[str, str]] = {}
        self.record: Record = {}
        record = load_record(locale)
        for catalogue in project.catalogues:
            values = catalogue.values(locale, project.forms)
            self.values[catalogue.name] = values
            self.texts[catalogue.name], self.record[catalogue.name] = synced(
                values, catalogue.held(locale), record.get(catalogue.name, {})
            )
        # What is pending when the run starts, as a term just added to the
        # glossary is: no finished text was made with its translation.
        self.new = {(value.catalogue, value.key) for value in self.pending()}
        # The texts each one waits for, and those that wait for each.
        every = [value for values in self.values.values() for value in values.values()]
        self.waits = waits_of(project.notes, every)
        self.given: dict[Value, list[Value]] = {value: [] for value in every}
        for value, others in self.waits.items():
            for other in others:
                self.given[other].append(value)
        # The values by the name a note's `with` has for them, and the short
        # ones by their English.
        self.named: dict[tuple[str, str], list[Value]] = {}
        self.short: dict[str, list[Value]] = {}
        for value in every:
            self.named.setdefault(value.name, []).append(value)
            if is_short(value.english):
                self.short.setdefault(value.english, []).append(value)
        # Why each value that was asked for and not written is still pending.
        self.left: dict[str, str] = {}
        self.written = 0

    def is_pending(self, value: Value) -> bool:
        return self.record[value.catalogue].get(value.key) != digest(value.english)

    def pending(self) -> list[Value]:
        return [value for values in self.values.values() for value in values.values() if self.is_pending(value)]

    def save(self) -> None:
        for catalogue in self.project.catalogues:
            catalogue.write(self.locale, self.texts[catalogue.name], self.project.forms)
        record = {name: dict(sorted(made.items())) for name, made in self.record.items() if made}
        if record or record_path(self.locale).exists():
            _write(record_path(self.locale), dump_json(record))

    def accept(self, question: Question, text: str) -> None:
        for value in question.values:
            if (value.catalogue, value.key) in self.new or self.texts[value.catalogue][value.key] != text:
                self.outdate(value)
        for value in question.values:
            self.texts[value.catalogue][value.key] = text
            self.record[value.catalogue][value.key] = digest(value.english)
        self.written += len(question.values)

    def outdate(self, given: Value) -> None:
        """Make every text that was given `given`'s translation pending: it was
        made with another one, or before there was one. A glossary term's is
        given to each text that uses it, and any text's to those that wait for
        it (`waits_of`)."""
        for value in self.given[given]:
            self.record[value.catalogue].pop(value.key, None)
        if given.catalogue != "glossary":
            return
        words = (given.english, *note_of(self.project.notes, given).forms)
        for name, values in self.values.items():
            for value in values.values() if name != "glossary" else ():
                if any(uses(value.english, word) for word in words):
                    self.record[name].pop(value.key, None)

    def glossary(self) -> str:
        """The terms translated so far, each with its meaning."""
        return "\n".join(
            f"- {value.english} ({note_of(self.project.notes, value).note}): {self.texts['glossary'][value.key]}"
            for value in self.values["glossary"].values()
            if not self.is_pending(value)
        )

    def groups(self) -> list[tuple[Note, list[Value]]]:
        """The values by the question that asks for them (`question_of`)."""
        found: dict[Any, tuple[Note, list[Value]]] = {}
        for values in self.values.values():
            for value in values.values():
                question = question_of(self.project.notes, value)
                found.setdefault(question, (question[1], []))[1].append(value)
        return list(found.values())

    def forget(self, wanted: Callable[[Value], bool]) -> None:
        """Make the `wanted` values pending, with every other that shares a
        question with one. Each keeps its text until an answer is accepted, so
        one whose answer never is stays pending for the next run."""
        for _, members in self.groups():
            if any(wanted(value) for value in members):
                for value in members:
                    self.record[value.catalogue].pop(value.key, None)

    def questions(self, wanted: Callable[[Value], bool]) -> list[Question]:
        """What has to be asked for the `wanted` values that are pending. A
        value whose question another key has had answered takes that answer
        unasked, but not while the question waits for another text, whose
        translation may not be the one that answer goes with. Those are all
        given first, since one can make pending a text whose question was
        looked at before it. Once is enough: `outdate` makes the values of a
        question pending together, but for a term whose question other texts
        share. No call wants both a term and those, and they are looked at
        with the glossary, before each text that waits for them."""
        groups = self.groups()
        for note, members in groups:
            waiting = [v for v in members if wanted(v) and self.is_pending(v)]
            done = next((v for v in members if not self.is_pending(v)), None)
            if waiting and done and not self.late(note, members):
                self.accept(Question(waiting, note, {}, []), self.texts[done.catalogue][done.key])
        asked: list[Question] = []
        for note, members in groups:
            values = [v for v in members if self.is_pending(v)]
            if not any(map(wanted, values)):
                continue
            first = values[0]
            lines = [line for v in values for line in self.project.source.get(v.base or v.key, [])]
            near = beside(first, self.values[first.catalogue])
            plural = form_text(first, self.project.examples[self.locale])
            asked.append(Question(values, note, near, list(dict.fromkeys(lines)), plural))
        return asked

    def late(self, note: Note, values: list[Value]) -> str:
        """Why a question of `values` has to wait: the texts it waits for that
        are still pending. Empty when there is none."""
        late = [value for value in self.waits[values[0]] if self.is_pending(value)]
        named = dict.fromkeys(":".join(value.name) for value in late if value.name in note.named)
        short = dict.fromkeys(value.english for value in late if value.name not in note.named)
        why = [f"it quotes {', '.join(short)}"] if short else []
        why += [f"it goes with {', '.join(named)}"] if named else []
        return f"{' and '.join(why)}, still pending" if why else ""

    def ready(self, questions: list[Question]) -> tuple[list[Question], list[tuple[Question, str]]]:
        """Give each question the translations it goes with: of the short
        texts it quotes, and of the texts its note names. Returns those that
        wait for none (`late`), and the others with what each waits for. A
        glossary term is given only what its note names, since it is asked
        before every other text."""
        ready: list[Question] = []
        waiting: list[tuple[Question, str]] = []
        for question in questions:
            term = any(value.catalogue == "glossary" for value in question.values)
            given = [] if term else [v for english in quoted(question.english) for v in self.short.get(english, [])]
            given += [v for name in question.note.named for v in self.named[name]]
            question.quoted = {}
            for value in (v for v in given if not self.is_pending(v)):
                texts, text = question.quoted.setdefault(value.english, []), self.texts[value.catalogue][value.key]
                if text not in texts:
                    texts.append(text)
            why = self.late(question.note, question.values)
            if why:
                waiting.append((question, why))
            else:
                ready.append(question)
        return ready, waiting

    def _settled(self, ready: list[Question]) -> list[Question]:
        """The `ready` questions that wait for no other of them, however many
        texts stand between: a new answer for that one can make a text between
        them pending, and then those that go with it, which would be asked for
        twice."""
        asked = {value for question in ready for value in question.values}

        def waits(question: Question) -> bool:
            seen: set[Value] = set()
            left = [other for value in question.values for other in self.waits[value]]
            while left:
                other = left.pop()
                if other in asked:
                    return True
                if other not in seen:
                    seen.add(other)
                    left += self.waits[other]
            return False

        return [question for question in ready if not waits(question)]

    def _passes(
        self, api: Api, wanted: Callable[[Value], bool], tone: dict[str, str], names: list[str], glossary: str
    ) -> None:
        """Ask for the `wanted` values that are pending, in as many passes as
        it takes: a text is asked for once each one it waits for is accepted
        and will not be asked for again in this run, the short ones of a pass
        before the longer. They are looked for again before each pass, since a
        new answer makes the texts that go with it pending. A text that was
        asked for and not accepted is not asked for again, and one that still
        waits at the end is left with why."""
        while True:
            open_ = [q for q in self.questions(wanted) if not self.left.keys() & set(q.names)]
            ready, waiting = self.ready(open_)
            if not ready:
                break
            settled = self._settled(ready)
            self._run(api, [q for q in settled if is_short(q.english)] or settled, tone, names, glossary)
        for question, why in waiting:
            self.leave(question, why)

    def translate(self, api: Api, chosen: Chosen) -> None:
        """Translate what `chosen` names: the glossary's pending terms, then
        the other texts, each of the two in the order `_passes` gives. Written
        after each list that was read, since a run can be stopped at any time.

        Raises GlossaryPending when a term is left pending and there are
        other texts to ask for: one made without that term would be recorded
        as finished, and never be asked for again with it."""
        tone, names = self.project.tone[self.locale], self.project.names
        if chosen.force:
            self.forget(chosen.has)
            self.save()  # so that a run stopped now leaves them pending
        self._passes(api, lambda v: v.catalogue == "glossary", tone, names, "")
        glossary = self.glossary()
        questions = self.questions(lambda v: v.catalogue != "glossary" and chosen.has(v))
        self.save()  # what was taken from an answer already had
        terms = sum(self.is_pending(value) for value in self.values["glossary"].values())
        if terms and questions:
            raise GlossaryPending(f"stopped after the glossary: {terms} of its terms still pending, and texts need all")
        self._passes(api, lambda v: v.catalogue != "glossary" and chosen.has(v), tone, names, glossary)

    def _run(self, api: Api, questions: list[Question], tone: dict[str, str], names: list[str], glossary: str) -> None:
        ask = translator_prompt(self.locale, tone, names, glossary)
        read = reader_prompt(self.locale, tone, names, glossary)
        for batch in batches(questions):
            faulty = self._batch(api, batch, ask, read)
            for question, fault in faulty:
                question.fault = fault
            again = self._batch(api, [question for question, _ in faulty], ask, read)
            for question, fault in again:
                self.leave(question, f"faulted twice: {fault}")

    def leave(self, question: Question, why: str) -> None:
        self.left.update(dict.fromkeys(question.names, why))

    def _batch(self, api: Api, questions: list[Question], ask: str, read: str) -> list[tuple[Question, str]]:
        """Ask for `questions`, check and read what comes, and accept what
        nothing faults. Returns the faulted ones, each with its fault. One
        that was not answered, or not read, is left with why."""
        found: list[tuple[Question, str]] = []
        to_read: list[tuple[Question, str]] = []
        asked = {i: question.asked(i) for i, question in enumerate(questions)}
        expected = {i: len(question.english) for i, question in enumerate(questions)}
        answers: dict[int, str] = {}
        for ids, said, why in self._ask(api, TRANSLATOR, ask, asked, "translations", "text", expected):
            answers |= said
            for i in ids if why else ():
                self.leave(questions[i], f"not answered: {why}")
                del asked[i]
        for i in asked:
            question = questions[i]
            text = finished(question.english, answers.get(i, ""), self.locale)
            wrong = faults(question.english, text, self.locale, self.project.names, question.note.keep)
            if wrong:
                found.append((question, " ".join(wrong)))
            else:
                to_read.append((question, text))
        sent = {i: question.read(i, text) for i, (question, text) in enumerate(to_read)}
        # Each list is accepted and written as it is read, before the next is
        # sent, so a stop at a later one loses nothing that was read.
        for ids, said, why in self._ask(api, READER, read, sent, "faults", "fault", dict.fromkeys(sent, 60)):
            for i in ids:
                question, text = to_read[i]
                if why:
                    self.leave(question, f"not read: {why}")
                elif i in said:
                    found.append((question, said[i]))
                else:
                    self.accept(question, text)
            self.save()
        return found

    def _ask(
        self,
        api: Api,
        model: Model,
        system: str,
        sent: dict[int, dict[str, Any]],
        rows: str,
        text: str,
        expected: dict[int, int],
    ) -> Iterator[tuple[list[int], dict[int, str], str]]:
        """Ask `model` about each text in `sent`, and give, for each list that
        was settled: its ids, what the model says of them by id, and why it
        got no answer, empty when it got one. A list that gets none is sent
        again as two halves, down to one text, since one text can spoil a
        list. A call that failed is not: it has had its tries."""
        if not sent:
            return
        ids = list(sent)
        try:
            said = api.ask(model, system, list(sent.values()), rows, text, sum(expected[i] for i in sent))
        except NoAnswer as e:
            if len(sent) == 1 or api.failed[model.name]:
                yield ids, {}, str(e)
                return
        else:
            yield ids, said, ""
            return
        for half in (ids[: len(ids) // 2], ids[len(ids) // 2 :]):
            yield from self._ask(api, model, system, {i: sent[i] for i in half}, rows, text, expected)


def uses(english: str, term: str) -> bool:
    """Whether `english` has a word that begins as `term` does, so that its
    plural and its other forms count: `hibernat` is in `Hibernating`. What
    stands between a term's words is not compared: `What if` is `what-if`."""
    stem = r"[\W_]+".join(re.findall(r"[^\W_]+", re.sub(r"(?<=\w{3})[ey]$", "", term)))
    return re.search(rf"(?<![^\W_]){stem}", english, re.IGNORECASE) is not None


def quoted(english: str) -> list[str]:
    """What `english` has in quotation marks or in bold, as a button's name."""
    pairs = re.findall(r"""["“«]([^"“”«»]+)["”»]|<strong>([^<]+)</strong>""", english)
    return [x for pair in pairs for x in pair if x]


def is_short(english: str) -> bool:
    return len(english.split()) <= SHORT_WORDS


def batches(questions: list[Question]) -> Iterator[list[Question]]:
    batch: list[Question] = []
    size = 0
    for question in questions:
        if batch and (len(batch) == BATCH_VALUES or size + len(question.english) > BATCH_CHARACTERS):
            yield batch
            batch, size = [], 0
        batch.append(question)
        size += len(question.english)
    if batch:
        yield batch


# ---------------------------------------------------------------------------
# A run
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Chosen:
    """Which values a run works on: every one, unless it is given
    catalogues or keys. A counted text's key without its form is each form's."""

    catalogues: set[str] | None = None
    keys: set[str] | None = None
    force: bool = False

    def has(self, value: Value) -> bool:
        return (self.catalogues is None or value.catalogue in self.catalogues) and (
            self.keys is None or value.key in self.keys or (value.base != "" and value.base in self.keys)
        )


class Project:
    """The files every language shares."""

    def __init__(self) -> None:
        self.catalogues = load_catalogues()
        self.forms = load_plural_forms()
        self.examples = load_plural_examples()
        self.names = load_names()
        self.tone = load_tone()
        self.notes = load_notes()
        self.source = source_lines()
        check_named(self.notes, self.catalogues, self.forms)

    def choose(self, catalogues: str | None, keys: str | None, force: bool) -> Chosen:
        """The choice an argument list makes. A name nothing has is an error."""

        def listed(text: str | None) -> set[str] | None:
            return None if text is None else {x.strip() for x in text.split(",") if x.strip()}

        chosen = Chosen(listed(catalogues), listed(keys), force)
        for name in chosen.catalogues or ():
            if name not in [x.name for x in self.catalogues]:
                raise ToolError(f"--catalogue: {name} is not in i18n-catalogues.json")
        # A plural form is a key when any language has it.
        known: set[str] = set()
        for locale in ("en", *LOCALES) if chosen.keys else ():
            for catalogue in self.catalogues:
                if chosen.catalogues is None or catalogue.name in chosen.catalogues:
                    for value in catalogue.values(locale, self.forms).values():
                        known |= {value.key, value.base}
        unknown = sorted((chosen.keys or set()) - known)
        if unknown or chosen.keys == set() or chosen.catalogues == set():
            raise ToolError(f"--keys and --catalogue: nothing is named {unknown or 'at all'}")
        return chosen


def summary(line: str) -> None:
    """Print `line`, and add it to a GitHub Actions run's summary."""
    print(line)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8", newline="\n") as f:
            f.write(f"{line}\n")


def by_catalogue(values: Iterable[Value]) -> str:
    return ", ".join(f"{name} {count}" for name, count in Counter(v.catalogue for v in values).items())


def mode_check(project: Project, locales: list[str], chosen: Chosen) -> int:
    total = 0
    for locale in locales:
        waiting = [value for value in Language(locale, project).pending() if chosen.has(value)]
        total += len(waiting)
        print(f"{locale}: {len(waiting)} pending" + (f" ({by_catalogue(waiting)})" if waiting else ""))
    return 2 if total else 0


def mode_sync(project: Project, locales: list[str]) -> int:
    for locale in locales:
        Language(locale, project).save()
    print(f"{len(locales)} languages hold the English's keys, files and forms.")
    return 0


def mode_translate(project: Project, client: Any, locales: list[str], chosen: Chosen) -> int:
    code = 0
    for locale in locales:
        language = Language(locale, project)
        api = Api(client)
        stopped = ""
        try:
            language.translate(api, chosen)
        except (LimitReached, GlossaryPending) as e:
            stopped = str(e)
        except CallsFail as e:
            stopped, code = str(e), 1
        except KeyboardInterrupt:
            stopped = "stopped from outside, by a cancel or the step's time limit"
            raise
        finally:
            language.save()
            waiting = [value for value in language.pending() if chosen.has(value)]
            summary(
                f"- `{locale}`: {language.written} written, {len(waiting)} left pending, ${api.spent:.2f}"
                + (f"; {stopped}" if stopped else "")
            )
            for name, why in language.left.items():
                summary(f"  - {name}: {why}")
        if (waiting or language.left) and code == 0:
            code = 2
    return code


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
class _Parser(argparse.ArgumentParser):
    """argparse ends a usage error with exit code 2, which here says that the
    run finished; a wrong argument is this tool's code 1."""

    def error(self, message: str) -> NoReturn:
        self.print_usage(sys.stderr)
        self.exit(1, f"{self.prog}: error: {message}\n")


def connect() -> Any:
    """The API's client. No key, or no SDK, is an error."""
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise ToolError(
            "ANTHROPIC_API_KEY is not set in the environment. "
            "docs/runbooks/translation-generation.md says where it is kept"
        )
    try:
        from anthropic import Anthropic
    except ImportError as e:
        raise ToolError(
            f"the anthropic SDK cannot be imported ({e}). Install client/scripts/requirements-translate.txt"
        ) from e
    return Anthropic(timeout=SDK_TIMEOUT, max_retries=0)


def main() -> None:
    parser = _Parser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="say what is pending, and call nothing")
    mode.add_argument("--sync", action="store_true", help="give every language the English's keys, and call nothing")
    mode.add_argument("--force", action="store_true", help="translate the chosen values whether pending or not")
    parser.add_argument("--locale", choices=LOCALES, metavar="LOCALE", help="one language, such as ja (default: all)")
    parser.add_argument("--catalogue", help="catalogues of i18n-catalogues.json, with commas between")
    parser.add_argument("--keys", help="keys, with commas between")
    args = parser.parse_args()
    if args.sync and (args.catalogue is not None or args.keys is not None):
        parser.error("--catalogue and --keys go with --check, --force or a plain run")
    locales = [args.locale] if args.locale else LOCALES
    try:
        project = Project()
        if args.sync:
            code = mode_sync(project, locales)
        elif args.check:
            code = mode_check(project, locales, project.choose(args.catalogue, args.keys, False))
        else:
            chosen = project.choose(args.catalogue, args.keys, args.force)
            code = mode_translate(project, connect(), locales, chosen)
    except ToolError as e:
        print(f"FATAL: {e}", file=sys.stderr)
        code = 1
    sys.exit(code)


if __name__ == "__main__":
    main()
