"""Unit tests for the pure helpers in `translate-i18n-anthropic.py`.

No real Anthropic API calls — the SDK is mocked at module load time so
test execution stays offline + free. Mirrors the offline test pattern
of `test_translate_i18n.py`, with extra coverage for the JSON-array
response parser the Anthropic adapter introduces and for the
do-not-translate vocabulary loader + system-prompt injection added in
the brand-term recovery fold-in.

Covers these concerns specific to this adapter:

    1. JSON-array response parsing (happy path)
    2. Markdown-fence stripping (defensive recovery)
    3. JSON-array response parsing — count-mismatch failure
    4. JSON-array response parsing — non-list payload rejection
    5. System prompt incorporates locale tone guidance verbatim
    6. Re-export invariant — pure helpers are the same Python objects
       as in translate-i18n.py
    7. Do-not-translate YAML loads to expected schema
    8. System prompt injects do-not-translate vocabulary verbatim
    9. System prompt enforces source-plural-form preservation
   10. Whole answers only, the exit codes, zh-Hant, and the key's name
       (R841.1)
   11. The word-list fixtures the brand-word check's tests share: this
       reader's verdict on each, and agreement with the check (R266.4);
       a repeated section is refused (R266.3)
   12. The checks and retries translate-i18n.py makes, through its own
       function (R297.3), and the brand-word check in --test

Run with:

    python -m pytest client/scripts/test_translate_i18n_anthropic.py -v
"""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import yaml

THIS_DIR = Path(__file__).resolve().parent
ADAPTER_PATH = THIS_DIR / "translate-i18n-anthropic.py"


