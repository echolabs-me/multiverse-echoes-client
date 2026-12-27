"""Tests of the client's translation tool, `translate-i18n-anthropic.py` (R852).

A stand-in answers for the API, so nothing here leaves the machine and the SDK
is never imported. Each test that runs the tool does so on a small tree of its
own: a glossary, one JSON catalogue, one of templates, and the repository's own
word list, plural forms and tones.
"""

from __future__ import annotations

import dataclasses
import importlib.util
import json
import re
import shutil
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest

THIS_DIR = Path(__file__).resolve().parent
REPO = THIS_DIR.parents[1]
TOOL_PATH = THIS_DIR / "translate-i18n-anthropic.py"


def _load() -> ModuleType:
    # The file's name has hyphens, so it is loaded by its path.
    spec = importlib.util.spec_from_file_location("translate_i18n_anthropic", TOOL_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    # Its dataclasses look their module up by name.
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


tool = _load()


# ---------------------------------------------------------------------------
# The stand-ins
# ---------------------------------------------------------------------------
Item = dict[str, Any]


class Answer:
    """What the stand-in says to one call, when it is not the plain list."""

    def __init__(self, stop: str = "end_turn", text: str | None = None, raises: BaseException | None = None) -> None:
        self.stop, self.text, self.raises = stop, text, raises


class Refused(Exception):
    """An answer that is an error, as the SDK raises it."""

    def __init__(self, status: int, **headers: str) -> None:
        super().__init__(f"status {status}")
        self.status_code = status
        self.response = SimpleNamespace(headers={name.replace("_", "-"): x for name, x in headers.items()})


class StandIn:
    """The API. `translate` gives the translation of an item, `fault` what the
    reader says of one, and `first` whole answers for the first calls of a
    model, by its name. An answer uses `tokens` each way, or with None writes
    all it may."""

    def __init__(
        self,
        translate: Callable[[Item], str] = lambda item: f"訳 {item['english']}",
        fault: Callable[[Item], str | None] = lambda item: None,
        first: dict[str, list[Answer | None]] | None = None,
        tokens: int | None = 100,
    ) -> None:
        self.translate, self.fault, self.first, self.tokens = translate, fault, first or {}, tokens
        self.calls: list[dict[str, Any]] = []
        self.messages = self

    def stream(self, **sent: Any) -> StandIn:
        self.calls.append(sent)
        return self

    def __enter__(self) -> StandIn:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def get_final_message(self) -> Any:
        sent = self.calls[-1]
        items = json.loads(sent["messages"][0]["content"])
        queue = self.first.get(sent["model"], [])
        answer = (queue.pop(0) if queue else None) or Answer()
        if answer.raises:
            raise answer.raises
        if sent["model"] == tool.TRANSLATOR.name:
            said: Any = {"translations": [{"id": x["id"], "text": self.translate(x)} for x in items]}
        else:
            said = {"faults": [{"id": x["id"], "fault": why} for x in items if (why := self.fault(x))]}
        return SimpleNamespace(
            stop_reason=answer.stop,
            content=[
                SimpleNamespace(type="thinking", thinking="", signature="x"),
                SimpleNamespace(type="text", text=json.dumps(said) if answer.text is None else answer.text),
            ],
            usage=SimpleNamespace(
                input_tokens=self.tokens or 0,
                output_tokens=sent["max_tokens"] if self.tokens is None else self.tokens,
                cache_creation_input_tokens=None,
                cache_read_input_tokens=0,
            ),
        )

    def sent(self, model: Any = None) -> list[list[Item]]:
        """The items of each call to `model`, the translator when left out."""
        name = (model or tool.TRANSLATOR).name
        return [json.loads(x["messages"][0]["content"]) for x in self.calls if x["model"] == name]

    def asked(self, english: str) -> list[Item]:
        """Each time the translator was asked for `english`."""
        return [item for items in self.sent() for item in items if item["english"] == english]


class Tree:
    """A repository with three catalogues, and what the tool does to it.
    `waits` is each wait between two tries, in seconds."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.waits: list[float] = []
        scripts = root / "client" / "scripts"
        scripts.mkdir(parents=True)
        for name in ("i18n-tone.yaml", "i18n-do-not-translate.yaml", "i18n-plural-forms.json"):
            shutil.copy(THIS_DIR / name, scripts / name)
        self.write("client/scripts/i18n-catalogues.json", [
            {"name": "glossary", "kind": "json", "english": "g/en.json", "path": "g/{locale}.json"},
            {"name": "app", "kind": "json", "english": "app/en.json", "path": "app/{locale}.json", "skip": ["type"]},
            {"name": "mail", "kind": "template", "english": "mail/en/{text}.tera", "path": "mail/{locale}/{text}.tera"},
        ])
        self.write("client/scripts/i18n-notes.json", {"glossary": {"nudge": {"note": "A hint given to an Echo."}}})
        self.write("g/en.json", {"nudge": "Nudge"})
        self.write("app/en.json", {"greeting": "Good morning to everyone"})
        self.text("mail/en/hello.body.tera", '<html lang="en"><p>Hello</p></html>\n')
        (root / "client" / "src").mkdir()

    def text(self, path: str, text: str) -> None:
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text, encoding="utf-8")

    def write(self, path: str, value: Any) -> None:
        self.text(path, tool.dump_json(value))

    def read(self, path: str) -> Any:
        return json.loads((self.root / path).read_text(encoding="utf-8"))

    def record(self, locale: str = "ja") -> Any:
        return self.read(f"client/scripts/i18n-sources/{locale}.json")

    def run(self, api: StandIn, *arguments: str, locale: str = "ja") -> int:
        """Run the tool as its command line does, and return its exit code."""
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(tool, "connect", lambda: api)
            return self.command("--locale", locale, *arguments)

    def command(self, *arguments: str) -> int:
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(sys, "argv", ["translate-i18n-anthropic.py", *arguments])
            with pytest.raises(SystemExit) as ended:
                tool.main()
        assert isinstance(ended.value.code, int)
        return ended.value.code

    def settle(self, locale: str = "ja") -> None:
        """Translate everything, so that a test starts with nothing pending."""
        assert self.run(StandIn(), locale=locale) == 0


@pytest.fixture
def tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Tree:
    monkeypatch.setattr(tool, "REPO", tmp_path)
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    made = Tree(tmp_path)
    monkeypatch.setattr(tool, "time", SimpleNamespace(sleep=made.waits.append))
    passes: list[None] = []
    run = tool.Language._run

    def bounded(*given: Any) -> None:
        passes.append(None)
        assert len(passes) <= 50, "the passes of a run do not end"
        run(*given)

    monkeypatch.setattr(tool.Language, "_run", bounded)
    return made


# ---------------------------------------------------------------------------
# What the model is given
# ---------------------------------------------------------------------------
def test_a_value_is_sent_with_all_that_says_what_it_means(tree: Tree) -> None:
    tree.write("app/en.json", {
        "mood": {"happy": "Happy", "content": "Content", "sad": "Sad"},
        "delete": {"button": "Delete it", "hint": 'Press "Delete it" and type DELETE to go on'},
        "votes_one": "{{count}} vote for it here",
        "votes_other": "{{count}} votes for it here",
    })
    tree.write("client/scripts/i18n-notes.json", {
        "app": {
            "mood.*": {"note": "How an Echo feels."},
            "delete.hint": {"note": "The page compares the word.", "keep": ["DELETE"]},
            "votes": {"note": "Votes in a poll."},
        },
    })
    tree.text("client/src/a.tsx", "// one\n  t('mood.content'),\n")
    tree.text("client/src/b.tsx", 't("mood.content");\nt("mood.content"); // a third is not sent\n')
    api = StandIn(lambda x: f"訳 {x['english']}")
    assert tree.run(api) == 0

    [content] = api.asked("Content")
    assert content.items() >= {
        "keys": ["app: mood.content"],
        "note": "How an Echo feels.",
        "beside": {"happy": "Happy", "sad": "Sad"},
        "source": ["a.tsx:2: t('mood.content'),", 'b.tsx:1: t("mood.content");'],
    }.items()
    # The short text it quotes was translated before it.
    [hint] = api.asked('Press "Delete it" and type DELETE to go on')
    assert hint["keep"] == ["DELETE"]
    assert hint["quotes"] == {"Delete it": ["訳 Delete it"]}
    [votes] = api.asked("{{count}} votes for it here")
    assert votes["note"] == "Votes in a poll."
    assert votes["plural"].startswith("the form `other` of votes")
    # What is empty is left out.
    assert api.asked("Happy")[0].keys() == {"id", "english", "keys", "note", "beside"}


@pytest.mark.parametrize(
    ("key", "near"),
    [
        # Numbered texts are beside one another, and not beside another group's.
        ("hints.rest.1", {"0": "Sleep a while", "2": "Sit in the sun"}),
        # In a list, what is beside a text is the rest of its section.
        ("parts.0.title", {"lines.0": "First line", "lines.1": "Second line"}),
        ("parts.0.lines.1", {"title": "A title", "lines.0": "First line"}),
    ],
)
def test_what_is_beside_a_text(tree: Tree, key: str, near: dict[str, str]) -> None:
    tree.write("app/en.json", {
        "hints": {
            "rest": {"0": "Sleep a while", "1": "Take a walk", "2": "Sit in the sun"},
            "work": {"0": "Write a page"},
        },
        "parts": [{"title": "A title", "lines": ["First line", "Second line"]}, {"title": "Another title"}],
    })
    values = tool.load_catalogues()[1].values("ja", tool.load_plural_forms())
    assert tool.beside(values[key], values) == near


def test_the_reader_is_sent_the_answer_with_the_note_and_the_form_of_address(tree: Tree) -> None:
    note = {"note": "Said at the start.", "keep": ["Good"]}
    tree.write("client/scripts/i18n-notes.json", {"app": {"greeting": note}})
    api = StandIn(lambda x: f"訳 {x['english']}")
    assert tree.run(api, "--keys", "greeting") == 0
    read = [item for items in api.sent(tool.READER) for item in items if item["keys"] == ["app: greeting"]]
    assert read == [{
        "id": 0,
        "english": "Good morning to everyone",
        "keys": ["app: greeting"],
        "note": "Said at the start.",
        "keep": ["Good"],
        "answer": "訳 Good morning to everyone",
    }]
    for call in api.calls:
        system = call["system"][0]["text"]
        assert "Use polite desu / masu form" in system
        assert "Multiverse Echoes; Echoes; Echo; Shards; Shard" in system


def test_the_glossary_is_first_and_goes_with_every_later_question(tree: Tree) -> None:
    api = StandIn()
    assert tree.run(api, "--keys", "greeting") == 0
    first, second = [call for call in api.calls if call["model"] == tool.TRANSLATOR.name]
    assert [x["english"] for x in json.loads(first["messages"][0]["content"])] == ["Nudge"]
    assert "The glossary." not in first["system"][0]["text"]
    line = "- Nudge (A hint given to an Echo.): 訳 Nudge"
    assert line in second["system"][0]["text"]
    assert all(line in call["system"][0]["text"] for call in api.calls[2:])


@pytest.mark.parametrize("why", ["faulted", "unread"])
def test_no_text_is_asked_for_without_the_whole_glossary(
    tree: Tree, capsys: pytest.CaptureFixture[str], why: str
) -> None:
    refused = [Answer(raises=Refused(400))] if why == "unread" else []
    api = StandIn(
        fault=lambda x: "Wrong." if x["english"] == "Nudge" and why == "faulted" else None,
        first={tool.READER.name: list(refused)},
    )
    assert tree.run(api) == 2
    assert {x["english"] for items in api.sent() for x in items} == {"Nudge"}
    assert tree.read("app/ja.json") == {"greeting": "Good morning to everyone"}
    assert not (tree.root / "client/scripts/i18n-sources/ja.json").exists()
    assert "stopped after the glossary: 1 of its terms still pending" in capsys.readouterr().out
    # Once the term is there, the texts are asked for with it.
    api = StandIn()
    assert tree.run(api) == 0
    assert len(api.asked("Good morning to everyone")) == 1


def test_a_term_translated_anew_makes_the_texts_that_use_it_pending(tree: Tree) -> None:
    texts = {
        "a": "Nudging an Echo is a hint", "b": "A nudge is sent to it", "c": "Nothing of that kind", "d": "Renudge",
        "e": "It was egged on",
    }
    note = {"note": "A hint given to an Echo.", "forms": ["egged"]}
    tree.write("client/scripts/i18n-notes.json", {"glossary": {"nudge": note}})
    tree.write("g/en.json", {"nudge": "Nudge", "nudges": "Nudges"})
    tree.write("app/en.json", {**texts, "same": "Nudges"})
    tree.settle()
    # The same answer changes nothing.
    assert tree.run(StandIn(), "--force", "--catalogue", "glossary") == 0
    assert tree.record()["app"].keys() == {*texts, "same"}
    api = StandIn(lambda x: "合図" if x["english"] == "Nudge" else f"訳 {x['english']}")
    assert tree.run(api, "--force", "--catalogue", "glossary") == 0
    # The one that is a term too was given the term's answer.
    assert tree.record()["app"].keys() == {"c", "d", "same"}
    assert tree.record()["glossary"].keys() == {"nudge", "nudges"}
    api = StandIn()
    assert tree.run(api, "--catalogue", "app") == 0
    assert sorted(x["english"] for items in api.sent() for x in items) == sorted([texts["a"], texts["b"], texts["e"]])
    assert "Nudge" in api.calls[0]["system"][0]["text"] and "合図" in api.calls[0]["system"][0]["text"]


def test_a_term_that_was_its_english_makes_the_texts_that_use_it_pending_too(tree: Tree) -> None:
    """A new term is written as its English until it is translated, and the
    answer for a term can be its English: the texts were made without the
    translation it gets now."""
    tree.write("g/en.json", {"nudge": "Nudge", "same": "Portrait"})
    tree.write("app/en.json", {"a": "Nudging an Echo", "b": "Its portrait", "c": "Nothing of that kind"})
    tree.settle()
    tree.write("g/ja.json", {"nudge": "Nudge", "same": "Portrait"})
    assert tree.run(StandIn(), "--force", "--catalogue", "glossary") == 0
    assert tree.record()["app"].keys() == {"c"}


@pytest.mark.parametrize("before", [{}, {"account": "Profile"}])
def test_a_new_term_makes_the_texts_that_use_it_pending_when_its_text_stays(tree: Tree, before: dict[str, str]) -> None:
    """A term added, or given another English, whose answer is the text the
    language holds already."""
    tree.write("app/en.json", {"a": "Make an account", "c": "Nothing of that kind"})
    tree.write("g/en.json", {"nudge": "Nudge", **before})
    english = StandIn(lambda x: x["english"].replace("Profile", "Account"))
    assert tree.run(english, locale="fr") == 0
    assert tree.record("fr")["app"].keys() == {"a", "c"}
    tree.write("g/en.json", {"nudge": "Nudge", "account": "Account"})
    assert tree.command("--locale", "fr", "--sync") == 0
    assert tree.read("g/fr.json") == {"nudge": "Nudge", "account": "Account"}
    assert tree.run(english, "--catalogue", "glossary", locale="fr") == 0
    assert tree.record("fr")["app"].keys() == {"c"}


@pytest.mark.parametrize(
    ("english", "of"),
    [
        ("Hibernating", ["hibernate"]),
        ("What if? *", ["what-if"]),
        ("a 'what if' prompt", ["what-if"]),
        ("What-if", ["what-if"]),
        ("whatever if it does", []),
        ("Renudge", []),
        ("Two memories", ["memory"]),
        ("Life events", ["life event"]),
        ("Echo woken", ["wake"]),
        ("It woke at noon", ["wake"]),
        ("Waking", ["wake"]),
        ("awoken", []),
        ("Share Tokens", ["share link"]),
        ("temporary suspension", ["suspend"]),
        ("Unsuspend", ["suspend"]),
        ("Report submitted", ["report"]),
        ("Paid Subscribers", ["subscriber"]),
        ("A subscription", ["subscription"]),
        ("Private Shards", ["Shard", "Shards", "Private Shard"]),
        ("Community opt-out", ["community", "Community opt-out"]),
    ],
)
def test_the_glossary_terms_a_text_uses(english: str, of: list[str]) -> None:
    """With the repository's own glossary and notes."""
    notes = tool.load_notes()["glossary"]
    glossary = json.loads((REPO / "client/scripts/i18n-glossary/en.json").read_text(encoding="utf-8"))
    found = [
        term
        for key, term in glossary.items()
        if any(tool.uses(english, word) for word in (term, *notes[key].forms)) and term != "Echo"
    ]
    assert found == of


def test_a_text_that_quotes_a_pending_button_waits_for_it(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    long = "Press “Save now” when you are done with it"
    tree.write("app/en.json", {"button": "Save now", "help": long, "quoted": "“Save now”"})
    api = StandIn(fault=lambda x: "Wrong." if x["english"] == "Save now" else None)
    assert tree.run(api) == 2
    assert api.asked(long) == []
    # A short one that quotes it goes in the same list as it, so it waits for nothing.
    assert len(api.asked("“Save now”")) == 1
    assert "app: help: it quotes Save now, still pending" in capsys.readouterr().out
    api = StandIn()
    assert tree.run(api) == 0
    assert api.asked(long)[0]["quotes"] == {"Save now": ["訳 Save now"]}


def test_a_text_that_quotes_a_button_waits_for_each_one_of_that_english(tree: Tree) -> None:
    long = "Press “Save now” when you are done with it"
    tree.write("client/scripts/i18n-notes.json", {"glossary": {}, "app": {"draft": {"note": "Of a draft."}}})
    tree.write("app/en.json", {"button": "Save now", "draft": "Save now", "help": long})
    api = StandIn(fault=lambda x: "Wrong." if x.get("note") == "Of a draft." else None)
    assert tree.run(api) == 2
    assert api.asked(long) == []
    assert tree.record()["app"].keys() == {"button"}


def test_a_button_translated_anew_makes_the_longer_texts_that_quote_it_pending(tree: Tree) -> None:
    long = "Press “Save now” when you are done with it"
    tree.write("app/en.json", {
        "button": "Save now",
        "help": long,
        "bold": "You press <strong>Save now</strong> to end",
        "c": "Save now, please, all",
    })
    tree.settle()
    # The same answer changes nothing.
    assert tree.run(StandIn(), "--force", "--keys", "button") == 0
    assert tree.record()["app"].keys() == {"button", "help", "bold", "c"}
    api = StandIn(lambda x: "保存" if x["english"] == "Save now" else f"訳 {x['english']}")
    assert tree.run(api, "--force", "--keys", "button") == 0
    assert tree.record()["app"].keys() == {"button", "c"}
    # In a run that may ask for them, they are asked for with the new one.
    api = StandIn(lambda x: "保管" if x["english"] == "Save now" else f"訳 {x['english']}")
    tree.settle()
    assert tree.run(api, "--force", "--catalogue", "app") == 0
    assert api.asked(long)[0]["quotes"] == {"Save now": ["保管"]}
    assert tree.record()["app"].keys() == {"button", "help", "bold", "c"}


def test_a_new_answer_for_a_changed_button_is_in_the_same_runs_longer_texts(tree: Tree) -> None:
    long = "Press “Save now” when you are done with it"
    tree.write("app/en.json", {"button": "Store it", "help": long})
    tree.settle()
    tree.write("app/en.json", {"button": "Save now", "help": long})
    api = StandIn()
    assert tree.run(api) == 0
    assert api.asked(long)[0]["quotes"] == {"Save now": ["訳 Save now"]}


PROMOTE = {"promote": "Promote", "hint": "User ID to promote to Moderator"}


def names(tree: Tree, **named: list[str]) -> None:
    """Give each text of `app` a note that names others."""
    tree.write("client/scripts/i18n-notes.json", {"glossary": {}, "app": {k: {"with": x} for k, x in named.items()}})


def test_a_text_goes_with_the_ones_its_note_names(tree: Tree) -> None:
    names(tree, hint=["app:promote", "glossary:nudge"])
    tree.write("app/en.json", PROMOTE)
    api = StandIn()
    assert tree.run(api) == 0
    [hint] = api.asked(PROMOTE["hint"])
    assert hint["quotes"] == {"Promote": ["訳 Promote"], "Nudge": ["訳 Nudge"]}
    [read] = [x for items in api.sent(tool.READER) for x in items if x["english"] == PROMOTE["hint"]]
    assert read["quotes"] == hint["quotes"]
    # Both were there before the run: it asks once, with them.
    tree.write("app/en.json", {**PROMOTE, "hint": "User ID to promote to the role"})
    api = StandIn()
    assert tree.run(api) == 0
    assert [x["english"] for items in api.sent() for x in items] == ["User ID to promote to the role"]
    assert api.asked("User ID to promote to the role")[0]["quotes"] == hint["quotes"]


def test_a_named_text_is_accepted_before_the_one_that_names_it_is_asked_for(tree: Tree) -> None:
    """Whatever their lengths, and through as many texts as it takes."""
    texts = {"a": "Third", "b": "Second of all of them", "c": "First of all of them"}
    names(tree, a=["app:b"], b=["app:c"])
    tree.write("app/en.json", texts)
    api = StandIn()
    assert tree.run(api) == 0
    asked = [[x["english"] for x in items] for items in api.sent()]
    assert [asked[0], *asked[2:]] == [["Nudge"], [texts["c"]], [texts["b"]], [texts["a"]]]
    assert api.asked("Third")[0]["quotes"] == {texts["b"]: [f"訳 {texts['b']}"]}


def test_a_text_waits_for_one_that_its_named_text_goes_with(tree: Tree) -> None:
    """The named one is finished when the run starts, and is asked for again
    in it: the text that names it is asked for once, with the new one."""
    names(tree, a=["app:b"], b=["app:c"])
    tree.write("app/en.json", {"a": "Third", "b": "Second", "c": "First"})
    tree.settle()
    tree.write("app/en.json", {"a": "Third one", "b": "Second", "c": "First one"})
    api = StandIn(lambda x: f"新 {x['english']}")
    assert tree.run(api) == 0
    assert [x["english"] for items in api.sent() for x in items] == ["First one", "Second", "Third one"]
    assert api.asked("Third one")[0]["quotes"] == {"Second": ["新 Second"]}


def test_a_text_is_asked_for_when_what_its_named_text_goes_with_is_not(tree: Tree) -> None:
    """The named one has its translation, and nothing in this run changes it."""
    names(tree, a=["app:b"], b=["app:c"])
    tree.write("app/en.json", {"a": "Third", "b": "Second", "c": "First"})
    tree.settle()
    tree.write("app/en.json", {"a": "Third one", "b": "Second", "c": "First one"})
    api = StandIn(fault=lambda x: "Wrong." if x["english"] == "First one" else None)
    assert tree.run(api) == 2
    assert [x["english"] for items in api.sent() for x in items] == ["First one", "First one", "Third one"]
    assert api.asked("Third one")[0]["quotes"].keys() == {"Second"}


def test_a_term_is_asked_for_when_a_text_of_its_english_waits_for_it(tree: Tree) -> None:
    """The two are one question, and the text quotes a button whose note
    names the term."""
    long = "Press “Save now” when you are done"
    names(tree, button=["glossary:end"])
    tree.write("g/en.json", {"end": long})
    tree.write("app/en.json", {"button": "Save now", "help": long})
    api = StandIn()
    assert tree.run(api) == 0
    asked = [x["english"] for items in api.sent() for x in items]
    assert [x for x in asked if x in (long, "Save now")] == [long, "Save now"]


def test_a_text_that_shares_a_terms_question_waits_for_nothing_it_quotes(tree: Tree) -> None:
    """The button's note names the text itself, which has its answer from the
    term, so the two make no ring, and the button's answer changes neither."""
    long = "Press “Save now” when you are done"
    names(tree, button=["app:help"])
    tree.write("g/en.json", {"end": long})
    tree.write("app/en.json", {"button": "Save now", "help": long})
    api = StandIn()
    assert tree.run(api) == 0
    asked = [x["english"] for items in api.sent() for x in items]
    assert [x for x in asked if x in (long, "Save now")] == [long, "Save now"]
    api = StandIn(lambda x: f"保存 {x['english']}")
    assert tree.run(api, "--force", "--keys", "button") == 0
    assert tree.record()["app"].keys() == {"button", "help"}


def test_an_answer_taken_unasked_reaches_a_term_that_stands_before_it(tree: Tree) -> None:
    """The new term's English has its answer in the app, and the term above
    it goes with it, so that one is asked for in the same run."""
    tree.write("client/scripts/i18n-notes.json", {"glossary": {"back": {"with": ["glossary:tier"]}}})
    tree.write("g/en.json", {"back": "Go back up", "tier": "Tier"})
    tree.write("app/en.json", {"level": "Tier"})
    tree.settle()
    record = tree.record()
    del record["glossary"]["tier"]
    tree.write("client/scripts/i18n-sources/ja.json", record)
    tree.write("app/en.json", {"level": "Tier", "hello": "Hello there"})
    api = StandIn()
    assert tree.run(api) == 0
    assert api.asked("Tier") == []
    assert api.asked("Go back up")[0]["quotes"] == {"Tier": ["訳 Tier"]}


def test_a_taken_answer_waits_for_what_its_text_goes_with(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    """A new text with the English and the note of a finished one is not
    finished with that answer while the text they go with is pending."""
    names(tree, **{"x.*": ["app:promote"]})
    text = "Nobody holds this role yet"
    tree.write("app/en.json", {"promote": "Promote", "x": {"a": text}})
    tree.settle()
    old = tree.read("app/ja.json")["x"]["a"]
    tree.write("app/en.json", {"promote": "Appoint", "x": {"a": text, "b": text}})
    api = StandIn()
    assert tree.run(api, "--keys", "x.b") == 2
    assert api.sent() == []
    assert "app: x.b: it goes with app:promote, still pending" in capsys.readouterr().out
    assert tree.record()["app"].keys() == {"promote", "x.a"}

    # Both are asked for once the other is there.
    api = StandIn(lambda x: f"新 {x['english']}")
    assert tree.run(api) == 0
    [both] = api.asked(text)
    assert both["keys"] == ["app: x.a", "app: x.b"]
    assert both["quotes"] == {"Appoint": ["新 Appoint"]}
    assert tree.read("app/ja.json")["x"]["a"] == tree.read("app/ja.json")["x"]["b"] != old


def test_two_counted_texts_quote_each_other_in_different_forms(tree: Tree) -> None:
    """Each form waits for its own texts, so these are no ring."""
    tree.write("app/en.json", {
        "a_one": 'Tap "Choice" to confirm {{count}}', "a_other": "Items",
        "b_one": 'Tap "Items" to confirm {{count}}', "b_other": "Choice",
    })
    api = StandIn()
    assert tree.run(api, locale="fr") == 0
    assert api.asked('Tap "Items" to confirm {{count}}')[0]["quotes"] == {"Items": ["訳 Items"]}
    assert api.asked('Tap "Choice" to confirm {{count}}')[0]["quotes"] == {"Choice": ["訳 Choice"]}


def test_a_ring_only_a_form_english_lacks_is_in_is_refused(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    """The two forms English has are told apart by notes of their own, so the
    counted text's note, which names the button, is that of the others."""
    tree.write("app/en.json", {"x_one": "{{count}} hour", "x_other": "{{count}} hours", "y": "Hours"})
    tree.write("client/scripts/i18n-notes.json", {"app": {
        "x_one": {"note": "One."}, "x_other": {"note": "Several."},
        "x": {"with": ["app:y"]}, "y": {"with": ["app:x"]},
    }})
    assert tree.command("--check") == 1
    assert "these texts wait for each other: app:" in capsys.readouterr().err


def test_a_groups_note_names_one_of_the_group(tree: Tree) -> None:
    """The others go with it, and it waits for nothing."""
    names(tree, **{"x.*": ["app:x.promote"]})
    tree.write("app/en.json", {"x": {"promote": "Promote", "hint": "To promote", "empty": "None to promote"}})
    api = StandIn()
    assert tree.run(api) == 0
    assert "quotes" not in api.asked("Promote")[0]
    for text in ("To promote", "None to promote"):
        assert [x["quotes"] for x in api.asked(text)] == [{"Promote": ["訳 Promote"]}]


def test_a_term_goes_with_the_term_its_note_names_in_the_glossarys_own_pass(tree: Tree) -> None:
    tree.write("client/scripts/i18n-notes.json", {"glossary": {"back": {"with": ["glossary:tier"]}}})
    tree.write("g/en.json", {"back": "upgrade back", "tier": "tier"})
    api = StandIn()
    assert tree.run(api) == 0
    assert [[x["english"] for x in items] for items in api.sent()][:2] == [["tier"], ["upgrade back"]]
    assert api.asked("upgrade back")[0]["quotes"] == {"tier": ["訳 tier"]}
    assert len(api.asked("Good morning to everyone")) == 1


def test_a_term_whose_named_one_stays_pending_stops_the_language(
    tree: Tree, capsys: pytest.CaptureFixture[str]
) -> None:
    tree.write("client/scripts/i18n-notes.json", {"glossary": {"back": {"with": ["glossary:tier"]}}})
    tree.write("g/en.json", {"back": "upgrade back", "tier": "tier"})
    api = StandIn(fault=lambda x: "Wrong." if x["english"] == "tier" else None)
    assert tree.run(api) == 2
    assert {x["english"] for items in api.sent() for x in items} == {"tier"}
    said = capsys.readouterr().out
    assert "stopped after the glossary: 2 of its terms still pending" in said
    assert "glossary: back: it goes with glossary:tier, still pending" in said


@pytest.mark.parametrize("why", ["faulted", "not chosen"])
def test_a_text_whose_named_one_stays_pending_is_left_and_says_so(
    tree: Tree, capsys: pytest.CaptureFixture[str], why: str
) -> None:
    names(tree, hint=["app:promote"])
    tree.write("app/en.json", PROMOTE)
    api = StandIn(fault=lambda x: "Wrong." if x["english"] == "Promote" else None)
    assert tree.run(api, "--keys", "hint" if why == "not chosen" else "hint,promote") == 2
    assert api.asked(PROMOTE["hint"]) == []
    assert len(api.asked("Promote")) == (2 if why == "faulted" else 0)
    assert "app: hint: it goes with app:promote, still pending" in capsys.readouterr().out
    assert tree.read("app/ja.json") == PROMOTE


def test_a_text_that_quotes_and_names_pending_ones_says_both(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    names(tree, help=["app:promote"])
    tree.write("app/en.json", {**PROMOTE, "save": "Save now", "help": "Press “Save now” when you are done"})
    assert tree.run(StandIn(), "--keys", "help") == 2
    assert "app: help: it quotes Save now and it goes with app:promote, still pending" in capsys.readouterr().out


def test_a_named_text_translated_anew_makes_those_that_name_it_pending(tree: Tree) -> None:
    names(tree, hint=["app:promote"], far=["app:hint"])
    tree.write("app/en.json", {**PROMOTE, "far": "Of the hint", "c": "Promote is not named"})
    tree.settle()
    # The same answer changes nothing.
    assert tree.run(StandIn(), "--force", "--keys", "promote") == 0
    assert tree.record()["app"].keys() == {"promote", "hint", "far", "c"}
    anew = StandIn(lambda x: "任命" if x["english"] == "Promote" else f"訳 {x['english']}")
    assert tree.run(anew, "--force", "--keys", "promote") == 0
    assert tree.record()["app"].keys() == {"promote", "far", "c"}
    # The next run asks for it with the new one, and for no other.
    api = StandIn(lambda x: f"新 {x['english']}")
    assert tree.run(api) == 0
    assert [x["english"] for items in api.sent() for x in items] == [PROMOTE["hint"], "Of the hint"]
    assert api.asked(PROMOTE["hint"])[0]["quotes"] == {"Promote": ["任命"]}
    assert api.asked("Of the hint")[0]["quotes"] == {PROMOTE["hint"]: [f"新 {PROMOTE['hint']}"]}


def test_a_named_text_that_is_new_makes_the_one_that_names_it_pending(tree: Tree) -> None:
    """Its answer can be the text it holds already, as its English is."""
    tree.write("app/en.json", {"hint": PROMOTE["hint"]})
    tree.settle()
    names(tree, hint=["app:promote"])
    tree.write("app/en.json", PROMOTE)
    api = StandIn(lambda x: "Promote" if x["english"] == "Promote" else "訳")
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(tool, "written_in", lambda text, locale: True)
        assert tree.run(api) == 0
    assert api.asked(PROMOTE["hint"])[0]["quotes"] == {"Promote": ["Promote"]}


def test_a_counted_text_is_named_without_its_form(tree: Tree) -> None:
    names(tree, hint=["app:votes"])
    votes = {"votes_one": "{{count}} vote", "votes_other": "{{count}} votes"}
    tree.write("app/en.json", {"hint": "How votes are said", **votes})
    form = re.compile(r"(?<=the form `)[a-z]+")
    api = StandIn(lambda x: f"да {''.join(form.findall(x.get('plural', '')))} {x['english']}")
    assert tree.run(api, locale="ru") == 0
    assert api.asked("How votes are said")[0]["quotes"] == {
        "{{count}} vote": ["да one {{count}} vote"],
        "{{count}} votes": [f"да {x} {{{{count}}}} votes" for x in ("few", "many", "other")],
    }


@pytest.mark.parametrize(
    ("glossary", "app", "said"),
    [
        ({}, {"hint": ["app:promoted"]}, "app: hint goes with app:promoted, which is no text"),
        ({}, {"hint": ["promote"]}, "app: hint goes with promote, not <catalogue>:<key>"),
        ({}, {"hint": ["app:"]}, "app: hint goes with app:, not <catalogue>:<key>"),
        ({}, {"hint": [":promote"]}, "app: hint goes with :promote, not <catalogue>:<key>"),
        ({}, {"hint": ["apps:promote"]}, "app: hint goes with apps:promote, which is no text"),
        ({}, {"hint": ["app:votes_one"]}, "app: hint goes with app:votes_one, which is no text"),
        ({"nudge": ["app:promote"]}, {}, "the term nudge goes with app:promote, which is no term"),
        ({}, {"hint": ["app:hint"]}, "these texts wait for each other: app:hint"),
        ({}, {"hint": ["app:promote"], "promote": ["app:hint"]}, "these texts wait for each other: app:"),
        ({"nudge": ["glossary:nudge"]}, {}, "these texts wait for each other: glossary:nudge"),
        # A group's note names two of its own, so each waits for the other.
        ({}, {"x.*": ["app:x.a", "app:x.b"]}, "these texts wait for each other: app:x."),
        ({}, {"x.a": ["app:x.a"]}, "these texts wait for each other: app:x.a"),
        # `help` waits for the button it quotes, too.
        ({}, {"promote": ["app:help"]}, "these texts wait for each other: app:"),
    ],
)
@pytest.mark.parametrize("mode", ["--check", "--sync"])
def test_a_note_that_names_no_text_or_makes_a_ring_is_refused(
    tree: Tree, capsys: pytest.CaptureFixture[str], glossary: dict[str, Any], app: dict[str, Any], said: str, mode: str
) -> None:
    tree.write("client/scripts/i18n-notes.json", {
        name: {key: {"with": x} for key, x in named.items()} for name, named in (("glossary", glossary), ("app", app))
    })
    tree.write("app/en.json", {
        **PROMOTE, "help": "Press “Promote” when you are sure",
        "votes_one": "One vote", "votes_other": "{{count}} votes", "x": {"a": "Up", "b": "Down"},
    })
    assert tree.command(mode) == 1
    assert said in capsys.readouterr().err


def test_a_glossary_left_pending_stops_nothing_when_nothing_else_is_chosen(
    tree: Tree, capsys: pytest.CaptureFixture[str]
) -> None:
    api = StandIn(fault=lambda x: "Wrong.")
    assert tree.run(api, "--catalogue", "glossary") == 2
    assert "stopped" not in capsys.readouterr().out


def test_each_call_is_in_the_form_the_api_takes(tree: Tree) -> None:
    """Neither model takes a temperature, a forced tool or a `thinking`
    that is off, and each has its effort said and its rules cached."""
    api = StandIn()
    assert tree.run(api) == 0
    assert {call["model"] for call in api.calls} == {"claude-opus-5-6", "claude-sonnet-5-6"}
    for call in api.calls:
        assert call.keys() == {"model", "max_tokens", "system", "messages", "output_config"}
        assert call["output_config"]["effort"] == "medium"
        assert call["output_config"]["format"]["type"] == "json_schema"
        assert call["output_config"]["format"]["schema"]["additionalProperties"] is False
        assert [block["cache_control"] for block in call["system"]] == [{"type": "ephemeral"}]


def test_the_same_english_is_asked_once_and_twice_when_its_notes_differ(tree: Tree) -> None:
    tree.write("app/en.json", {"a": {"save": "Save"}, "b": {"save": "Save"}, "c": {"save": "Save"}})
    tree.write("client/scripts/i18n-notes.json", {"app": {"c.save": {"note": "Money kept, not a file."}}})
    api = StandIn(lambda x: "貯金" if "note" in x else "保存")
    assert tree.run(api, "--catalogue", "app") == 0
    assert [(x["keys"], x.get("note")) for x in api.asked("Save")] == [
        (["app: a.save", "app: b.save"], None),
        (["app: c.save"], "Money kept, not a file."),
    ]
    assert tree.read("app/ja.json") == {"a": {"save": "保存"}, "b": {"save": "保存"}, "c": {"save": "貯金"}}

    # A key added later takes the answer the others have, unasked.
    tree.write("app/en.json", {"a": {"save": "Save"}, "b": {"save": "Save"}, "c": {"save": "Save"}, "d": "Save"})
    api = StandIn()
    assert tree.run(api, "--catalogue", "app") == 0
    assert api.calls == []
    assert tree.read("app/ja.json")["d"] == "保存"


# ---------------------------------------------------------------------------
# What is pending
# ---------------------------------------------------------------------------
def test_a_value_is_pending_until_the_record_has_its_english(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    # A translation nobody recorded the English of is asked for.
    tree.write("app/ja.json", {"greeting": "おはよう"})
    assert tree.command("--locale", "ja", "--check") == 2
    assert capsys.readouterr().out == "ja: 3 pending (glossary 1, app 1, mail 1)\n"
    tree.settle()
    assert tree.record()["app"] == {"greeting": tool.digest("Good morning to everyone")}
    capsys.readouterr()
    assert tree.command("--locale", "ja", "--check") == 0
    assert capsys.readouterr().out == "ja: 0 pending\n"

    tree.write("app/en.json", {"greeting": "Good evening to everyone"})
    api = StandIn()
    assert tree.run(api) == 0
    assert [x["english"] for items in api.sent() for x in items] == ["Good evening to everyone"]
    assert tree.read("app/ja.json") == {"greeting": "訳 Good evening to everyone"}


def test_an_accepted_answer_that_is_its_english_is_not_asked_for_again(tree: Tree) -> None:
    tree.write("app/en.json", {"ok": "OK"})
    assert tree.run(StandIn(lambda x: x["english"]), locale="de") == 0
    assert tree.read("app/de.json") == {"ok": "OK"}
    again = StandIn()
    assert tree.run(again, locale="de") == 0
    assert again.calls == []


def test_force_asks_again_and_keys_and_catalogues_choose(tree: Tree) -> None:
    tree.write("app/en.json", {"a": {"one": "First of them all"}, "b": "Second of them all"})
    tree.settle()
    api = StandIn()
    assert tree.run(api, "--force", "--keys", "a.one") == 0
    assert [x["english"] for items in api.sent() for x in items] == ["First of them all"]
    api = StandIn()
    assert tree.run(api, "--force", "--catalogue", "mail") == 0
    assert [x["keys"] for items in api.sent() for x in items] == [["mail: hello.body"]]


def test_a_forced_value_whose_answer_is_not_accepted_is_pending(tree: Tree) -> None:
    tree.write("app/en.json", {"a": "First of them all", "b": "Second of them all", "same": "First of them all"})
    tree.settle()
    held, made = tree.read("app/ja.json"), tree.record()["app"]
    api = StandIn(lambda x: "新しい", lambda x: "Wrong." if x["english"] == "First of them all" else None)
    assert tree.run(api, "--force", "--keys", "a,b") == 2
    # It shows what it had, and so does the key that shares its question.
    assert tree.read("app/ja.json") == {**held, "b": "新しい"}
    assert tree.record()["app"] == {"b": made["b"]}
    # An ordinary run asks for it again.
    api = StandIn(lambda x: "正しい")
    assert tree.run(api) == 0
    assert [x["english"] for items in api.sent() for x in items] == ["First of them all"]
    assert tree.read("app/ja.json") == {"a": "正しい", "b": "新しい", "same": "正しい"}


def test_a_forced_run_that_stops_leaves_the_rest_for_the_next(tree: Tree, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tool, "BATCH_VALUES", 1)
    tree.write("app/en.json", {"a": "First of them all", "b": "Second of them all"})
    tree.settle()
    down = Answer(raises=Refused(400))
    api = StandIn(lambda x: "新しい", first={tool.TRANSLATOR.name: [None, down]})
    assert tree.run(api, "--force", "--catalogue", "app") == 2
    assert tree.read("app/ja.json") == {"a": "新しい", "b": "訳 Second of them all"}
    assert tree.record()["app"].keys() == {"a"}


def test_a_forced_term_and_the_text_that_shares_its_question_are_asked_for_once(tree: Tree) -> None:
    tree.write("client/scripts/i18n-notes.json", {
        name: {key: {"note": "A hint."}} for name, key in (("glossary", "nudge"), ("app", "title"))
    })
    tree.write("app/en.json", {"title": "Nudge"})
    tree.settle()
    api = StandIn(lambda x: "合図")
    assert tree.run(api, "--force", "--catalogue", "app,glossary") == 0
    assert len(api.asked("Nudge")) == 1
    assert (tree.read("g/ja.json"), tree.read("app/ja.json")) == ({"nudge": "合図"}, {"title": "合図"})


# ---------------------------------------------------------------------------
# The checks on an answer
# ---------------------------------------------------------------------------
NAMES = tool.load_names()


@pytest.mark.parametrize(
    ("english", "answer", "locale", "keep", "said"),
    [
        ("Hello", "  \n", "de", (), "It has no text."),
        ("Hello", "H\ufffdllo", "de", (), "a letter was lost"),
        ("Hi {{name}}", "Hallo {{Name}}", "de", (), "lost ['{{name}}'], added ['{{Name}}']"),
        ("Hi {{name}}", "Hallo", "de", (), "lost ['{{name}}'], added []"),
        ("Go", "Los {{name}}", "de", (), "lost [], added ['{{name}}']"),
        ("<b>Go</b>", "<b>Los", "de", (), "lost ['</b>'], added []"),
        ("Hi {% if x %}you{% endif %}", "Hallo {% if x %}du", "de", (), "lost ['{% endif %}']"),
        ("See [terms](/terms)", "Siehe [Bedingungen](/agb)", "de", (), "lost ['(/terms)'], added ['(/agb)']"),
        ("**Now**", "Jetzt", "de", (), "lost ['**', '**']"),
        ("In 30 days", "In 3 Tagen", "de", (), "Its numbers differ: lost ['30'], added ['3']."),
        ("In 30 days", "In Tagen", "de", (), "Its numbers differ: lost ['30'], added []."),
        ("In 30 days", "In 30 Tagen, 3 Tagen", "de", (), "Its numbers differ: lost [], added ['3']."),
        ("In 3 days", "In 3 Tagen, 30", "de", (), "Its numbers differ: lost [], added ['30']."),
        ("30 days of 30", "30 Tage", "de", (), "Its numbers differ: lost ['30'], added []."),
        ("Type DELETE", "LÖSCHEN eingeben", "de", ("DELETE",), "have to stand in it as they are: DELETE."),
        ("Your Echo", "Dein Echoes", "de", (), ""),
        ("Your Echo", "Votre Écho", "fr", (), "have to stand in it as they are: Echo."),
        ("Good morning", "Good morning", "ja", (), "no word in the language's own letters"),
        ("Good morning", "Dobroe utro", "ru", (), "no word in the language's own letters"),
        # Each of these is right.
        ("Hi {{name}}, 1,000 coins", "Hallo {{name}}, 1.000 Münzen", "de", (), ""),
        ("In 30 days", "خلال ٣٠ يومًا", "ar", (), ""),
        ("Enable 3D portraits and environments", "3Dのポートレートと3Dの環境を有効にする", "ja", (), ""),
        ("1,000 coins", "1000 Münzen", "de", (), ""),
        ("1,234,567 lines", "12,34,567 पंक्तियाँ", "hi", (), ""),
        # A plain, a no-break, a narrow no-break and a thin space.
        ("95,000 lines", "95 000 lignes", "fr", (), ""),
        ("95,000 lines", "95\u00a0000 lignes", "fr", (), ""),
        ("95,000 lines", "95\u202f000 lignes", "fr", (), ""),
        ("95,000 lines", "95\u2009000 lignes", "fr", (), ""),
        ("1,234,567 lines", "1 234 567 lignes", "fr", (), ""),
        ("1,234,567 lines", "1\u2009234\u2009567 lignes", "fr", (), ""),
        ("1,234.56 euros", "1 234,56 euros", "fr", (), ""),
        ("95,000 lines", "٩٥ ٠٠٠ سطر", "ar", (), ""),
        ("In 2026, 500 people", "En 2026 500 personnes", "fr", (), ""),
        ("In 2026, 500 people", "En 2026\u00a0500 personnes", "fr", (), ""),
        ("In 2026, 500 people", "En 2026\u202f500 personnes", "fr", (), ""),
        ("95,000 lines", "95\u00a000 lignes", "fr", (), "Its numbers differ: lost ['95000'], added ['00', '95']."),
        ("1,234,567 lines", "1\u00a0234 567 lignes", "fr", (), ""),
        ("1,234,567 lines", "1 234\u202f567 lignes", "fr", (), ""),
        ("1,234.5 lines", "1\u202f234,5 lignes", "fr", (), ""),
        ("1<br/>234 lines", "1<br/>\n234 lignes", "fr", (), ""),
        ("1<br/>234 lines", "1234<br/> lignes", "fr", (), "Its numbers differ: lost ['1', '234'], added ['1234']."),
        ("95,000 lines", "95 00 lignes", "fr", (), "Its numbers differ: lost ['95000'], added ['00', '95']."),
        ("95,000 lines", "95 0000 lignes", "fr", (), "Its numbers differ: lost ['95000'], added ['0000', '95']."),
        ("2,026,500 lines", "2026 500 lignes", "fr", (), "lost ['2026500'], added ['2026', '500']."),
        ("1.5, then 200", "1,5 200", "fr", (), ""),
        ("On 5 May 2026", "2026年5月5日", "ja", (), ""),
        ("In May, and in May alone", "5月、5月だけ", "ja", (), ""),
        ("In May it ends", "5月に、つまり5月中に終わる", "ja", (), ""),
        ("In May it ends", "6月に終わる", "ja", (), "Its numbers differ: lost [], added ['6']."),
        ("In May", "Im Mai", "de", (), ""),
        ("Echo", "Echo", "ja", (), ""),
        ("God Mode", "God Mode", "th", ("God Mode",), ""),
        ("{{count}} / {{max}}", "{{count}} / {{max}}", "ko", (), ""),
        ("An echo of it", "Un écho", "fr", (), ""),
        ("Echoing halls", "Des salles sonores", "fr", (), ""),
        ("A PreEcho sound", "Un son avant", "fr", (), ""),
    ],
)
def test_the_checks_on_an_answer(english: str, answer: str, locale: str, keep: tuple[str, ...], said: str) -> None:
    found = tool.faults(english, answer, locale, NAMES, keep)
    if said:
        assert len(found) == 1
        assert said in found[0]
    else:
        assert found == []


@pytest.mark.parametrize(
    ("locale", "tag"),
    [("ar", '<html lang="ar" dir="rtl">'), ("ur", '<html lang="ur" dir="rtl">'), ("ja", '<html lang="ja">')],
)
def test_the_tool_writes_an_emails_html_tag(tree: Tree, locale: str, tag: str) -> None:
    letters = {"ar": "مرحبا", "ur": "سلام", "ja": "今日は"}[locale]
    api = StandIn(lambda x: x["english"].replace("Hello", letters) if "Hello" in x["english"] else letters)
    assert tree.run(api, locale=locale) == 0
    body = (tree.root / f"mail/{locale}/hello.body.tera").read_text(encoding="utf-8")
    assert body == f"{tag}<p>{letters}</p></html>\n"


# ---------------------------------------------------------------------------
# The second model, and answers that cannot be used
# ---------------------------------------------------------------------------
def test_a_faulted_value_is_asked_for_once_more_with_its_fault(tree: Tree) -> None:
    api = StandIn(
        lambda x: "正しい" if "fault" in x else "違う",
        lambda x: "It means another thing." if x["answer"] == "違う" and x["keys"] == ["app: greeting"] else None,
    )
    assert tree.run(api, "--catalogue", "app") == 0
    assert [x.get("fault") for x in api.asked("Good morning to everyone")] == [None, "It means another thing."]
    assert tree.read("app/ja.json") == {"greeting": "正しい"}
    assert "greeting" in tree.record()["app"]


def test_a_value_faulted_twice_keeps_what_it_had_and_stays_pending(
    tree: Tree, capsys: pytest.CaptureFixture[str]
) -> None:
    tree.write("app/ja.json", {"greeting": "前の訳"})
    # The check faults the first answer, and the reader the second.
    api = StandIn(
        lambda x: "違う" if "fault" in x else "wrong letters" if "app: greeting" in x["keys"] else "訳",
        lambda x: "Still wrong." if x["keys"] == ["app: greeting"] else None,
    )
    assert tree.run(api, "--catalogue", "app") == 2
    assert api.asked("Good morning to everyone")[1]["fault"] == "It has no word in the language's own letters."
    assert len(api.asked("Good morning to everyone")) == 2
    assert tree.read("app/ja.json") == {"greeting": "前の訳"}
    assert "app" not in tree.record()
    out = capsys.readouterr().out
    assert "- `ja`: 1 written, 1 left pending" in out
    assert "  - app: greeting: faulted twice: Still wrong." in out


def test_no_answer_is_written_unread(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    down = Answer(raises=ConnectionError("the reader is down"))
    api = StandIn(first={tool.READER.name: [None, *[down] * tool.TRIES]})
    assert tree.run(api, "--catalogue", "app") == 2
    assert tree.read("app/ja.json") == {"greeting": "Good morning to everyone"}
    assert "app" not in tree.record()
    assert "app: greeting: not read: the call to claude-sonnet-5-6 failed: ConnectionError" in capsys.readouterr().out


@pytest.mark.parametrize("stop", ["refusal", "max_tokens", "schema_enforcement_failed"])
def test_a_call_that_stops_early_writes_nothing(tree: Tree, capsys: pytest.CaptureFixture[str], stop: str) -> None:
    # Its text looks whole, so only its stop says that it is not.
    api = StandIn(first={tool.TRANSLATOR.name: [None, Answer(stop), Answer(stop)]})
    assert tree.run(api, "--catalogue", "app") == 2
    # A schema that was not kept is asked for once more, since that can pass.
    assert len(api.asked("Good morning to everyone")) == (2 if stop == "schema_enforcement_failed" else 1)
    assert tree.read("app/ja.json") == {"greeting": "Good morning to everyone"}
    assert "app" not in tree.record()
    assert f"not answered: claude-opus-5-6 stopped with {stop}" in capsys.readouterr().out


def test_a_schema_kept_at_the_second_try_is_taken(tree: Tree) -> None:
    api = StandIn(first={tool.TRANSLATOR.name: [None, Answer("schema_enforcement_failed")]})
    assert tree.run(api, "--catalogue", "app") == 0
    assert tree.read("app/ja.json") == {"greeting": "訳 Good morning to everyone"}


def test_an_answer_cut_short_is_asked_for_again_as_two_halves(tree: Tree) -> None:
    tree.write("app/en.json", {f"k{i}": f"This is the text number {i}" for i in range(4)})
    api = StandIn(first={tool.TRANSLATOR.name: [None, Answer("max_tokens"), Answer(text='{"translations": [{"id"')]})
    assert tree.run(api, "--catalogue", "app") == 0
    assert [[x["id"] for x in items] for items in api.sent()[1:]] == [[0, 1, 2, 3], [0, 1], [0], [1], [2, 3]]
    assert tree.read("app/ja.json") == {f"k{i}": f"訳 This is the text number {i}" for i in range(4)}


@pytest.mark.parametrize("stop", ["limit", "calls", "cancelled"])
def test_what_was_read_is_kept_when_a_later_half_stops_the_language(
    tree: Tree, monkeypatch: pytest.MonkeyPatch, stop: str
) -> None:
    tree.settle()
    tree.write("app/en.json", {f"k{i}": f"This is the text number {i}" for i in range(4)})
    api = StandIn()
    ask, reads = tool.Api.ask, []

    def read(self: Any, model: Any, system: str, items: list[Item], *rest: Any) -> Any:
        if model is tool.READER:
            reads.append([x["id"] for x in items])
            if len(reads) == 1:
                raise tool.NoAnswer("cut short")
            if len(reads) == 3:
                raise {"limit": tool.LimitReached, "calls": tool.CallsFail}.get(stop, KeyboardInterrupt)(stop)
        return ask(self, model, system, items, *rest)

    monkeypatch.setattr(tool.Api, "ask", read)
    if stop == "cancelled":
        with pytest.raises(KeyboardInterrupt):
            tree.run(api)
    else:
        assert tree.run(api) == (2 if stop == "limit" else 1)
    assert reads == [[0, 1, 2, 3], [0, 1], [2, 3]]
    assert tree.record()["app"].keys() == {"k0", "k1"}
    assert tree.read("app/ja.json") == {
        f"k{i}": ("訳 " if i < 2 else "") + f"This is the text number {i}" for i in range(4)
    }


@pytest.mark.parametrize(
    "text",
    [
        '{"translations": [{"id": 0, "text": "訳"}, {"id": 0, "text": "訳"}]}',
        '{"translations": [{"id": 9, "text": "訳"}]}',
        '{"translations": [{"id": 0}]}',
        "[]",
    ],
)
def test_an_answer_that_names_no_text_it_was_sent_is_not_taken(tree: Tree, text: str) -> None:
    api = StandIn(first={tool.TRANSLATOR.name: [None, Answer(text=text)]})
    assert tree.run(api, "--catalogue", "app") == 2
    assert tree.read("app/ja.json") == {"greeting": "Good morning to everyone"}


def test_a_text_the_answer_leaves_out_is_asked_for_again(tree: Tree) -> None:
    api = StandIn(first={tool.TRANSLATOR.name: [None, Answer(text='{"translations": []}')]})
    assert tree.run(api, "--catalogue", "app") == 0
    assert [x.get("fault") for x in api.asked("Good morning to everyone")] == [None, "It has no text."]


def test_a_reader_that_keeps_failing_stops_the_language_while_the_translator_answers(
    tree: Tree, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool, "BATCH_VALUES", 1)
    tree.write("app/en.json", {f"k{i}": f"This is the text number {i}" for i in range(9)})
    down = Answer(raises=Refused(400))
    api = StandIn(first={tool.READER.name: [None, *[down] * 9]})
    assert tree.run(api, "--catalogue", "app") == 1
    # No fourth translation is paid for that nobody would read.
    assert len(api.sent()) == 1 + 3
    assert "3 calls to claude-sonnet-5-6 failed in a row" in capsys.readouterr().out


def test_calls_that_keep_failing_stop_the_language_with_code_1(
    tree: Tree, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool, "BATCH_VALUES", 1)
    tree.write("app/en.json", {f"k{i}": f"This is the text number {i}" for i in range(9)})
    down = Answer(raises=ConnectionError("down"))
    api = StandIn(first={tool.TRANSLATOR.name: [None, None, *[down] * 9]})
    assert tree.run(api, "--catalogue", "app") == 1
    # Three calls of three tries each, after the two that passed.
    assert len(api.sent()) == 2 + 9
    texts = tree.read("app/ja.json")
    assert texts["k0"] == "訳 This is the text number 0"
    assert texts["k1"] == "This is the text number 1"
    assert tree.record()["app"].keys() == {"k0"}
    assert "3 calls to claude-opus-5-6 failed in a row, the last with ConnectionError: down" in capsys.readouterr().out


def test_a_forced_run_stopped_at_its_first_call_leaves_its_values_pending(
    tree: Tree, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    tree.settle()
    held = tree.read("app/ja.json")

    def cancelled(*_: Any) -> None:
        raise KeyboardInterrupt

    monkeypatch.setattr(tool.Api, "ask", cancelled)
    with pytest.raises(KeyboardInterrupt):
        tree.run(StandIn(), "--force")
    monkeypatch.undo()
    assert not tree.record().get("app")
    said = "- `ja`: 0 written, 3 left pending, $0.00; stopped from outside, by a cancel or the step's time limit"
    assert said in capsys.readouterr().out
    assert tree.read("app/ja.json") == held


def test_a_call_stopped_from_outside_counts_as_all_it_could_have_cost(
    tree: Tree, capsys: pytest.CaptureFixture[str]
) -> None:
    api = StandIn(first={tool.TRANSLATOR.name: [Answer(raises=KeyboardInterrupt())]})
    with pytest.raises(KeyboardInterrupt):
        tree.run(api)
    assert len(api.calls) == 1
    spent = re.search(r"left pending, \$(\d+\.\d\d); stopped from outside", capsys.readouterr().out)
    assert spent and float(spent[1]) > 0


def test_two_languages_files_of_one_name_are_written_apart(tree: Tree, monkeypatch: pytest.MonkeyPatch) -> None:
    parts: list[Path] = []
    replace = Path.replace

    def seen(path: Path, to: Path) -> Path:
        parts.append(path)
        return replace(path, to)

    monkeypatch.setattr(Path, "replace", seen)
    for locale in ("ja", "ko"):
        tool._write(tree.root / f"mail/{locale}/reset.tera", locale)
    staged = [part.relative_to(tree.root / ".tmp").as_posix() for part in parts]
    assert staged == ["mail/ja/reset.tera", "mail/ko/reset.tera"]


def test_a_run_stopped_while_it_writes_leaves_each_file_whole(tree: Tree, monkeypatch: pytest.MonkeyPatch) -> None:
    tree.settle()
    held = tree.read("app/ja.json")
    tree.write("app/en.json", {"greeting": "Good evening to everyone"})
    write = Path.write_text

    def stopped(path: Path, text: str, **how: Any) -> int:
        write(path, text[: len(text) // 2], **how)
        raise KeyboardInterrupt

    monkeypatch.setattr(Path, "write_text", stopped)
    with pytest.raises(KeyboardInterrupt):
        tool._write(tree.root / "app/ja.json", tool.dump_json({"greeting": "訳 Good evening to everyone"}))
    assert tree.read("app/ja.json") == held
    # What it leaves is where git does not look, so no branch carries it.
    assert sorted(p.relative_to(tree.root).as_posix() for p in tree.root.rglob("ja.json*")) == [
        ".tmp/app/ja.json",
        "app/ja.json",
        "client/scripts/i18n-sources/ja.json",
        "g/ja.json",
    ]
    assert ".tmp/" in (REPO / ".gitignore").read_text(encoding="utf-8").splitlines()


# ---------------------------------------------------------------------------
# What it costs
# ---------------------------------------------------------------------------
def test_a_language_stops_before_its_limit_and_keeps_what_is_finished(
    tree: Tree, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool, "BATCH_VALUES", 1)
    texts = {f"k{i}": f"This is the text number {i}" for i in range(40)}
    tree.write("app/en.json", texts)
    # Every answer is as long as its call allows.
    api = StandIn(tokens=None)
    assert tree.run(api) == 2
    spent = sum(
        call["max_tokens"] * (20 if call["model"] == tool.TRANSLATOR.name else 10) / 1e6 for call in api.calls
    )
    assert 4 < spent <= tool.LIMIT == 5
    out = capsys.readouterr().out
    assert f"${spent:.2f}; stopped at ${spent:.2f}: the next call could pass the $5.00 limit" in out
    # What was read is kept and recorded, and the rest is still English.
    finished = tree.record()["app"].keys()
    assert 0 < len(finished) < len(texts)
    assert tree.read("app/ja.json") == {k: f"訳 {v}" if k in finished else v for k, v in texts.items()}
    # The next run asks for the rest alone.
    api = StandIn()
    assert tree.run(api, "--catalogue", "app") == 0
    assert sum(len(items) for items in api.sent()) == len(texts) - len(finished)


ASK = (tool.TRANSLATOR, "system", [{"id": 0, "english": "x"}], "translations", "text", 1000)


def test_each_try_that_fails_counts_as_all_it_could_have_cost(tree: Tree, monkeypatch: pytest.MonkeyPatch) -> None:
    # It may have been answered, and paid for, before the connection was lost.
    lost = [Answer(raises=ConnectionError("lost")) for _ in range(9)]
    api = tool.Api(StandIn(first={tool.TRANSLATOR.name: list(lost)}))
    with pytest.raises(tool.NoAnswer):
        api.ask(*ASK)
    assert len(api.client.calls) == tool.TRIES == 3
    assert tree.waits == [10, 20]
    once = api.spent / 3
    assert once > (tool.THINKING_TOKENS + 2000) * 20 / 1e6
    # So a second try that could pass the limit is not made.
    monkeypatch.setattr(tool, "LIMIT", 1.5 * once)
    api = tool.Api(StandIn(first={tool.TRANSLATOR.name: list(lost)}))
    with pytest.raises(tool.LimitReached):
        api.ask(*ASK)
    assert len(api.client.calls) == 1


@pytest.mark.parametrize(
    ("error", "waits"),
    [
        (Refused(429, retry_after="7"), [7]),
        (Refused(429, retry_after="900"), [60]),
        (Refused(429, retry_after="Thu, 24 Dec 2026 01:00:00 GMT"), [10]),
        (Refused(529), [10]),
        (Refused(408), [10]),
        (Refused(409), [10]),
        # An error that comes while the answer is being written.
        (Refused(200), [10]),
        (ConnectionError("lost"), [10]),
        # The same request would be refused again.
        (Refused(400), None),
        (Refused(401), None),
    ],
)
def test_a_call_is_tried_again_when_that_can_help(tree: Tree, error: Exception, waits: list[float] | None) -> None:
    api = tool.Api(StandIn(first={tool.TRANSLATOR.name: [Answer(raises=error)]}))
    if waits is None:
        with pytest.raises(tool.NoAnswer):
            api.ask(*ASK)
        assert (len(api.client.calls), tree.waits) == (1, [])
    else:
        assert api.ask(*ASK) == {0: "訳 x"}
        assert (len(api.client.calls), tree.waits, api.failed.total()) == (2, waits, 0)


def test_the_sdk_tries_nothing_again_by_itself(monkeypatch: pytest.MonkeyPatch) -> None:
    # Its own tries would be neither counted nor held to the limit.
    monkeypatch.setenv("ANTHROPIC_API_KEY", "a stand-in")
    monkeypatch.setitem(sys.modules, "anthropic", SimpleNamespace(Anthropic=lambda **given: given))
    assert tool.connect() == {"timeout": 600.0, "max_retries": 0}


def test_each_kind_of_token_is_counted_at_its_own_price() -> None:
    api = tool.Api(None)
    usage = SimpleNamespace(
        input_tokens=1_000_000,
        output_tokens=1_000_000,
        cache_creation_input_tokens=1_000_000,
        cache_read_input_tokens=1_000_000,
    )
    api._add(tool.TRANSLATOR, usage)
    assert api.spent == pytest.approx(4 + 20 + 5 + 0.20)
    api.spent = 0
    api._add(tool.READER, usage)
    assert api.spent == pytest.approx(2 + 10 + 2.5 + 0.10)


# ---------------------------------------------------------------------------
# --sync
# ---------------------------------------------------------------------------
def test_sync_gives_a_language_the_englishs_keys_and_files_and_no_others(tree: Tree) -> None:
    tree.settle()
    made = tree.record()
    tree.write("app/en.json", {"new": "A new text", "greeting": "Good morning to everyone"})
    tree.write("app/ja.json", {"greeting": "おはよう", "gone": "古い"})
    tree.text("mail/en/bye.subject.tera", "Goodbye")
    tree.text("mail/ja/old.subject.tera", "古い")
    assert tree.command("--locale", "ja", "--sync") == 0
    assert list(tree.read("app/ja.json").items()) == [("new", "A new text"), ("greeting", "おはよう")]
    assert (tree.root / "mail/ja/bye.subject.tera").read_text(encoding="utf-8") == "Goodbye"
    assert not (tree.root / "mail/ja/old.subject.tera").exists()
    assert tree.record() == made
    # A language with no file at all has each made for it, and no record.
    assert tree.command("--locale", "ko", "--sync") == 0
    assert tree.read("app/ko.json") == tree.read("app/en.json")
    assert not (tree.root / "client/scripts/i18n-sources/ko.json").exists()


@pytest.mark.parametrize("locale", tool.LOCALES)
def test_sync_fills_a_plural_form_from_the_languages_own_text(tree: Tree, locale: str) -> None:
    forms = tool.load_plural_forms()[locale]
    tree.write("app/en.json", {"votes_one": "{{count}} vote", "votes_other": "{{count}} votes"})
    tree.write(f"app/{locale}.json", {"votes": "own {{count}}", "votes_one": "own one"})
    assert tree.command("--locale", locale, "--sync") == 0
    assert tree.read(f"app/{locale}.json") == {
        f"votes_{form}": "own one" if form == "one" else "own {{count}}" for form in forms
    }
    # With no text of its own but `_other`, that one is taken.
    tree.write(f"app/{locale}.json", {"votes_other": "own {{count}}"})
    assert tree.command("--locale", locale, "--sync") == 0
    assert tree.read(f"app/{locale}.json") == {f"votes_{form}": "own {{count}}" for form in forms}
    # With both, the one without a form is what its readers saw.
    tree.write(f"app/{locale}.json", {"votes": "bare {{count}}", "votes_other": "own {{count}}"})
    assert tree.command("--locale", locale, "--sync") == 0
    assert tree.read(f"app/{locale}.json") == {
        f"votes_{form}": "own {{count}}" if form == "other" else "bare {{count}}" for form in forms
    }


@pytest.mark.parametrize(
    ("english", "held", "stands"),
    [
        ("Hello {{name}}", "やあ {{user}}", False),
        ("Hello", "やあ {{user}}", False),
        ("Hello {{name}}", "やあ {{ name }}", True),
        # What it lacks shows no placeholder's name, so it stands meanwhile.
        ("Hello {{name}}", "やあ", True),
        ("{% if new %}Hello{% endif %}", "{% if old %}やあ{% endif %}", False),
    ],
)
def test_sync_keeps_no_text_with_a_placeholder_the_english_has_not(
    tree: Tree, english: str, held: str, stands: bool
) -> None:
    tree.write("app/en.json", {"hello": "An older text"})
    tree.settle()
    tree.write("app/en.json", {"hello": english})
    tree.write("app/ja.json", {"hello": held})
    assert tree.command("--sync") == 0
    assert tree.read("app/ja.json") == {"hello": held if stands else english}
    language = tool.Language("ja", tool.Project())
    assert [v.key for v in language.pending()] == ["hello"]


def test_sync_fills_no_form_from_a_text_with_an_old_placeholder(tree: Tree) -> None:
    tree.write("app/en.json", {"echoes_one": "One Echo of {{name}}", "echoes_other": "{{count}} Echoes of {{name}}"})
    # Its text without a form is from before the name changed; `_other` is not.
    tree.write("app/ru.json", {"echoes": "{{count}} Эхо у {{user}}", "echoes_other": "{{count}} Эхо у {{name}}"})
    assert tree.command("--sync") == 0
    # Each form is given its count, though the English of one says "One".
    assert set(tree.read("app/ru.json").values()) == {"{{count}} Эхо у {{name}}"}


def test_a_form_english_has_not_is_asked_for_from_other_and_recorded_by_it(tree: Tree) -> None:
    tree.write("app/en.json", {"votes_one": "{{count}} vote", "votes_other": "{{count}} votes"})
    api = StandIn(
        lambda x: x["english"].replace("vote", "голос").replace("Hello", "привет").replace("Nudge", "намёк")
    )
    assert tree.run(api, locale="ru") == 0
    asked = [x for items in api.sent() for x in items if "plural" in x]
    assert [(x["english"], x["keys"]) for x in asked] == [
        ("{{count}} vote", ["app: votes_one"]),
        ("{{count}} votes", ["app: votes_few"]),
        ("{{count}} votes", ["app: votes_many"]),
        ("{{count}} votes", ["app: votes_other"]),
    ]
    # Each is told which numbers take it in Russian, where 100 is not `other`.
    assert [x["plural"].split(": ")[-1] for x in asked] == ["1, 21, 101", "2, 4, 22", "0, 5, 11, 100", "1.5"]
    other = tool.digest("{{count}} votes")
    assert tree.record("ru")["app"] == {
        "votes_few": other,
        "votes_many": other,
        "votes_one": tool.digest("{{count}} vote"),
        "votes_other": other,
    }
    assert tree.command("--locale", "ru", "--sync") == 0
    assert tree.read("app/ru.json").keys() == {"votes_one", "votes_few", "votes_many", "votes_other"}


def test_a_paragraph_the_english_moved_keeps_its_translation(tree: Tree) -> None:
    tree.write("app/en.json", {"body": [{"type": "p", "text": "The first one"}, {"type": "p", "text": "The second"}]})
    tree.settle()
    tree.write("app/en.json", {"body": [
        {"type": "p", "text": "A new beginning"},
        {"type": "p", "text": "The first one"},
        {"type": "p", "text": "The second"},
    ]})
    assert tree.command("--locale", "ja", "--sync") == 0
    assert tree.read("app/ja.json") == {"body": [
        {"type": "p", "text": "A new beginning"},
        {"type": "p", "text": "訳 The first one"},
        {"type": "p", "text": "訳 The second"},
    ]}
    api = StandIn()
    assert tree.run(api) == 0
    assert [x["english"] for items in api.sent() for x in items] == ["A new beginning"]


# ---------------------------------------------------------------------------
# The command line, and the summary a run shows
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "arguments",
    [
        ["--unknown"],
        ["--locale", "xx"],
        ["--locale", "en"],
        ["--check", "--force"],
        ["--sync", "--keys", "greeting"],
        ["--sync", "--catalogue", "app"],
        ["--check", "--keys", "no.such.key"],
        ["--check", "--keys", ","],
        ["--check", "--catalogue", "nothing"],
        ["--check", "--catalogue", "mail", "--keys", "greeting"],
    ],
)
def test_a_wrong_argument_is_code_1(tree: Tree, arguments: list[str]) -> None:
    assert tree.command(*arguments) == 1


def test_no_key_is_code_1_and_names_the_variable(tree: Tree, capsys: pytest.CaptureFixture[str]) -> None:
    assert tree.command("--locale", "ja") == 1
    assert "ANTHROPIC_API_KEY is not set" in capsys.readouterr().err
    assert not (tree.root / "app/ja.json").exists()


def test_each_language_has_a_line_in_the_runs_summary(tree: Tree, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(tree.root / "summary.md"))
    assert tree.run(StandIn(), "--keys", "greeting") == 0
    said = (tree.root / "summary.md").read_text(encoding="utf-8")
    # Four calls of 100 tokens each way: 2 × $0.0024 and 2 × $0.0012.
    assert said == "- `ja`: 2 written, 0 left pending, $0.01\n"


@pytest.mark.parametrize(
    "path", [TOOL_PATH, THIS_DIR / "README.md", REPO / "docs/runbooks/translation-generation.md"], ids=lambda p: p.name
)
def test_no_text_shows_the_key_given_a_value(path: Path) -> None:
    lines = path.read_text(encoding="utf-8").splitlines()
    assert any("ANTHROPIC_API_KEY" in line for line in lines), f"{path.name} names no key"
    assert [f"{path.name}:{n}: {x}" for n, x in enumerate(lines, 1) if "ANTHROPIC_API_KEY=" in x] == []


# ---------------------------------------------------------------------------
# The repository's own files
# ---------------------------------------------------------------------------
def test_every_note_is_of_a_text_and_each_kept_word_is_in_it() -> None:
    project = tool.Project()
    english = {c.name: c.values("en", project.forms) for c in project.catalogues}
    assert project.notes.keys() <= english.keys()
    lost = []
    for name, notes in project.notes.items():
        for key, note in notes.items():
            group = key.removesuffix("*")
            of = [
                v for v in english[name].values()
                if key in (v.key, v.base) or (group != key and v.key.startswith(group))
            ]
            if not of:
                lost.append(f"{name}: {key} is no text")
            lost += [f"{v.key} has no {w}" for v in of for w in note.keep if w not in v.english
                     and (n := tool.note_of(project.notes, v)).note == note.note and n.keep == note.keep]
    assert lost == []
    # A text in a list has only its place for a key, so its note says which
    # text it is of: a row put in before it would give the note to another.
    listed = tool.read_json(tool.REPO / tool.SCRIPTS / "i18n-notes.json")
    in_lists = {
        (name, key): note.get("english") for name, notes in listed.items() for key, note in notes.items()
        if re.search(r"(^|\.)\d+(\.|$)", key)
    }
    assert in_lists == {(name, key): english[name][key].english for name, key in in_lists}
    # A text of the story export that the app shows too has the app's note, so
    # one question asks for both.
    server, client = english["server-text"], english["client"]
    asked = {(v.english, tool.note_of(project.notes, v)) for v in client.values()}
    words = [v for v in server.values() if v.key.startswith((
        "moods.", "relationshipTypes.", "export.unknownShard", "export.disclaimer",
    ))]
    assert len(words) == 21
    assert [v.key for v in words if (v.english, tool.note_of(project.notes, v)) not in asked] == []
    # A button and the texts about it are one act, and so are two terms.
    promote = (("client", "admin.moderators.promote"),)
    assert {key: note.named for notes in project.notes.values() for key, note in notes.items() if note.named} == {
        "admin.moderators.promotePlaceholder": promote,
        "admin.moderators.empty": promote,
        "upgradeBack": (("glossary", "tier"),),
    }
    # Every term of the glossary says what it means.
    assert [v.key for v in english["glossary"].values() if not tool.note_of(project.notes, v).note] == []


def test_every_file_it_writes_is_as_prettier_leaves_it() -> None:
    """`dump_json` gives back every committed translation byte for byte, so a
    run changes a file only where it changes a text."""
    checked = 0
    for catalogue in tool.load_catalogues():
        if catalogue.kind != "json":
            continue
        for locale in tool.LOCALES:
            path = REPO / catalogue.path.replace("{locale}", locale)
            if path.exists():
                text = path.read_text(encoding="utf-8")
                assert tool.dump_json(json.loads(text)) == text, path
                checked += 1
    assert checked >= 4 * len(tool.LOCALES)


@pytest.mark.parametrize(
    ("node", "text"),
    [
        ({}, "{}\n"),
        ({"a": []}, '{\n  "a": []\n}\n'),
        ({"a": ["é", 1, None, True]}, '{\n  "a": ["é", 1, null, true]\n}\n'),
        ({"a": ["x" * 69]}, '{\n  "a": ["' + "x" * 69 + '"]\n}\n'),
        ({"a": ["x" * 70]}, '{\n  "a": [\n    "' + "x" * 70 + '"\n  ]\n}\n'),
        # A Japanese letter is two columns wide, and a mark above one is none.
        ({"a": ["訳" * 35]}, '{\n  "a": [\n    "' + "訳" * 35 + '"\n  ]\n}\n'),
        ({"a": ["e\u0301" * 69]}, '{\n  "a": ["' + "e\u0301" * 69 + '"]\n}\n'),
        ({"a": [["b", "c"], ["d", "e"]]}, '{\n  "a": [\n    ["b", "c"],\n    ["d", "e"]\n  ]\n}\n'),
    ],
)
def test_the_form_of_a_json_file(node: Any, text: str) -> None:
    assert tool.dump_json(node) == text


def test_both_readers_make_the_same_of_a_catalogue(tree: Tree) -> None:
    """`client/tests/i18n-catalogues.test.ts` reads the same fixture."""
    fixture = json.loads((THIS_DIR / "fixtures" / "catalogues.json").read_text(encoding="utf-8"))
    tree.write("app/en.json", fixture["english"])
    catalogue = dataclasses.replace(tool.load_catalogues()[1], skip=("type", "size"))
    for locale, record in fixture["record"].items():
        values = catalogue.values(locale, tool.load_plural_forms())
        assert {key: tool.digest(value.english) for key, value in values.items()} == record


@pytest.mark.parametrize(
    ("entries", "said"),
    [
        ([], "its first catalogue is not the glossary"),
        ([{"name": "app", "kind": "json", "english": "a", "path": "{locale}"}], "is not the glossary"),
        ([{"name": "glossary", "kind": "po", "english": "a", "path": "{locale}"}], "is in no form"),
        ([{"name": "glossary", "kind": "json", "english": "a", "path": "b"}], "is in no form"),
        ([{"name": "glossary", "kind": "template", "english": "a", "path": "{locale}/{text}"}], "is in no form"),
        ([{"name": "glossary", "kind": "json", "english": "a", "path": "{locale}"}] * 2, "is listed twice"),
    ],
)
def test_a_catalogue_in_no_known_form_is_refused(tree: Tree, entries: list[Any], said: str) -> None:
    tree.write("client/scripts/i18n-catalogues.json", entries)
    with pytest.raises(tool.ToolError, match=said):
        tool.load_catalogues()


@pytest.mark.parametrize(
    ("change", "said"),
    [
        (lambda text: text.replace("\nms:\n", "\nxx:\n"), r"missing \['ms'\], not a language \['xx'\]"),
        (lambda text: text.replace("  locale: ms\n", "  locale: id\n"), "ms's locale field is id"),
        (lambda text: text.replace('  register: "formal_ui_desu_masu"\n', ""), "ja has no text for register"),
    ],
)
def test_a_tone_file_that_lacks_something_is_refused(tree: Tree, change: Callable[[str], str], said: str) -> None:
    path = tree.root / "client/scripts/i18n-tone.yaml"
    assert tool.load_tone().keys() == {"en", *tool.LOCALES}
    path.write_text(change(path.read_text(encoding="utf-8")), encoding="utf-8")
    with pytest.raises(tool.ToolError, match=said):
        tool.load_tone()


# The word-list fixtures both readers' suites share (R266.3, R266.4):
# client/tests/i18n-brand-words.test.ts reads the same ones with the check.
FIXTURES = THIS_DIR / "fixtures" / "do-not-translate"
VERDICTS = json.loads((FIXTURES / "verdicts.json").read_text(encoding="utf-8"))


def _reads(name: str) -> str | set[str]:
    """What the tool does with a fixture: "refuse", or the words it reads. Any
    error but its own, such as a missing file, fails the test."""
    try:
        return set(tool.load_names(FIXTURES / name))
    except tool.ToolError:
        return "refuse"


def test_the_fixture_files_are_the_ones_verdicts_lists() -> None:
    assert sorted(p.name for p in FIXTURES.iterdir() if p.name != "verdicts.json") == sorted(VERDICTS["fixtures"])


@pytest.mark.parametrize("name", sorted(VERDICTS["fixtures"]))
def test_the_tools_verdict_on_each_fixture(name: str) -> None:
    fixture = VERDICTS["fixtures"][name]
    verdict = fixture["translate"]
    assert _reads(name) == (verdict if verdict == "refuse" else set(verdict)), fixture["shape"]
    if fixture["check"] != "refuse":
        assert _reads(name) == set(fixture["check"])


def test_the_word_list_holds_the_words_the_check_reads() -> None:
    assert len(NAMES) == 15
    assert set(NAMES) == set(VERDICTS["real"])


def test_a_repeated_section_is_refused_and_named(tmp_path: Path) -> None:
    path = tmp_path / "words.yaml"
    path.write_text(
        'product_nouns:\n  - "Echo"\nbrand_technical_terms:\n  - "Rust"\n'
        'shard_proper_nouns:\n  - "Nomad Australia"\nproduct_nouns:\n  - "Shard"\n',
        encoding="utf-8",
    )
    with pytest.raises(tool.ToolError, match="its sections are .*'product_nouns'.*'product_nouns'.* once each"):
        tool.load_names(path)
