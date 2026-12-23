#!/usr/bin/env python3
"""Translate UI i18n keys via the Anthropic API (claude-opus-4-7).

Capacity-fallback adapter for `translate-i18n.py`. Activate when the
B200 / Gemma sidecar is unavailable (capacity-queued, scheduling hold,
infra outage). Same CLI surface, same translation contract — the
network-call layer and the exit codes differ. The workflow
`.github/workflows/translate-client.yml` runs it with the repository's
key (R841).

When to prefer this adapter
    The Gemma sidecar path (`translate-i18n.py`) remains the primary
    option: free, self-hosted, no per-fan-out cost. This adapter is
    the documented fallback when waiting on B200 capacity would block
    a commit on the i18n parity gate. Trade-off: cents-per-fan-out via
    the Anthropic API + an external dependency, against zero-second
    availability.

Contract preserved from `translate-i18n.py`
    - Identical placeholder-preservation rules ({name}, <Tag>, %s/%d/%i/%f)
    - Identical idempotent-fill semantics (target value missing OR equal
      to the English source ⇒ translate)
    - Identical tone-YAML schema validation at startup; tone is APPLIED
      to the system prompt for each Anthropic call (the Gemma sidecar
      applies tone internally; here we apply it client-side)
    - Identical key-set diff logic (only translates pending keys)
    - Identical output: in-place writes to `client/src/locales/<locale>.json`
      with UTF-8, 2-space indent, trailing newline, `ensure_ascii=False`
    - Identical CLI surface: `--check`, `--test`, `--force`, `--locale`,
      `--verbose`
    - Identical checks and retries, through translate-i18n.py's own
      `apply_checked` (R297.3): a translation with no text in it,
      whose placeholders do not match, or that loses a brand word, is
      retried up to 3 times, and a retry that raises counts as one. A value that still fails a check
      keeps the English placeholder, is named on stderr with what failed,
      and makes the exit code 2 when every locale finished

Backend differences
    - No HTTP sidecar, no `/health` probe — `ANTHROPIC_API_KEY` env var
      check at startup; refuses to run if unset (no fallback)
    - At most `BATCH_SIZE` pending strings a call, each batch one
      JSON-array round-trip (R841.1). An answer cut at the output limit,
      or one that is not the list asked for, is asked for again as two
      halves, down to one value; one whose list still does not parse is
      asked for as plain text, which no quote in the answer can break. A
      cut answer to one value, or any other failed call, fails its locale
      whole, and the locale's file is written once, after its last batch,
      so a failure leaves it as it was
    - A value the model answers with its English text ("OK", a brand
      name) is listed and left, and fails nothing. It is still equal to
      the English, so the next run asks for it again
    - In a GitHub Actions run (`GITHUB_STEP_SUMMARY` set), each locale's
      counts are added to the run's summary
    - `claude-opus-4-7` (Opus, not Sonnet — translation is one-shot
      quality-sensitive work; cost differential is sub-dollar even at
      full fan-out)

Modes
    Identical to `translate-i18n.py`. See that script's docstring for
    full mode descriptions.

Usage (the key is read from the environment variable `ANTHROPIC_API_KEY`,
never typed on a command line; `--check` needs none)
    python client/scripts/translate-i18n-anthropic.py
    python client/scripts/translate-i18n-anthropic.py --force
    python client/scripts/translate-i18n-anthropic.py --locale ja
    python client/scripts/translate-i18n-anthropic.py --check
    python client/scripts/translate-i18n-anthropic.py --test

Exit codes
    0  every locale finished
    1  a locale failed and its file is as it was, or nothing ran: the
       key is unset, the SDK cannot be imported, or an argument is wrong
    2  every locale finished, and the checks put some values back to
       their English (named on stderr)
    `--check` and `--test` answer 2 when they find something, as
    translate-i18n.py's do.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, NoReturn

# Reuse the shared helpers from translate-i18n.py rather than
# duplicating them. translate-i18n.py is a CLI script (hyphenated
# filename) so we load it via importlib under a synthetic module
# name — same pattern as test_translate_i18n.py uses for its tests.
THIS_DIR = Path(__file__).resolve().parent
SIBLING_PATH = THIS_DIR / "translate-i18n.py"


def _load_sibling_module() -> Any:
    # Reuse the instance already registered (by an earlier import of this
    # adapter, or by test_translate_i18n.py), so the helpers re-exported here
    # are the same objects as sys.modules["translate_i18n"]'s.
    loaded = sys.modules.get("translate_i18n")
    if loaded is not None:
        return loaded
    spec = importlib.util.spec_from_file_location("translate_i18n", SIBLING_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load module spec for {SIBLING_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["translate_i18n"] = module
    spec.loader.exec_module(module)
    return module


_sibling = _load_sibling_module()

# Re-export the constants + pure helpers that this adapter mirrors.
# Aliasing here keeps the rest of the file readable while preserving
# the "single source of truth lives in translate-i18n.py" invariant.
SIDECAR_LOCALES = _sibling.SIDECAR_LOCALES
TONE_REQUIRED_FIELDS = _sibling.TONE_REQUIRED_FIELDS
extract_placeholders = _sibling.extract_placeholders
placeholders_match = _sibling.placeholders_match
lost_terms = _sibling.lost_terms
# The checked retry both routes go through (R297.3).
apply_checked = _sibling.apply_checked
report_kept_english = _sibling.report_kept_english
load_tone_yaml = _sibling.load_tone_yaml
collect_pairs = _sibling.collect_pairs
set_at_path = _sibling.set_at_path
needs_translation = _sibling.needs_translation
write_locale = _sibling.write_locale
# The word list has one reader, shared with the Gemma route (R256.1, R266.3).
DO_NOT_TRANSLATE_YAML = _sibling.DO_NOT_TRANSLATE_YAML
DO_NOT_TRANSLATE_REQUIRED_SECTIONS = _sibling.DO_NOT_TRANSLATE_REQUIRED_SECTIONS
load_do_not_translate = _sibling.load_do_not_translate
flatten_do_not_translate = _sibling.flatten_do_not_translate

ROOT = Path(__file__).resolve().parent.parent
LOCALES_DIR = ROOT / "src" / "locales"
EN_LOCALE = LOCALES_DIR / "en.json"

# Anthropic model. Opus 4.7 chosen over Sonnet 4.6 because translation
# is one-shot quality-sensitive work — placeholder-preservation rate is
# the metric that matters, and Opus handles the placeholder-fidelity
# instruction better. Cost differential at full fan-out (20 locales ×
# ~20 strings) is sub-dollar.
MODEL = "claude-opus-4-7"

# The most values one call carries (R841.1).
BATCH_SIZE = 50

# Per-call max output tokens. An answer cut here is asked for again as
# two halves, so the limit bounds a call and loses nothing (R841.1).
MAX_TOKENS = 16_000

# Anthropic SDK timeout (per call), in seconds: long enough for an answer
# of MAX_TOKENS.
SDK_TIMEOUT = 600.0


# ---------------------------------------------------------------------------
# Anthropic SDK plumbing
# ---------------------------------------------------------------------------
def _import_anthropic() -> Any:
    """Import the `anthropic` SDK or surface a precise error.

    Kept as a function (not a module-level import) so the test suite
    can mock the SDK via `sys.modules['anthropic']` without triggering
    a real-network import path during test discovery.
    """
    try:
        from anthropic import Anthropic
    except ImportError as e:
        print(
            f"FATAL: anthropic SDK import failed: {e}\n"
            "Install with: pip install -r client/scripts/requirements.txt",
            file=sys.stderr,
        )
        sys.exit(1)
    return Anthropic


def _ensure_api_key() -> None:
    """Refuse to run unless ANTHROPIC_API_KEY is set. No fallback."""
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print(
            "FATAL: ANTHROPIC_API_KEY is not set in the environment. "
            "docs/runbooks/translation-generation.md says where it is kept.",
            file=sys.stderr,
        )
        sys.exit(1)


# ---------------------------------------------------------------------------
# Prompt construction
# ---------------------------------------------------------------------------
def build_system_prompt(
    locale: str,
    tone_entry: dict[str, str],
    do_not_translate: list[str] | None = None,
) -> str:
    """Compose the system prompt for one locale.

    Encodes the placeholder-preservation invariant in the same multiset
    terms `placeholders_match` checks, the locale-specific tone
    guidance from i18n-tone.yaml, AND a CRITICAL do-not-translate
    vocabulary list (product nouns, brand technical terms, shard
    proper nouns) that must appear verbatim in every translation
    regardless of locale. The Gemma sidecar embeds equivalent rules
    internally; this adapter ships them client-side because we control
    the prompt directly.

    `do_not_translate` is the flattened list from
    `flatten_do_not_translate(load_do_not_translate())`. When None,
    the do-not-translate section is omitted (used by the legacy test
    fixtures that predate the YAML config; production code always
    passes a populated list).
    """
    dnt_block = ""
    if do_not_translate:
        joined = "\n".join(f"  - {term}" for term in do_not_translate)
        dnt_block = (
            f"CRITICAL: DO-NOT-TRANSLATE VOCABULARY\n"
            f"  The following terms must appear VERBATIM in your output,\n"
            f"  in their listed Latin / English form, in every locale.\n"
            f"  Never translate, never transliterate, never pluralise\n"
            f"  these terms differently from their listed form. They\n"
            f"  are product nouns, brand names, and proper nouns that\n"
            f"  define the product's identity across all locales:\n"
            f"{joined}\n"
            f"  If you encounter any of these terms in the source text,\n"
            f"  output them EXACTLY as listed. This rule overrides the\n"
            f"  voice/tone guidance below — preserve brand identity\n"
            f"  even if the locale's natural register would localise\n"
            f"  the term.\n\n"
            f"PLURAL FORM PRESERVATION\n"
            f"  Source plural forms of brand terms (e.g. 'Echoes' rather\n"
            f"  than 'Echo', 'Shards' rather than 'Shard') MUST be\n"
            f"  preserved verbatim in your output, even when the target\n"
            f"  locale's natural grammar suggests a singular form would\n"
            f"  be more idiomatic. If the locale's quantifier construction\n"
            f"  (French 'aucun', Italian 'nessun', Portuguese 'nenhum',\n"
            f"  Spanish 'ningún', etc.) would naturally pair with a\n"
            f"  singular noun, RESTRUCTURE the sentence to use a\n"
            f"  different construction that accepts plural.\n"
            f"  Examples of acceptable restructuring:\n"
            f"    Source EN:    'No public Echoes yet.'\n"
            f"    GOOD FR:      \"Pas encore d'Echoes publics.\"  (use 'pas de')\n"
            f"    GOOD IT:      'Non ci sono ancora Echoes pubblici.'\n"
            f"    GOOD PT-BR:   'Ainda não há Echoes públicos.'\n"
            f"    GOOD ES:      'Aún no hay Echoes públicos.'\n"
            f"    BAD (avoid):  'Aucun Echo public…' or 'Nessun Echo…'\n"
            f"                  (mismatched grammar — collapses Echoes→Echo)\n"
            f"  The principle: brand identity (preserve the literal source\n"
            f"  form of brand vocabulary including pluralisation) takes\n"
            f"  priority over natural-locale-grammar preferences.\n"
            f"  Restructure the non-brand portion of the sentence as\n"
            f"  needed.\n\n"
        )
    return (
        f"You are a professional translator translating UI strings from "
        f"English into {locale}.\n\n"
        f"{dnt_block}"
        f"VOICE & TONE\n"
        f"  Register:        {tone_entry['register']}\n"
        f"  Dialect variant: {tone_entry['dialect_variant']}\n"
        f"  Notes:           {tone_entry['notes'].strip()}\n\n"
        f"PLACEHOLDER PRESERVATION RULES\n"
        f"  Each input string may contain placeholders in three forms:\n"
        f"    - {{name}}       i18next named interpolation (most common)\n"
        f"    - <Tag></Tag>    JSX inline formatting tags\n"
        f"    - %s %d %i %f    printf-style tokens\n"
        f"  Every placeholder MUST appear in the translation EXACTLY as\n"
        f"  it appears in the source — same spelling, same case, same\n"
        f"  punctuation. Do not translate placeholder contents. Do not\n"
        f"  add or drop placeholders. Do not reorder repeated placeholders\n"
        f"  beyond what target-language grammar requires.\n\n"
        f"OUTPUT RULES\n"
        f"  Translation must be production-grade UI copy in {locale} that\n"
        f"  reads naturally to a native speaker of the target dialect.\n"
        f"  Do not add explanatory text, markdown, or commentary.\n"
    )


def build_user_prompt_batch(strings: list[str]) -> str:
    """Compose the user prompt asking for a JSON array of translations.

    Returns a prompt asking the model to emit ONLY a JSON array of N
    translated strings, in the same order as the input. The caller
    parses the response with `parse_json_array_response`.
    """
    indexed = "\n".join(f"  {i}: {s!r}" for i, s in enumerate(strings))
    n = len(strings)
    return (
        f"Translate these {n} English UI strings.\n\n"
        f"INPUT (numbered for reference; do NOT echo numbers in the output):\n"
        f"{indexed}\n\n"
        f"OUTPUT FORMAT\n"
        f"  Return ONLY a single JSON array of {n} translated strings, in\n"
        f"  the same order as the inputs. No commentary, no markdown\n"
        f"  fences, no surrounding text. Example shape:\n"
        f"    [\"translation 0\", \"translation 1\", ...]\n"
    )


def build_user_prompt_single(text: str) -> str:
    """Compose the user prompt for one string alone.

    Used for `--test`, for a value whose list does not parse, and when a
    translation fails a check: a tighter, single-string prompt usually
    recovers the placeholder, as in translate-i18n.py's `translate_single`.
    The answer is the text itself.
    """
    return (
        f"Translate this single English UI string. Return ONLY the\n"
        f"translated string: no markdown, no commentary. Keep quotation\n"
        f"marks that are in the string, and add none around it.\n\n"
        f"{text}"
    )


# ---------------------------------------------------------------------------
# Response parsing
# ---------------------------------------------------------------------------
_FENCE_RE = re.compile(r"^```(?:json)?\s*\n(.*?)\n```\s*$", re.DOTALL)


def _strip_markdown_fence(raw: str) -> str:
    """Strip ```json ... ``` fences if a model wraps its JSON output.

    The system prompt forbids fences, but defensive parsing avoids a
    whole-locale failure on a single instruction-following lapse.
    """
    s = raw.strip()
    m = _FENCE_RE.match(s)
    if m:
        return m.group(1).strip()
    return s


def parse_json_array_response(raw: str, expected_n: int) -> list[str]:
    """Parse a JSON array of `expected_n` strings out of the model's text.

    Raises `ValueError` with a precise diagnostic on any of:
      - Markdown-stripped payload doesn't parse as JSON
      - Parsed payload isn't a list
      - List length != expected_n
      - Any element isn't a string
    """
    cleaned = _strip_markdown_fence(raw)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as e:
        raise ValueError(
            f"response is not valid JSON: {e.msg} (line {e.lineno}, col {e.colno}). "
            f"first 200 chars: {cleaned[:200]!r}"
        ) from e
    if not isinstance(parsed, list):
        raise ValueError(
            f"response JSON is {type(parsed).__name__}, expected list of {expected_n} strings"
        )
    if len(parsed) != expected_n:
        raise ValueError(
            f"response array length {len(parsed)} != expected {expected_n}"
        )
    out: list[str] = []
    for i, item in enumerate(parsed):
        if not isinstance(item, str):
            raise ValueError(
                f"response array item {i} is {type(item).__name__}, expected str"
            )
        out.append(item)
    return out


# ---------------------------------------------------------------------------
# Anthropic transport
# ---------------------------------------------------------------------------
class TruncatedAnswer(ValueError):
    """The answer reached MAX_TOKENS, so it is cut."""


def _ask(client: Any, system: str, user: str) -> str:
    """One `messages.create` round-trip. Returns the text of an answer the
    model finished, and raises for any other (R841.1)."""
    response = client.messages.create(
        model=MODEL,
        max_tokens=MAX_TOKENS,
        system=system,
        messages=[{"role": "user", "content": user}],
    )
    if response.stop_reason == "max_tokens":
        raise TruncatedAnswer(f"the answer was cut at {MAX_TOKENS} tokens")
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"the model stopped with stop_reason {response.stop_reason!r}")
    if not response.content:
        raise RuntimeError("Anthropic response.content is empty")
    text: str = response.content[0].text
    return text


def translate_batch_anthropic(
    client: Any,
    items: list[str],
    target_locale: str,
    tone_entry: dict[str, str],
    do_not_translate: list[str] | None,
) -> list[str]:
    """Translate `items` in one call, or in two halves when the answer is
    cut or is not the list asked for, down to one value (R841.1). When
    the list of one value is not one either, the value is asked for as
    plain text: the model can write an unescaped quote inside a list, and
    writes it again when asked for the same list.

    Returns the translations in the order of `items`, one for each. Raises
    when a call fails, when an answer stops for any other reason, and when
    one value alone has no whole answer; the caller fails the locale.
    """
    system = build_system_prompt(target_locale, tone_entry, do_not_translate)
    try:
        raw = _ask(client, system, build_user_prompt_batch(items))
        return parse_json_array_response(raw, expected_n=len(items))
    except TruncatedAnswer:
        if len(items) == 1:
            raise
    except ValueError:  # not a list of len(items) strings
        if len(items) == 1:
            return [translate_single_anthropic(client, items[0], target_locale, tone_entry, do_not_translate)]
    middle = len(items) // 2
    return [
        translated
        for half in (items[:middle], items[middle:])
        for translated in translate_batch_anthropic(
            client, half, target_locale, tone_entry, do_not_translate
        )
    ]


def translate_single_anthropic(
    client: Any,
    text: str,
    target_locale: str,
    tone_entry: dict[str, str],
    do_not_translate: list[str] | None,
) -> str:
    """Single-string Anthropic round-trip. Used for `--test`, for retries, and for a value whose list does not parse."""
    system = build_system_prompt(target_locale, tone_entry, do_not_translate)
    return _ask(client, system, build_user_prompt_single(text)).strip()


# ---------------------------------------------------------------------------
# Locale-level translation orchestration
# ---------------------------------------------------------------------------
def translate_locale(
    client: Any,
    target_locale: str,
    en_data: dict,
    target_data: dict,
    tones: dict[str, dict[str, str]],
    force: bool,
    do_not_translate: list[str] | None,
    key_filter: set[str] | None = None,
) -> dict:
    """Translate one locale. Mutates `target_data` in place.

    `key_filter`, when provided, restricts translation to the listed
    dotted-path keys (e.g. {"userProfile.echoesHeading", ...}). All
    other keys are skipped regardless of force / idempotent-fill mode.
    Used by --keys for scoped re-translation (Rule #14 fold-in for
    the brand-term recovery path — re-translates a small subset of
    keys without touching the other ~1240).

    Returns a result dict with the shape translate-i18n.py uses, and
    `as_english`: the paths of the values the model answered with their
    English text (R841.1).
    """
    pending: list[tuple[list, str]] = []
    for path, en_text, tgt_text in collect_pairs(en_data, target_data):
        if key_filter is not None:
            dotted = ".".join(str(p) for p in path)
            if dotted not in key_filter:
                continue
        if force or needs_translation(en_text, tgt_text):
            pending.append((path, en_text))

    if not pending:
        return {
            "status": "ok",
            "count": 0,
            "elapsed_s": 0.0,
            "skipped": True,
            "kept_english": [],
            "as_english": [],
        }

    paths = [p for p, _ in pending]
    texts = [t for _, t in pending]
    tone_entry = tones[target_locale]

    start = time.monotonic()
    translated: list[str] = []
    try:
        for i in range(0, len(texts), BATCH_SIZE):
            translated += translate_batch_anthropic(
                client, texts[i : i + BATCH_SIZE], target_locale, tone_entry, do_not_translate
            )
    except Exception as e:  # noqa: BLE001 — any failure reported as-is, no partial write
        return {"status": "failed", "error": f"{type(e).__name__}: {e}", "count": len(texts)}

    elapsed = time.monotonic() - start

    kept_english = apply_checked(
        target_data,
        paths,
        texts,
        translated,
        do_not_translate or [],
        lambda text: translate_single_anthropic(
            client, text, target_locale, tone_entry, do_not_translate
        ),
    )

    put_back = [path for path, _ in kept_english]
    still_english = {
        tuple(path) for path, en_text, tgt_text in collect_pairs(en_data, target_data) if en_text == tgt_text
    }
    as_english = [path for path in paths if tuple(path) in still_english and path not in put_back]

    return {
        "status": "ok",
        "count": len(texts),
        "elapsed_s": round(elapsed, 1),
        "kept_english": kept_english,
        "as_english": as_english,
    }


def write_run_summary(line: str) -> None:
    """Add `line` to the GitHub Actions run's summary. Outside a run, where
    `GITHUB_STEP_SUMMARY` is not set, there is none to write to."""
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8", newline="\n") as f:
            f.write(f"{line}\n")


# ---------------------------------------------------------------------------
# Modes
# ---------------------------------------------------------------------------
def mode_check(en_data: dict) -> int:
    """Identical to translate-i18n.py — pure-helper-based, no API call."""
    return _sibling.mode_check(en_data)


def mode_test(
    client: Any,
    tones: dict[str, dict[str, str]],
    do_not_translate: list[str],
) -> int:
    """Translate 3 canonical placeholder-bearing strings into all 20
    non-English locales, assert placeholder preservation, brand
    words kept (R256.2) and non-empty output. Mirrors translate-i18n.py's
    mode_test."""
    canonical = [
        ("named-placeholder", "Hello {name}, welcome to Multiverse Echoes."),
        ("jsx-tag", "<strong>Important:</strong> please review your settings."),
        ("printf", "Created %d Echoes today."),
    ]

    failures: list[tuple[str, str, str]] = []
    for locale in SIDECAR_LOCALES:
        tone_entry = tones[locale]
        for label, src in canonical:
            print(f"[{locale:9}] {label:20} ... ", end="", flush=True)
            try:
                translated = translate_single_anthropic(
                    client, src, locale, tone_entry, do_not_translate
                )
            except Exception as e:  # noqa: BLE001
                print(f"FAIL ({type(e).__name__}: {e})")
                failures.append((locale, label, str(e)))
                continue

            if not translated.strip():
                print("FAIL (empty translation)")
                failures.append((locale, label, "empty translation"))
                continue
            if not placeholders_match(src, translated):
                expected = extract_placeholders(src)
                actual = extract_placeholders(translated)
                print(f"FAIL (placeholder drift: expected={expected} actual={actual})")
                failures.append(
                    (locale, label, f"placeholder drift expected={expected} actual={actual}")
                )
                continue
            lost = lost_terms(src, translated, do_not_translate)
            if lost:
                print(f"FAIL (brand words lost: {lost})")
                failures.append((locale, label, f"brand words lost {lost}"))
                continue
            print("OK")

    if failures:
        print(f"\nFAILURES ({len(failures)}):", file=sys.stderr)
        for locale, label, err in failures:
            print(f"  {locale} [{label}]: {err}", file=sys.stderr)
        return 2
    total_pairs = len(SIDECAR_LOCALES) * len(canonical)
    print(
        f"\nAll {total_pairs} (locale × canonical) pairs translated with placeholder "
        f"parity and brand words kept."
    )
    return 0


def mode_translate(
    client: Any,
    tones: dict[str, dict[str, str]],
    do_not_translate: list[str],
    force: bool,
    target_locales: list[str],
    key_filter: set[str] | None = None,
) -> int:
    """Default + --force + --locale + --keys paths. Mirrors
    translate-i18n.py with the addition of `--keys` for scoped
    re-translation, and answers the exit codes this file's docstring
    lists (R841.1)."""
    en_data = json.loads(EN_LOCALE.read_text(encoding="utf-8"))

    failures: list[tuple[str, str]] = []
    kept_english: list[tuple[str, list, str]] = []
    as_english: list[tuple[str, list]] = []
    total_strings = 0
    total_elapsed = 0.0

    def fail(locale: str, error: str) -> None:
        print(f"FAIL: {error}")
        failures.append((locale, error))
        write_run_summary(f"- `{locale}`: failed, its file is as it was: {error}")

    for locale in target_locales:
        print(f"  {locale:9} -> ... ", end="", flush=True)
        path = LOCALES_DIR / f"{locale}.json"
        if not path.exists():
            fail(locale, f"locale file {path.name} not found")
            continue
        target_data = json.loads(path.read_text(encoding="utf-8"))
        result = translate_locale(
            client,
            locale,
            en_data,
            target_data,
            tones,
            force=force,
            do_not_translate=do_not_translate,
            key_filter=key_filter,
        )

        if result.get("skipped"):
            print("OK (no pending keys)")
            write_run_summary(f"- `{locale}`: 0 pending")
            continue
        if result["status"] != "ok":
            fail(locale, f"{result['count']} pending, {result['error']}")
            continue

        write_result = write_locale(locale, target_data)
        if write_result["status"] != "ok":
            fail(locale, f"{result['count']} pending, {write_result['error']}")
            continue

        total_strings += result["count"]
        total_elapsed += result["elapsed_s"]
        for path_, failure in result["kept_english"]:
            kept_english.append((locale, path_, failure))
        as_english += [(locale, path_) for path_ in result["as_english"]]
        print(f"OK ({result['count']} strs, {result['elapsed_s']:>5.1f}s, {write_result['size']:>7} B)")
        put_back, unchanged = len(result["kept_english"]), len(result["as_english"])
        write_run_summary(
            f"- `{locale}`: {result['count']} pending, "
            f"{result['count'] - put_back - unchanged} translated, "
            f"{put_back} put back to English, {unchanged} answered as their English"
        )

    print(f"\nTotal: {total_strings} strings translated in {total_elapsed:.1f}s wall time")
    if as_english:
        print(f"Answered with their English text, and left ({len(as_english)}):")
        for locale, key_path in as_english:
            print(f"  {locale} {'.'.join(str(p) for p in key_path)}")
    report_kept_english(kept_english)
    if failures:
        print(f"\nFAILURES ({len(failures)}):", file=sys.stderr)
        for locale, err in failures:
            print(f"  {locale}: {err}", file=sys.stderr)
        return 1
    return 2 if kept_english else 0


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
class _Parser(argparse.ArgumentParser):
    """argparse ends a usage error with exit code 2, which here says that
    every locale finished; a wrong argument is this script's code 1."""

    def error(self, message: str) -> NoReturn:
        self.print_usage(sys.stderr)
        self.exit(1, f"{self.prog}: error: {message}\n")