def _load_adapter_module():
    spec = importlib.util.spec_from_file_location("translate_i18n_anthropic", ADAPTER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load module spec for {ADAPTER_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["translate_i18n_anthropic"] = module
    spec.loader.exec_module(module)
    return module


adapter = _load_adapter_module()


# ---------------------------------------------------------------------------
# Test 1: parse_json_array_response handles the happy path
# ---------------------------------------------------------------------------
def test_parse_json_array_response_happy_path() -> None:
    """A well-formed JSON array of N strings parses to that exact list,
    in order. This is the contract `translate_batch_anthropic` relies
    on — every other branch is a defensive guard."""
    raw = '["Bonjour", "Au revoir", "Merci"]'
    out = adapter.parse_json_array_response(raw, expected_n=3)
    assert out == ["Bonjour", "Au revoir", "Merci"], (
        f"Expected ordered round-trip; got {out!r}"
    )


# ---------------------------------------------------------------------------
# Test 2: markdown-fence stripping recovers a fenced JSON payload
# ---------------------------------------------------------------------------
def test_parse_json_array_response_strips_markdown_fence() -> None:
    """Models occasionally wrap JSON in ```json ... ``` despite the
    system prompt forbidding fences. Defensive parsing strips the
    fence so a single instruction-following lapse doesn't fail the
    whole locale.

    Rule #30 invert: feed the SAME content WITHOUT the fence and confirm
    it ALSO parses (proves the fence-stripper isn't masking a parser
    that depends on the fence)."""
    fenced = '```json\n["a", "b"]\n```'
    bare = '["a", "b"]'

    fenced_result = adapter.parse_json_array_response(fenced, expected_n=2)
    bare_result = adapter.parse_json_array_response(bare, expected_n=2)

    assert fenced_result == ["a", "b"], (
        f"fenced payload must parse; got {fenced_result!r}"
    )
    assert bare_result == ["a", "b"], (
        f"bare payload must also parse (rule-30 polarity); got {bare_result!r}"
    )
    assert fenced_result == bare_result, (
        "fenced and bare payloads with identical content MUST produce "
        "identical parse results"
    )


# ---------------------------------------------------------------------------
# Test 3: parse_json_array_response rejects count mismatches
# ---------------------------------------------------------------------------
def test_parse_json_array_response_rejects_count_mismatch() -> None:
    """If the model returns the wrong number of translations the
    locale write must abort — silently keeping a too-short or too-long
    list would mis-align the (path, value) pairs and corrupt the
    bundle.

    Rule #30 invert verification: the assertion message MUST include
    BOTH the actual length and the expected length. We confirm by
    asserting on the message contents — not just that ValueError was
    raised. Without precise diagnostics, callers debugging mid-run
    failures would have to print-debug the response themselves."""
    raw = '["one", "two"]'  # length 2
    with pytest.raises(ValueError) as excinfo:
        adapter.parse_json_array_response(raw, expected_n=5)
    msg = str(excinfo.value)
    assert "2" in msg and "5" in msg, (
        f"ValueError message must cite both actual (2) and expected (5) lengths; "
        f"got {msg!r}"
    )


# ---------------------------------------------------------------------------
# Test 4: parse_json_array_response rejects non-list payloads
# ---------------------------------------------------------------------------
def test_parse_json_array_response_rejects_non_list_payload() -> None:
    """A JSON object or scalar parsed as the response must fail the
    type guard with a precise diagnostic — not silently coerce."""
    raw = '{"a": "b"}'
    with pytest.raises(ValueError) as excinfo:
        adapter.parse_json_array_response(raw, expected_n=1)
    assert "list" in str(excinfo.value).lower()


# ---------------------------------------------------------------------------
# Test 5: build_system_prompt threads tone guidance into the prompt
# ---------------------------------------------------------------------------
def test_build_system_prompt_includes_locale_and_tone_fields_verbatim() -> None:
    """The system prompt must include the locale code AND every required
    field from the tone YAML entry (register, dialect_variant, notes).
    Without this, the Anthropic adapter would translate without the
    tone guidance the Gemma sidecar applies internally — silent
    register drift in production translations.

    Rule #30 polarity check below: confirm a TYPO in any field of the
    tone entry would fail this assertion."""
    tone_entry = {
        "locale": "ja",
        "register": "formal_ui_desu_masu",
        "dialect_variant": "Standard Japanese (ja-JP)",
        "notes": "Use polite desu / masu form for UI strings.",
    }
    prompt = adapter.build_system_prompt("ja", tone_entry)
    assert "ja" in prompt, "locale code must appear in system prompt"
    assert tone_entry["register"] in prompt, (
        f"register must appear verbatim; missing from {prompt!r}"
    )
    assert tone_entry["dialect_variant"] in prompt, (
        "dialect_variant must appear verbatim"
    )
    # `notes` is YAML-loaded with `>` folded indicator — the loader
    # collapses whitespace; `in` check tolerates leading/trailing whitespace.
    assert tone_entry["notes"].strip() in prompt, (
        f"notes must appear verbatim (modulo strip); missing from {prompt!r}"
    )

    # Polarity: a different register value MUST NOT appear in the
    # prompt — confirms the field was rendered, not hardcoded.
    bogus = "formal_BOGUS_register_does_not_appear"
    assert bogus not in prompt, "polarity check failed (placeholder leak)"


# ---------------------------------------------------------------------------
# Test 6: shared helpers are aliased not re-implemented
# ---------------------------------------------------------------------------
def test_pure_helpers_are_re_exports_of_translate_i18n() -> None:
    """The adapter's `extract_placeholders`, `placeholders_match`,
    `collect_pairs`, `set_at_path`, `needs_translation`,
    `load_tone_yaml`, `write_locale` and the locale list must be the SAME object as in translate-i18n.py.

    If anyone duplicates one of these helpers locally, the adapter's
    contract would silently drift from the Gemma path's contract — the
    placeholder regex sets, idempotent-fill predicate, or locale list
    could subtly differ run-to-run. The only correct way to mirror the
    contract is to re-export the same Python objects."""
    # The adapter's `_load_sibling_module` cached translate-i18n.py under
    # `sys.modules['translate_i18n']` at adapter import time. Reuse that
    # exact instance — loading the file a second time under a different
    # synthetic name would create independent module objects with
    # value-equal but identity-distinct constants, making `is` comparison
    # impossible by construction.
    sibling = sys.modules.get("translate_i18n")
    assert sibling is not None, (
        "translate-i18n.py should already be loaded under "
        "sys.modules['translate_i18n'] by adapter import; got None"
    )

    shared = [
        "SIDECAR_LOCALES",
        "TONE_REQUIRED_FIELDS",
        "extract_placeholders",
        "placeholders_match",
        "load_tone_yaml",
        "collect_pairs",
        "set_at_path",
        "needs_translation",
        "write_locale",
    ]
    for name in shared:
        assert getattr(adapter, name) is getattr(sibling, name), (
            f"adapter.{name} must be the same object as translate_i18n.{name} "
            f"(re-export, not duplicate). got "
            f"adapter.{name}={getattr(adapter, name)!r} vs "
            f"sibling.{name}={getattr(sibling, name)!r}"
        )


# ---------------------------------------------------------------------------
# Test 7: do-not-translate YAML loads to the expected three-section schema
# ---------------------------------------------------------------------------
def test_yaml_config_loaded_correctly() -> None:
    """`load_do_not_translate` must accept the shipped
    `i18n-do-not-translate.yaml` and return a dict with the three
    required sections (`product_nouns`, `brand_technical_terms`,
    `shard_proper_nouns`), each containing a non-empty list of
    non-empty strings.

    This test's purpose is structural: the brand-term invariant the
    YAML enforces (Echo / Echoes / Multiverse Echoes / Shard / Tick
    / etc. must NEVER be translated) only holds if the YAML actually
    parses with these vocabulary terms present. A mis-spelled section
    name (`shard_propernouns`), a list-of-objects instead of list-of-
    strings, or an accidentally-empty section would all let the
    adapter ship a system prompt without the protection.

    Rule #30 invert: confirms via `flatten_do_not_translate` that the
    flattened list contains "Multiverse Echoes" + "Echo" + "Echoes"
    in exactly the order the YAML lists them — this catches both a
    mis-ordered YAML (longest-match-first invariant) and a missing
    canonical term."""
    vocab = adapter.load_do_not_translate()

    # Schema: three required sections.
    expected_sections = {"product_nouns", "brand_technical_terms", "shard_proper_nouns"}
    assert set(vocab.keys()) == expected_sections, (
        f"YAML section set drift. expected={sorted(expected_sections)} "
        f"got={sorted(vocab.keys())}"
    )

    # Every section must have at least one non-empty string entry.
    for section, entries in vocab.items():
        assert isinstance(entries, list), (
            f"section {section!r} must be a list; got {type(entries).__name__}"
        )
        assert len(entries) > 0, (
            f"section {section!r} is empty — at least one term required"
        )
        for i, term in enumerate(entries):
            assert isinstance(term, str) and term.strip(), (
                f"section {section!r} entry [{i}] must be a non-empty string; "
                f"got {term!r}"
            )

    # Canonical terms that anchor the brand-term invariant must be
    # present in product_nouns. If any of these go missing, the
    # adapter's system prompt loses the most-frequent-violation
    # protection and brand drift returns.
    canonical_product_nouns = {"Multiverse Echoes", "Echo", "Echoes", "Shard", "Tick"}
    actual_product_nouns = set(vocab["product_nouns"])
    missing = canonical_product_nouns - actual_product_nouns
    assert not missing, (
        f"product_nouns missing canonical terms: {sorted(missing)}. "
        f"actual product_nouns={vocab['product_nouns']}"
    )

    # Flattened list preserves the YAML's longest-match-first ordering.
    flat = adapter.flatten_do_not_translate(vocab)
    me_idx = flat.index("Multiverse Echoes")
    echoes_idx = flat.index("Echoes")
    echo_idx = flat.index("Echo")
    assert me_idx < echoes_idx < echo_idx, (
        f"YAML order broken — 'Multiverse Echoes' must precede 'Echoes' "
        f"which must precede 'Echo' so longest-match-first scanning works "
        f"in the system prompt. got indices: "
        f"Multiverse Echoes={me_idx} Echoes={echoes_idx} Echo={echo_idx}"
    )


# ---------------------------------------------------------------------------
# Test 8: build_system_prompt injects the do-not-translate vocabulary
# ---------------------------------------------------------------------------
def test_brand_terms_preserved_in_system_prompt() -> None:
    """The system prompt must include EVERY entry from the
    do-not-translate vocabulary verbatim, marked as a CRITICAL
    instruction that overrides the voice/tone guidance.

    This test catches the regression class that produced the initial
    17bd345 brand-term failures: if the adapter loads the YAML but
    doesn't actually inject the terms into the prompt sent to the
    model, brand vocabulary still gets translated. The test pins
    both halves of the invariant: (a) every term appears in the
    prompt, (b) the prompt explicitly tells the model these
    override the locale's natural register.

    Rule #30 invert below: confirms a NEW vocabulary term added to
    the input list also appears in the rendered prompt. Hardcoded
    fallback would pass the canonical-list assertion but fail this
    polarity check."""
    tone_entry = {
        "locale": "es",
        "register": "formal_usted",
        "dialect_variant": "International Spanish",
        "notes": "Use 'usted' for direct address.",
    }
    do_not_translate = [
        "Multiverse Echoes",
        "Echo",
        "Echoes",
        "Shard",
        "FLUX.2",
        "Cyber-Tokyo 2045",
    ]
    prompt = adapter.build_system_prompt("es", tone_entry, do_not_translate)

    # (a) Every vocabulary term appears verbatim.
    for term in do_not_translate:
        assert term in prompt, (
            f"vocabulary term {term!r} must appear verbatim in system prompt; "
            f"missing from prompt of length {len(prompt)}"
        )

    # (b) The prompt explicitly marks the section as overriding tone.
    assert "VERBATIM" in prompt or "verbatim" in prompt, (
        "system prompt must explicitly use the word 'VERBATIM' to convey "
        "the strict-preservation invariant"
    )
    assert "CRITICAL" in prompt, (
        "system prompt must mark the do-not-translate section as CRITICAL "
        "so the model treats it as overriding the tone register"
    )

    # Rule #30 polarity: a NEW term added to the input list MUST also
    # appear in the rendered prompt. If build_system_prompt hardcoded
    # the canonical list instead of rendering from input, this would
    # fail.
    sentinel = "ZZZ_SentinelBrandTerm_DoesNotExist_42"
    polarity_prompt = adapter.build_system_prompt(
        "es", tone_entry, do_not_translate + [sentinel]
    )
    assert sentinel in polarity_prompt, (
        f"polarity check failed: adding {sentinel!r} to the input list did "
        f"NOT cause it to appear in the rendered prompt — implies hardcoded "
        f"vocabulary instead of input-rendered"
    )

    # Polarity inverse: if the input list is empty, the do-not-translate
    # section should be omitted entirely (no "CRITICAL: DO-NOT-TRANSLATE"
    # marker should leak when there are no terms).
    empty_prompt = adapter.build_system_prompt("es", tone_entry, [])
    assert "DO-NOT-TRANSLATE VOCABULARY" not in empty_prompt, (
        "empty vocabulary list must omit the section header — otherwise "
        "the model sees 'CRITICAL: ... (empty list)' which is confusing"
    )


# ---------------------------------------------------------------------------
# Test 9: build_system_prompt enforces source-plural-form preservation
# ---------------------------------------------------------------------------
def test_plural_form_preservation_in_system_prompt() -> None:
    """The system prompt must include the PLURAL FORM PRESERVATION rule
    that requires sentence restructuring when locale grammar would
    otherwise collapse a source plural ('Echoes') to singular ('Echo').

    This test pins the regression class that surfaced after the initial
    do-not-translate fix: the model preserved 'Echo' verbatim (which IS
    in the YAML) but collapsed source plural 'Echoes' to singular 'Echo'
    in 4 locales (fr, pt-BR, tl, it) where natural quantifier-singular
    grammar pulled toward singular. Without the explicit
    "RESTRUCTURE the sentence" instruction, the model satisfies the
    do-not-translate rule on a substring basis (Echo ⊆ Echoes) while
    still failing the source-form-preservation invariant.

    Rule #30 polarity below: if the rule were absent, the polarity
    check that asserts 'PLURAL FORM PRESERVATION' header is absent
    from the empty-vocabulary prompt would still hold, but the
    presence assertion in the populated-vocabulary prompt would fail.
    Confirms the rule is conditional on do_not_translate being
    populated."""
    tone_entry = {
        "locale": "fr",
        "register": "formal_vous",
        "dialect_variant": "Standard French",
        "notes": "Address users with the formal 'vous' form.",
    }
    do_not_translate = ["Multiverse Echoes", "Echoes", "Echo"]
    prompt = adapter.build_system_prompt("fr", tone_entry, do_not_translate)

    # (a) The section header is present.
    assert "PLURAL FORM PRESERVATION" in prompt, (
        f"system prompt must include the 'PLURAL FORM PRESERVATION' "
        f"section so the model knows to restructure rather than collapse "
        f"plural→singular. missing from prompt of length {len(prompt)}"
    )

    # (b) The rule mentions the actual source/locale forms it's
    # disambiguating between — 'Echoes' (plural source) and 'Echo'
    # (singular). Without these tokens the rule is too abstract.
    assert "Echoes" in prompt and "Echo" in prompt, (
        "PLURAL rule must mention both 'Echoes' (source plural) and "
        "'Echo' (collapsed singular) to anchor the disambiguation"
    )

    # (c) The rule mentions the natural-grammar trigger words from at
    # least one of the four observed locales (aucun / nessun / nenhum /
    # ningún). If a future refactor drops these examples, the model
    # loses the most-vivid context for what restructuring looks like.
    triggers = ["aucun", "nessun", "nenhum", "ningún"]
    assert any(trigger in prompt for trigger in triggers), (
        f"PLURAL rule must reference at least one observed quantifier "
        f"trigger word (one of {triggers}); none found in prompt"
    )

    # (d) The rule explicitly uses the word RESTRUCTURE — that's the
    # action verb the model needs to know is permitted. Without it the
    # model defaults to literal translation and hits the morphology
    # mismatch.
    assert "RESTRUCTURE" in prompt or "restructure" in prompt.lower(), (
        "PLURAL rule must use the word 'RESTRUCTURE' (or lowercase) so "
        "the model knows sentence-level rewriting is permitted"
    )

    # Rule #30 polarity: when the do-not-translate list is empty, the
    # PLURAL FORM PRESERVATION section must also be absent (it's
    # conditional on the dnt block, not unconditional).
    empty_prompt = adapter.build_system_prompt("fr", tone_entry, [])
    assert "PLURAL FORM PRESERVATION" not in empty_prompt, (
        "empty vocabulary list must omit the PLURAL FORM PRESERVATION "
        "section — without brand terms there's nothing to preserve "
        "the plural form of"
    )


# ---------------------------------------------------------------------------
# Test 11: the word-list fixtures both readers' suites share (R266.3, R266.4)
# ---------------------------------------------------------------------------
# client/tests/i18n-brand-words.test.ts reads the same fixtures with the
# brand-word check. Each suite proves its own reader's verdicts, and that
# every fixture the check accepts, this script accepts with the same words.
FIXTURES = THIS_DIR / "fixtures" / "do-not-translate"
VERDICTS = json.loads((FIXTURES / "verdicts.json").read_text(encoding="utf-8"))


def _verdict(verdict: str | list[str]) -> str | set[str]:
    """A verdict with its words as a set, so verdicts compare by words."""
    return verdict if verdict == "refuse" else set(verdict)


def _translation_script_reads(name: str) -> str | set[str]:
    """What `load_do_not_translate` does with a fixture: "refuse", or the
    set of words it reads. A bad byte raises UnicodeDecodeError, which is a
    ValueError; any other error, such as a missing file, is not a verdict
    and fails the test."""
    try:
        vocab = adapter.load_do_not_translate(FIXTURES / name)
    except (ValueError, yaml.YAMLError):
        return "refuse"
    return {word for words in vocab.values() for word in words}


def test_fixture_files_are_the_ones_verdicts_lists() -> None:
    files = sorted(p.name for p in FIXTURES.iterdir() if p.name != "verdicts.json")
    assert files == sorted(VERDICTS["fixtures"])


@pytest.mark.parametrize("name", sorted(VERDICTS["fixtures"]))
def test_translation_script_verdict_on_each_fixture(name: str) -> None:
    fixture = VERDICTS["fixtures"][name]
    assert _translation_script_reads(name) == _verdict(fixture["translate"]), fixture["shape"]


def test_every_fixture_the_check_accepts_reads_the_same_words_here() -> None:
    disagree = [
        name
        for name, fixture in VERDICTS["fixtures"].items()
        if fixture["check"] != "refuse" and _translation_script_reads(name) != set(fixture["check"])
    ]
    assert disagree == []


def test_real_word_list_reads_the_words_the_check_reads() -> None:
    vocab = adapter.load_do_not_translate()
    words = [word for entries in vocab.values() for word in entries]
    assert len(words) == 18
    assert set(words) == set(VERDICTS["real"])


def test_repeated_section_is_refused_and_named(tmp_path: Path) -> None:
    path = tmp_path / "words.yaml"
    path.write_text(
        'product_nouns:\n  - "Echo"\n'
        'brand_technical_terms:\n  - "Rust"\n'
        'shard_proper_nouns:\n  - "Nomad Australia"\n'
        'product_nouns:\n  - "Tick"\n',
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="repeats top-level section 'product_nouns'"):
        adapter.load_do_not_translate(path)


# ---------------------------------------------------------------------------
# Test 12: the checks and retries, through translate-i18n.py's function (R297.3)
# ---------------------------------------------------------------------------
class _StandInClaude:
    """A local stand-in for the Anthropic client. Each `messages.create`
    answers with the next reply: a text the model finished, a
    `(stop_reason, text)` pair, or an exception, which is raised. No request
    leaves the machine (SR51)."""

    def __init__(self, *replies: str | tuple[str, str] | Exception) -> None:
        self.replies = list(replies)
        self.prompts: list[str] = []
        self.messages = self

    @property
    def calls(self) -> int:
        return len(self.prompts)

    def create(self, *, messages: list[dict[str, str]], **_kwargs: Any) -> Any:
        self.prompts.append(messages[0]["content"])
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        stop_reason, text = reply if isinstance(reply, tuple) else ("end_turn", reply)
        return SimpleNamespace(stop_reason=stop_reason, content=[SimpleNamespace(text=text)])


def _seed_adapter_locale(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, en: dict[str, str]) -> Path:
    """An en.json and an es.json holding the English placeholders. The
    adapter reads them through its own paths and writes through
    translate-i18n.py's `write_locale`, so both modules point here; the
    backoff between retries is stubbed."""
    (tmp_path / "en.json").write_text(json.dumps(en), encoding="utf-8")
    es_path = tmp_path / "es.json"
    es_path.write_text(json.dumps(en), encoding="utf-8")
    sibling = sys.modules["translate_i18n"]
    for module in (adapter, sibling):
        monkeypatch.setattr(module, "LOCALES_DIR", tmp_path)
        monkeypatch.setattr(module, "EN_LOCALE", tmp_path / "en.json")
    monkeypatch.setattr(sibling.time, "sleep", lambda _s: None)
    return es_path


ADAPTER_TERMS = ["Multiverse Echoes", "Echoes", "Echo"]


def _adapter_translate(client: _StandInClaude) -> int:
    return adapter.mode_translate(
        client=client,
        tones=adapter.load_tone_yaml(),
        do_not_translate=ADAPTER_TERMS,
        force=False,
        target_locales=["es"],
    )


def test_adapter_a_retry_that_raises_is_followed_by_the_next_retry(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"meet": "Meet your Echo"})
    client = _StandInClaude(json.dumps(["Conoce a tu Eco"]), RuntimeError("overloaded"), "Conoce a tu Echo")

    rc = _adapter_translate(client)

    assert json.loads(es_path.read_text(encoding="utf-8")) == {"meet": "Conoce a tu Echo"}
    assert rc == 0
    assert client.calls == 3


def test_adapter_three_raised_retries_leave_the_english_and_fail_the_run(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"meet": "Meet your Echo"})
    client = _StandInClaude(
        json.dumps(["Conoce a tu Eco"]),
        RuntimeError("overloaded 1"),
        RuntimeError("overloaded 2"),
        RuntimeError("overloaded 3"),
    )

    rc = _adapter_translate(client)

    assert json.loads(es_path.read_text(encoding="utf-8")) == {"meet": "Meet your Echo"}
    assert rc == 2
    err = capsys.readouterr().err
    assert (
        "  es meet: brand words lost: Echo, after 3 retries; "
        "last error: retry 3/3 raised RuntimeError: overloaded 3\n"
    ) in err
    assert client.calls == 4


