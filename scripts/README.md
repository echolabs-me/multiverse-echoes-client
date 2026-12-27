# client/scripts

Client-side tooling: translation, i18n checks, prerender, sitemap and the npm
audit gate. Most of it runs locally with nothing beside it. What needs more:

- `translate-i18n-anthropic.py` calls Anthropic's API and needs
  `ANTHROPIC_API_KEY`, except for `--check` and `--sync`. The workflow
  `.github/workflows/translate-client.yml` runs it with the repository's key.
- `audit-gate.js` asks the npm registry for its advisories and for each
  listed package's versions (`npm audit`, `npm view`), as CI's Client checks
  run it (R517.2, R524); it runs there and in a Linux cloud session, and on
  Windows it exits non-zero at once (R533.4).
- `prerender.js` (the build's `postbuild`) launches Playwright's Chromium, a
  browser build `npm ci` does not install (`npx playwright install chromium`).
- `probe-middleware.mjs` sends no request, but imports
  `functions/_middleware.ts`, so it needs a Node that runs TypeScript files
  with no flag (22.18 or later on the 22 line, 23.6 or later).

## Translation

[docs/runbooks/translation-generation.md](../../docs/runbooks/translation-generation.md)
is the authority: how a text is added, how the workflow is run, and what is
done with what it makes. From the repository's root:

```bash
# After an English text was added, removed or renamed: every language gets
# the same keys, in English until they are translated. Calls nothing.
python client/scripts/translate-i18n-anthropic.py --sync

# What waits for a translation, by language. Calls nothing.
python client/scripts/translate-i18n-anthropic.py --check
```

| File | What it holds |
| --- | --- |
| `i18n-catalogues.json` | The one list of what is translated, and where each language's files are. |
| `i18n-glossary/` | The platform's terms, in English and as each language has them. |
| `i18n-notes.json` | What an unclear English text means, the words its translation must hold, and the texts whose translations it goes with. |
| `i18n-do-not-translate.yaml` | The names that stay in English in every language. |
| `i18n-tone.yaml` | Each language's register and form of address. |
| `i18n-plural-forms.json` | The plural forms each language has, and numbers that take each. |
| `i18n-sources/` | What each translation was made from. The tool writes it; a correction may take digits out, as the runbook says. |
| `i18n-brand-baseline.json` | The texts that lack a name today, which `check-i18n-keys.js` lets pass. |

## Other scripts

| Script | Purpose |
| --- | --- |
| `check-dynamic-keys.js` | i18n parity for runtime-computed keys (`t(`settings.${x}`)`). |
| `check-hardcoded-strings.js` | Catches user-visible strings missing from i18n; a hit fails. Runs in pre-commit AND CI. |
| `check-i18n-keys.js` | i18n key parity gate — every language holds en.json's keys, a counted text in its own plural forms, and no `t()` call carries English of its own. Runs in pre-commit AND CI. |
| `check-locale-lengths.js` | Warns where a non-en string is over 1.5× its en.json length (ME-ACC-001 §7.6). Runs in the public mirror's CI, from `client/`; it only warns. |
| `generate-choose-language-inline.js` | Builds `client/src/generated/choose-language-titles.ts` from the locale JSONs. Re-runs on every commit that touches a locale. |
| `generate-sitemap.js` | Builds `dist/sitemap.xml` at build time. |
| `prerender.js` | Static-prerenders public routes for OG tag rendering. |
| `probe-middleware.mjs` | Curl-equivalent test for Cloudflare Pages `_middleware.ts` redirect behaviour. |
| `translate-i18n-anthropic.py` | Translates every catalogue that `i18n-catalogues.json` lists: the client's texts, the legal pages, the Workers' and the server's texts, the emails and the glossary. |
| `i18n-catalogues.js`, `i18n-brand-words.js`, `i18n-locales.js` | What the check scripts share. |

## Python dependencies

The translation tool's packages are listed in
[`requirements.txt`](requirements.txt). Install with:

```bash
pip install -r client/scripts/requirements.txt
```

The workflow installs [`requirements-translate.txt`](requirements-translate.txt)
instead: what the tool imports, at exact versions with their hashes.
