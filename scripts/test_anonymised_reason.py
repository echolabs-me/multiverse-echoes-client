"""R839.2: the server stores one literal in place of a deleted user's reason, and
the admin page draws a locale key for a report whose reason equals the client's
copy of it, so the two are held equal here.

In each file a plain text search finds every line that declares
`ANONYMISED_REASON` (comments and strings included). There must be one, and it
must match that file's one accepted form whole, or the check fails naming the
file and line (SR57). CI runs this on a change under `crates/`, and CI (Client)
on one under `client/`. It is not a vitest test because the public mirror runs
those and holds `client/` alone.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SERVER = "crates/core/src/repositories/pg_report_repo.rs"
CLIENT = "client/src/lib/serverValueLabels.ts"
DECLARED = re.compile(r"\b(?:const|static|let|var)\s+ANONYMISED_REASON\b")
FORMS = {
    SERVER: re.compile(r'const ANONYMISED_REASON: &str = "([^"\\]*)";'),
    CLIENT: re.compile(r"export const ANONYMISED_REASON = '([^'\\]*)';"),
}


def reason(rel: str, text: str) -> str:
    """The literal `rel`, whose text is `text`, declares."""
    lines = [(n, line) for n, line in enumerate(text.split("\n"), 1) if DECLARED.search(line)]
    assert len(lines) == 1, f"{rel}: {len(lines)} declarations of ANONYMISED_REASON, not 1"
    number, line = lines[0]
    match = FORMS[rel].fullmatch(line)
    assert match, f"{rel}:{number}: the declaration takes no named form"
    return match[1]


def test_the_client_holds_the_servers_reason() -> None:
    server, client = (reason(rel, (ROOT / rel).read_text(encoding="utf-8")) for rel in (SERVER, CLIENT))
    assert client == server, f"{CLIENT} holds {client!r}, and {SERVER} {server!r}"


@pytest.mark.parametrize(
    ("rel", "text", "message"),
    [
        (SERVER, '  const ANONYMISED_REASON: &str = "x";', ":2: the declaration"),
        (SERVER, 'pub const ANONYMISED_REASON: &str = "x";', ":2: the declaration"),
        (SERVER, 'const ANONYMISED_REASON: &str = "\\u{2014}";', ":2: the declaration"),
        (SERVER, 'const ANONYMISED_REASON: &str =\n    "x";', ":2: the declaration"),
        (SERVER, "let reason = 1;", ": 0 declarations"),
        (SERVER, 'const ANONYMISED_REASON: &str = "x";\n// const ANONYMISED_REASON', ": 2 declarations"),
        (CLIENT, "const ANONYMISED_REASON = 'x';", ":2: the declaration"),
        (CLIENT, 'export const ANONYMISED_REASON = "x";', ":2: the declaration"),
        (CLIENT, "export const ANONYMISED_REASON = 'x' as const;", ":2: the declaration"),
        (CLIENT, "export const ANONYMISED_REASON =\n  'x';", ":2: the declaration"),
        (CLIENT, "", ": 0 declarations"),
    ],
)
def test_a_declaration_in_no_accepted_form_fails_naming_its_file(rel: str, text: str, message: str) -> None:
    with pytest.raises(AssertionError) as failure:
        reason(rel, f"// first line\n{text}\n")
    assert str(failure.value).startswith(rel + message)