def test_adapter_placeholders_that_do_not_match_after_the_retries_leave_the_english_and_fail_the_run(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"hi": "Hello {name}", "plain": "Settings"})
    client = _StandInClaude(json.dumps(["Hola", "Ajustes"]), "Hola", "Hola", "Hola")

    rc = _adapter_translate(client)

    es = json.loads(es_path.read_text(encoding="utf-8"))
    assert es == {"hi": "Hello {name}", "plain": "Ajustes"}
    assert rc == 2
    assert "  es hi: placeholders expected=['{name}'] actual=[], after 3 retries\n" in capsys.readouterr().err
    assert client.calls == 4


def test_adapter_test_mode_fails_a_translation_that_loses_a_brand_word(
    capsys: pytest.CaptureFixture[str],
) -> None:
    # --test checks the brand words as translate-i18n.py's --test does (R256.2).
    kept_placeholders = [
        "Hola {name}, bienvenido a Multiverse Ecos.",
        "<strong>Importante:</strong> revisa tu configuración.",
        "Creaste %d Ecos hoy.",
    ]
    client = _StandInClaude(*(kept_placeholders * len(adapter.SIDECAR_LOCALES)))

    rc = adapter.mode_test(client, adapter.load_tone_yaml(), ADAPTER_TERMS)

    assert rc == 2
    assert "es [named-placeholder]: brand words lost ['Multiverse Echoes', 'Echoes']" in capsys.readouterr().err