def main() -> None:
    ap = _Parser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    mode_group = ap.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--check",
        action="store_true",
        help="Dry-run; exit non-zero if any locale has English-equal values.",
    )
    mode_group.add_argument(
        "--test",
        action="store_true",
        help="Translate 3 canonical strings × 20 locales, assert preservation.",
    )
    mode_group.add_argument(
        "--force",
        action="store_true",
        help="Overwrite all non-English values with fresh translations.",
    )
    ap.add_argument(
        "--locale",
        default=None,
        help="Restrict to one target locale (e.g. ja). Default: all 20 non-en.",
    )
    ap.add_argument(
        "--keys",
        default=None,
        help=(
            "Restrict translation to a comma-separated list of dotted-path "
            "keys (e.g. userProfile.echoesHeading,userProfile.foundingEcho). "
            "Combine with --force to retranslate even non-English values "
            "for the listed keys. Used by Lane E Commit 2's brand-term "
            "recovery path to re-translate a small subset under the fixed "
            "do-not-translate adapter without touching ~1240 unaffected keys."
        ),
    )
    ap.add_argument(
        "--verbose",
        action="store_true",
        help="Print tone guidance per locale before translating.",
    )
    args = ap.parse_args()

    tones = load_tone_yaml()
    do_not_translate = flatten_do_not_translate(load_do_not_translate())
    if args.verbose:
        for locale in SIDECAR_LOCALES:
            entry = tones[locale]
            print(f"  {locale:9} register={entry['register']:30} variant={entry['dialect_variant']}")
        print(f"  do-not-translate vocabulary: {len(do_not_translate)} terms")

    if args.check:
        # --check is offline (pure-helper-based). No API call.
        en_data = json.loads(EN_LOCALE.read_text(encoding="utf-8"))
        sys.exit(mode_check(en_data))

    # All non-check modes hit the API → enforce key + import.
    _ensure_api_key()
    Anthropic = _import_anthropic()
    client = Anthropic(timeout=SDK_TIMEOUT)

    if args.test:
        sys.exit(mode_test(client, tones, do_not_translate))

    if args.locale is not None:
        if args.locale not in SIDECAR_LOCALES:
            print(
                f"FATAL: --locale must be one of {SIDECAR_LOCALES}, got {args.locale!r}",
                file=sys.stderr,
            )
            sys.exit(1)
        targets = [args.locale]
    else:
        targets = list(SIDECAR_LOCALES)

    key_filter: set[str] | None = None
    if args.keys is not None:
        key_filter = {k.strip() for k in args.keys.split(",") if k.strip()}
        if not key_filter:
            print("FATAL: --keys parsed to empty set", file=sys.stderr)
            sys.exit(1)
        sample = sorted(key_filter)[:5]
        suffix = "..." if len(key_filter) > 5 else ""
        print(f"  key filter active: {len(key_filter)} keys ({sample}{suffix})")

    sys.exit(mode_translate(
        client,
        tones,
        do_not_translate,
        args.force,
        targets,
        key_filter=key_filter,
    ))


if __name__ == "__main__":
    main()