# ---------------------------------------------------------------------------
# Test 10: whole answers only, the exit codes, zh-Hant, the key (R841.1)
# ---------------------------------------------------------------------------
FIVE = {"a": "One", "b": "Two", "c": "Three", "d": "Four", "e": "Five"}


def test_an_answer_cut_at_the_limit_is_asked_for_again_as_two_halves(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, FIVE)
    client = _StandInClaude(
        ("max_tokens", '["Uno", "Dos", "Tr'),
        json.dumps(["Uno", "Dos"]),
        ("max_tokens", '["Tres'),
        json.dumps(["Tres"]),
        json.dumps(["Cuatro", "Cinco"]),
    )

    rc = _adapter_translate(client)

    assert json.loads(es_path.read_text(encoding="utf-8")) == {
        "a": "Uno",
        "b": "Dos",
        "c": "Tres",
        "d": "Cuatro",
        "e": "Cinco",
    }
    assert rc == 0
    assert client.calls == 5


def test_an_answer_that_is_not_the_list_asked_for_is_asked_for_again_as_two_halves(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"a": "One", "b": "Two"})
    client = _StandInClaude(json.dumps(["Uno y dos"]), json.dumps(["Uno"]), json.dumps(["Dos"]))

    rc = _adapter_translate(client)

    assert json.loads(es_path.read_text(encoding="utf-8")) == {"a": "Uno", "b": "Dos"}
    assert rc == 0


def test_a_value_whose_quotes_break_its_list_is_asked_for_as_plain_text(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # What the model answered for zh-Hans, twice: plain double quotes round a
    # button's name, inside a value of its JSON list.
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"a": "One", "b": 'Open "Settings"'})
    client = _StandInClaude('["Uno", "Abre "Ajustes""]', json.dumps(["Uno"]), '["Abre "Ajustes""]', 'Abre "Ajustes"')

    rc = _adapter_translate(client)

    assert json.loads(es_path.read_text(encoding="utf-8")) == {"a": "Uno", "b": 'Abre "Ajustes"'}
    assert rc == 0
    assert client.prompts[3].endswith('\n\nOpen "Settings"')
    assert "Keep quotation\nmarks that are in the string, and add none around it." in client.prompts[3]


def test_a_plain_text_answer_that_fails_fails_its_locale(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"a": 'Open "Settings"'})
    client = _StandInClaude('["Abre "Ajustes""]', ("refusal", ""))

    rc = _adapter_translate(client)

    assert rc == 1
    assert "  es: 1 pending, RuntimeError: the model stopped with stop_reason 'refusal'\n" in capsys.readouterr().err
    assert json.loads(es_path.read_text(encoding="utf-8")) == {"a": 'Open "Settings"'}
    assert client.calls == 2


def test_a_value_never_answered_with_a_text_keeps_its_english(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The list, the plain text, and the three checked retries.
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"a": "One"})
    client = _StandInClaude("", "", "", "", "")

    rc = _adapter_translate(client)

    assert json.loads(es_path.read_text(encoding="utf-8")) == {"a": "One"}
    assert rc == 2
    assert client.calls == 5


@pytest.mark.parametrize(
    ("reply", "error"),
    [
        (("max_tokens", '["Un'), "TruncatedAnswer: the answer was cut at 16000 tokens"),
        (("refusal", ""), "RuntimeError: the model stopped with stop_reason 'refusal'"),
        (("refusal", '["Uno"]'), "RuntimeError: the model stopped with stop_reason 'refusal'"),
        (ConnectionError("no route"), "ConnectionError: no route"),
    ],
)
def test_one_value_with_no_whole_answer_fails_its_locale(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    reply: tuple[str, str] | Exception,
    error: str,
) -> None:
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"a": "One"})
    client = _StandInClaude(reply)

    rc = _adapter_translate(client)

    assert rc == 1
    assert f"  es: 1 pending, {error}\n" in capsys.readouterr().err
    assert json.loads(es_path.read_text(encoding="utf-8")) == {"a": "One"}
    assert client.calls == 1


def test_a_refusal_of_many_values_is_not_asked_for_again(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _seed_adapter_locale(tmp_path, monkeypatch, FIVE)
    client = _StandInClaude(("refusal", ""))

    assert _adapter_translate(client) == 1
    assert client.calls == 1


def test_a_failure_in_the_second_batch_leaves_the_file_as_it_was(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    en = {f"k{i}": f"Value {i}" for i in range(adapter.BATCH_SIZE + 1)}
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, en)
    before = es_path.read_bytes()
    first = json.dumps([f"Valor {i}" for i in range(adapter.BATCH_SIZE)])

    client = _StandInClaude(first, ConnectionError("no route"))
    assert _adapter_translate(client) == 1
    assert es_path.read_bytes() == before
    assert client.calls == 2

    # The same two batches answered whole: every value lands under its key.
    client = _StandInClaude(first, json.dumps([f"Valor {adapter.BATCH_SIZE}"]))
    assert _adapter_translate(client) == 0
    assert json.loads(es_path.read_text(encoding="utf-8")) == {
        f"k{i}": f"Valor {i}" for i in range(adapter.BATCH_SIZE + 1)
    }
    assert client.prompts[1].startswith("Translate these 1 English UI strings.")


def test_a_value_answered_with_its_english_is_listed_and_fails_nothing(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"ok": "OK", "s": "Settings", "hi": "Hello {name}"})
    client = _StandInClaude(json.dumps(["OK", "Ajustes", "Hola {name}"]))

    rc = _adapter_translate(client)

    assert rc == 0
    assert json.loads(es_path.read_text(encoding="utf-8")) == {"ok": "OK", "s": "Ajustes", "hi": "Hola {name}"}
    assert "Answered with their English text, and left (1):\n  es ok\n" in capsys.readouterr().out
    assert summary.read_text(encoding="utf-8") == (
        "- `es`: 3 pending, 2 translated, 0 put back to English, 1 answered as their English\n"
    )


def test_a_locale_that_fails_is_code_1_though_another_put_values_back(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    es_path = _seed_adapter_locale(tmp_path, monkeypatch, {"hi": "Hello {name}"})
    (tmp_path / "fr.json").write_bytes(es_path.read_bytes())
    (tmp_path / "de.json").write_text(json.dumps({"hi": "Hallo {name}"}), encoding="utf-8")
    client = _StandInClaude(json.dumps(["Hola"]), "Hola", "Hola", "Hola", ("refusal", ""))

    rc = adapter.mode_translate(
        client=client,
        tones=adapter.load_tone_yaml(),
        do_not_translate=ADAPTER_TERMS,
        force=False,
        target_locales=["es", "de", "fr", "it"],
    )

    assert rc == 1
    assert summary.read_text(encoding="utf-8") == (
        "- `es`: 1 pending, 0 translated, 1 put back to English, 0 answered as their English\n"
        "- `de`: 0 pending\n"
        "- `fr`: failed, its file is as it was: 1 pending, "
        "RuntimeError: the model stopped with stop_reason 'refusal'\n"
        "- `it`: failed, its file is as it was: locale file it.json not found\n"
    )


def test_zh_hant_pending_values_are_sent_and_its_own_are_kept(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _seed_adapter_locale(tmp_path, monkeypatch, {"new": "Create", "old": "Load"})
    path = tmp_path / "zh-Hant.json"
    path.write_text(json.dumps({"new": "Create", "old": "載入"}), encoding="utf-8")
    client = _StandInClaude(json.dumps(["建立"]))

    rc = adapter.mode_translate(
        client=client,
        tones=adapter.load_tone_yaml(),
        do_not_translate=ADAPTER_TERMS,
        force=False,
        target_locales=["zh-Hant"],
    )

    assert rc == 0
    assert "zh-Hant" in adapter.SIDECAR_LOCALES
    assert json.loads(path.read_text(encoding="utf-8")) == {"new": "建立", "old": "載入"}
    assert "'Create'" in client.prompts[0]
    assert "Load" not in client.prompts[0]


@pytest.mark.parametrize(
    "argv",
    [["--locale", "xx"], ["--keys", ","], ["--no-such-flag"]],
)
def test_a_wrong_argument_is_exit_code_1(monkeypatch: pytest.MonkeyPatch, argv: list[str]) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "stand-in")
    monkeypatch.setattr(adapter, "_import_anthropic", lambda: lambda **_kwargs: _StandInClaude())
    monkeypatch.setattr(sys, "argv", ["translate-i18n-anthropic.py", *argv])

    with pytest.raises(SystemExit) as stopped:
        adapter.main()

    assert stopped.value.code == 1


@pytest.mark.parametrize("key", [None, ""])
def test_no_key_is_exit_code_1_and_names_the_variable(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    key: str | None,
) -> None:
    if key is None:
        monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    else:
        monkeypatch.setenv("ANTHROPIC_API_KEY", key)
    monkeypatch.setattr(sys, "argv", ["translate-i18n-anthropic.py", "--locale", "es"])

    with pytest.raises(SystemExit) as stopped:
        adapter.main()

    assert stopped.value.code == 1
    assert "ANTHROPIC_API_KEY is not set" in capsys.readouterr().err


@pytest.mark.parametrize(
    "path",
    [
        ADAPTER_PATH,
        THIS_DIR / "README.md",
        THIS_DIR.parents[1] / "docs" / "runbooks" / "translation-generation.md",
    ],
    ids=lambda path: path.name,
)
def test_no_text_shows_the_key_given_a_value(path: Path) -> None:
    lines = path.read_text(encoding="utf-8").splitlines()
    assert any("ANTHROPIC_API_KEY" in line for line in lines), f"{path.name} names no key"
    shown = [f"{path.name}:{n}: {line}" for n, line in enumerate(lines, 1) if "ANTHROPIC_API_KEY=" in line]
    assert shown == []
