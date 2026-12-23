import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join, normalize } from 'path';
import { SUPPORTED_LOCALES } from '../src/i18n.ts';

const CLIENT = join(__dirname, '..');

/** Runs the package's `script` as the hook and CI do, on a client that holds
 *  the scripts, two locale files and `files`. The checks print a path as the
 *  system writes it, so a test names it by `normalize`. */
function run(script: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'i18n-checks-'));
  try {
    mkdirSync(join(root, 'scripts'));
    for (const file of readdirSync(join(CLIENT, 'scripts'))) {
      if (/\.(js|ya?ml)$/.test(file)) {
        copyFileSync(
          join(CLIENT, 'scripts', file),
          join(root, 'scripts', file),
        );
      }
    }
    copyFileSync(join(CLIENT, 'package.json'), join(root, 'package.json'));
    const locale = JSON.stringify({ a: { known: 'Known' } });
    const tree = {
      'scripts/i18n-brand-baseline.json': '[]',
      'src/locales/en.json': locale,
      'src/locales/fr.json': locale,
      ...files,
    };
    for (const [path, text] of Object.entries(tree)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const done = spawnSync('npm', ['run', script], {
      cwd: root,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    return { status: done.status, output: done.stdout + done.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('check-i18n and English kept in a t() call (R850.9)', () => {
  it.each([
    ['a known key', "t('a.known')"],
    ['a key in double quotes', 't("a.known")'],
    ['options over two lines', "t(\n  'a.known',\n  { name },\n)"],
    ['a variable', 't(`a.${x}`, { defaultValue: shard.name })'],
    ['a key built from a value', 't(`a.${x}`)'],
    ['a named key', 't(item.labelKey)'],
    ['a named key with options', 't(item.labelKey, { name })'],
    ['a call a comment names', '1; // see t() above'],
    ['a word before a bracket in a comment', "1; // it can't (or won't)"],
    ['a form field', '<input defaultValue={user.name} />'],
    ['a bare variable', 't(`a.${x}`, { defaultValue: name })'],
    ['the function passed on', 'tierText(t, tier) + dayText(day, t)'],
    ["i18n's own passed on", 'tierText(i18n.t, tier)'],
    ['the function in a list', 'useMemo(make, [t]) ?? useMemo(make, [t, x])'],
    ['the function taken out', '() => { const { t } = useTranslation(); }'],
    ['the function as a parameter', '(t: TFunction, x: string) => x'],
    ['a parameter of that name', 'tabs.map((t) => t.id)'],
    ['a number of that name', '(t: number) => (t < 0 ? t * t : 1 + t - 2)'],
    ['a number given that name', '() => { const t = i / n; }'],
    ["a style's text of that name", "() => { el.style.transform = t ?? ''; }"],
    ['a tier of that name', '(t: SubscriptionTier) => x'],
    ['a choice by one', '() => { switch (t) { default: } }'],
    ['a value a comment names', '1; // `Some(t)` = gone at `t`.'],
    [
      'the function and i18n taken out',
      '() => { const { t, i18n } = useTranslation(); }',
    ],
    ['i18n taken out', '() => { const { i18n } = useTranslation(); }'],
    [
      "the function's type imported",
      "1;\nimport type { TFunction } from 'i18next'",
    ],
    ['the hook imported', "1;\nimport { useTranslation } from 'react-i18next'"],
    [
      'a list among other values, over lines',
      'useMemo(\n  make,\n  [doc.title, t, x],\n)',
    ],
    ['the function passed on, over lines', 'dayText(\n  day,\n  t,\n)'],
    ['a key built by a call', 't(`a.${keyOf(x?.status)}Title`)'],
    ['code a comment quotes', '1; // live while `now < t`, then not'],
    ['a tab in a text', "'a\\tb' + '\\t'"],
  ])('passes %s', (_, call) => {
    const { status, output } = run('check-i18n', {
      'src/lib/a.ts': `export const a = ${call};\n`,
    });
    expect({ status, output }).toMatchObject({ status: 0 });
  });

  it.each([
    ['a missing key', "t('a.lost')", "t('a.lost') not found in en.json"],
    [
      'a template no value goes into',
      't(`Delete this old thing`)',
      't(`Delete this old thing`)',
    ],
    [
      'a missing key that has a default',
      "t('a.lost', 'Lost')",
      "t('a.lost') not found in en.json",
    ],
    ['a default in single quotes', "t('a.known', 'Known')", "t('a.known', '"],
    ['a default in double quotes', 't("a.known", "Known")', 't("a.known", "'],
    ['a default in a template', "t('a.known', `Known`)", "t('a.known', `"],
    ["a template key's default", "t(`a.${x}`, 'Known')", "t(`a.${x}`, '"],
    ["a named key's default", "i18n.t(key, 'Known')", "t(key, '"],
    [
      'a default after a choice of keys',
      "t(ok ? 'a.known' : 'a.b', 'Known')",
      "t(ok ? 'a.known' : 'a.b', 'Known')",
    ],
    [
      'a default after a comment',
      "t('a.known', /* why */ 'Known')",
      "t('a.known', /* why */ 'Known')",
    ],
    ['an optional call', "i18n.t?.('a.lost', 'Lost')", "t?.('a.lost', '"],
    ['a comment in the call', "t /* it */('a.lost')", "t /* it */('a.lost')"],
    ['a line comment in it', "t // it\n('a.lost')", "t // it ('a.lost')"],
    ['a space in the call', "t ('a.known')", "t ('a.known')"],
    ['a line break in it', "t\n('a.known')", "t ('a.known')"],
    ['a call said to exist', "t!('a.known')", "t!('a.known')"],
    [
      'a call of a bracketed name',
      "(t)('a.lost', 'Lost')",
      "t)('a.lost', 'Lost')",
    ],
    [
      'a call of a name said to be a type',
      "(t as TFunction)('a.lost', 'Lost')",
      "t as TFunction)('a.lost', 'Lost')",
    ],
    [
      'a value reworded',
      "t('a.known', { defaultValue: item.kind.replace('_', ' ') })",
      "defaultValue: item.kind.replace('_', ' ')",
    ],
    [
      'a call of a name said to be a function',
      "(t as (k: string, d: string) => string)('a.lost', 'Lost')",
      't as (k: string, d: string) => string)(',
    ],
    [
      'an optional call of a bracketed name',
      "(t as TFunction)?.('a.lost', 'Lost')",
      "t as TFunction)?.('a.lost', 'Lost')",
    ],
    [
      'a call of a name that satisfies a type',
      "(t satisfies TFunction)('a.lost', 'Lost')",
      "t satisfies TFunction)('a.lost', 'Lost')",
    ],
    [
      'a call of a name in single quotes',
      "i18n['t']('a.lost', 'Lost')",
      "t']('a.lost', 'Lost')",
    ],
    [
      'a call of a name in double quotes',
      'i18n["t"]("a.lost", "Lost")',
      't"]("a.lost", "Lost")',
    ],
    [
      'a call of a name in a template',
      "i18n[`t`]('a.lost', 'Lost')",
      "t`]('a.lost', 'Lost')",
    ],
    [
      'a call through call',
      "t.call(null, 'a.lost', 'Lost')",
      "t.call(null, 'a.lost', 'Lost')",
    ],
    ['a call through apply', "t.apply(null, ['a.lost'])", 't.apply(null, '],
    ['a call through bind', "t.bind(null, 'a.lost')()", 't.bind(null, '],
    ['a bracketed name said to exist', "(t)!('a.lost')", "t)!('a.lost')"],
    ['an optional call of one', "(t)?.('a.lost')", "t)?.('a.lost')"],
    ['a bracketed name with a type', "(t)<A>('a.lost')", "t)<A>('a.lost')"],
    ['a comment after a bracket', "(t) /* c */('a')", "t) /* c */('a')"],
    ['a line comment after one', "(t) // c\n('a')", "t) // c ('a')"],
    [
      'a text in a template that a value goes into',
      't(`Lost ${name} for ever`)',
      't(`Lost ${name} for ever`)',
    ],
    [
      'a text after a key in a template',
      't(`a.${x} for ever`)',
      't(`a.${x} for ever`)',
    ],
    ['a template with no key first', 't(`${x}.title`)', 't(`${x}.title`)'],
    [
      'a text a template chooses',
      "t(`a.${x ? 'one' : 'two'}`)",
      "t(`a.${x ? 'one' : 'two'}`)",
    ],
    [
      'a second name like a type',
      '() => { const { t: T } = useTranslation(); }',
      't: T } = useTranslation(); }',
    ],
    ['a second name in an object', '{ tr: t }', 't }'],
    ['a second name in one, from i18n', '{ tr: i18n.t }', 't }'],
    ['a second name among others', '1, b = t, c = 2', 't, c = 2'],
    [
      'a default for another plural',
      "t('a.known', { defaultValue_other: 'Known' })",
      "defaultValue_other: 'Known'",
    ],
    [
      'a default in a comment',
      "1; // { defaultValue: 'Known' }",
      "defaultValue: 'Known' }",
    ],
    [
      'a call of the last of two',
      "(0, t)('a.lost', 'Lost')",
      "t)('a.lost', 'Lost')",
    ],
    [
      'a second name taken out',
      '() => { const { t: tr } = useTranslation(); }',
      't: tr } = useTranslation(); }',
    ],
    ['a second name given', 'null; const tr = i18n.t', 't;'],
    [
      'a second name given in brackets',
      "null; const tr = (t); tr('a.lost', 'Lost')",
      "t); tr('a.lost', 'Lost')",
    ],
    [
      "a second name given in brackets, i18n's own",
      "null; const tr = (i18n.t); tr('a.lost', 'Lost')",
      "t); tr('a.lost', 'Lost')",
    ],
    ['a second name by a choice', 'null; const tr = ok ? t : u', 't : u'],
    ['a second name by the other', 'null; const tr = ok ? u : t', 't;'],
    ['a second name or another', 'null; const tr = t ?? u', 't ?? u'],
    ['a second name by a condition', 'null; const tr = ok && t', 't;'],
    ['a number of that name last', 'n + t', 't;'],
    ['a number of that name last in brackets', '(n + t)', 't);'],
    ['a second name from two', 'null; const tr = (0, t)', 't);'],
    ['a second name from a list', 'null; const [tr] = [t]', 't];'],
    ['the function kept in an object', '{ t }', 't }'],
    ['the function passed to anything', 'keep(t)', 't);'],
    [
      'the function taken out of anything else',
      '() => { const { t } = i18n; }',
      't } = i18n; }',
    ],
    [
      'a second name from the hook',
      "() => { const [tr] = useTranslation(); tr('a.lost', 'Lost'); }",
      "useTranslation(); tr('a.lost', 'Lost'); }",
    ],
    [
      'a second name as a parameter',
      "(translate: TFunction) => translate('a.lost', 'Lost')",
      "TFunction) => translate('a.lost', 'Lost')",
    ],
    [
      "the function's type under a second name",
      "1; import type { TFunction as T } from 'i18next'",
      "TFunction as T } from 'i18next'",
    ],
    [
      'the hook in an order of its own',
      '() => { const { i18n, t } = useTranslation(); }',
      'useTranslation(); }',
    ],
    [
      'the hook given a namespace',
      "() => { const { t } = useTranslation('ns'); }",
      "useTranslation('ns'); }",
    ],
    [
      'the hook under a second name',
      "1; import { useTranslation as use } from 'react-i18next'",
      "useTranslation as use } from 'react-i18next'",
    ],
    [
      'a function made for a language',
      "null; const tr = i18n.getFixedT('fr')",
      "getFixedT('fr')",
    ],
    ['a call with a type', "t<string>('a.known')", "t<string>('a.known')"],
    [
      'a name as the default',
      't(item.labelKey, item.id)',
      't(item.labelKey, item.id)',
    ],
    [
      "a form field's text",
      '<input defaultValue="Known" />',
      'defaultValue="Known"',
    ],
    [
      'a text as defaultValue',
      "t('a.known', { defaultValue: 'Known' })",
      "defaultValue: 'Known'",
    ],
    [
      'a template as defaultValue',
      "t('a.known', { defaultValue: `Known` })",
      'defaultValue: `Known`',
    ],
    [
      'a text a variable falls back to',
      "t('a.known', { defaultValue: name ?? 'Known' })",
      "defaultValue: name ?? 'Known'",
    ],
    [
      'a text replaced in',
      "t('a.known', { defaultValue: name.replace('_', ' or ') })",
      "defaultValue: name.replace('_', ' or ')",
    ],
  ])('fails %s, naming its file and line', (_, call, named) => {
    const { status, output } = run('check-i18n', {
      'src/lib/a.ts': `// first line\nexport const a = ${call};\n`,
    });
    expect(status).toBe(1);
    expect(output).toContain(`${normalize('src/lib/a.ts')}:2 — ${named}`);
  });
});

describe('check-strings (R850.10)', () => {
  it.each([
    ['a text from a key', "<p>{t('a.known')}</p>"],
    ['an English text on the list', '<img alt="Multiverse Echoes" />'],
    ['an attribute no one reads', '<p className="Sad face" />'],
    ['a hyphenated one', '<p data-testid="Sad face" />'],
  ])('passes %s', (_, jsx) => {
    expect(
      run('check-strings', {
        'src/pages/A.tsx': `export const A = () => ${jsx};\n`,
      }),
    ).toMatchObject({ status: 0 });
  });

  it.each([
    [
      'a text',
      '<p>Delete this old thing</p>',
      '[JSX text] Delete this old thing',
    ],
    [
      'a text beside a key',
      "<p><b>Delete this old thing</b> {t('a.known')}</p>",
      '[JSX text] Delete this old thing',
    ],
    [
      'a text before a key',
      "<p>Delete this old thing {t('a.known')}</p>",
      '[JSX text] Delete this old thing',
    ],
    [
      'a text after a key',
      "<p>{t('a.known')} Delete this old thing</p>",
      '[JSX text] Delete this old thing',
    ],
    [
      'a text that ends a sentence',
      '<p>Delete this old thing.</p>',
      '[JSX text] Delete this old thing',
    ],
    [
      'a text that goes on after a comma',
      '<p>Delete this old thing, and all it holds.</p>',
      '[JSX text] Delete this old thing',
    ],
    [
      'a text that goes on to the next line',
      '<p><b>No</b> Delete this old thing and\n all it holds</p>',
      '[JSX text] Delete this old thing and',
    ],
    ['a prop', '<img alt="Sad face" />', '[prop] alt="Sad face"'],
    [
      'a prop that ends a sentence',
      '<img alt="Sad face." />',
      '[prop] alt="Sad face."',
    ],
    ['a prop in braces', "<img alt={'Sad face'} />", '[prop] alt="Sad face"'],
    [
      'a prop in braces and double quotes',
      '<img alt={"Sad face"} />',
      '[prop] alt="Sad face"',
    ],
    [
      'a prop as a template',
      '<img alt={`Sad face`} />',
      '[prop] alt="Sad face"',
    ],
    [
      'a prop in single quotes',
      "<img alt='Sad face' />",
      '[prop] alt="Sad face"',
    ],
    [
      'a prop with a comma',
      '<img alt="Sad, very sad" />',
      '[prop] alt="Sad, very sad"',
    ],
  ])('fails on %s written in English, naming its line', (_, jsx, named) => {
    const { status, output } = run('check-strings', {
      'src/pages/A.tsx': `// first line\nexport const A = () => ${jsx};\n`,
    });
    expect(status).toBe(1);
    expect(output).toContain(`${normalize('src/pages/A.tsx')}:2 ${named}`);
  });

  it.each([
    ['after a tag', '<p>'],
    ['after a key', "{t('a.known')}"],
    ['after a blank line', '<p>\n'],
  ])('fails on a text on lines of its own %s', (_, before) => {
    const page = `export const A = () => (\n<div>\n${before}\n  Delete this old thing, and all\n  it holds.\n`;
    const { status, output } = run('check-strings', {
      'src/pages/A.tsx': page,
    });
    expect(status).toBe(1);
    const line = page.split('\n').findIndex((l) => l.includes('Delete')) + 1;
    expect(output).toContain(
      `${normalize('src/pages/A.tsx')}:${line} [JSX text] Delete this old thing`,
    );
  });

  it('passes the same words after an arrow, which end no tag', () => {
    expect(
      run('check-strings', {
        'src/lib/a.ts': 'export const a = () =>\n  Delete this old thing;\n',
      }),
    ).toMatchObject({ status: 0 });
  });

  it.each(['src/hooks/useA.tsx', 'src/contexts/A.tsx', 'src/Root.tsx'])(
    'reads every folder of src: %s',
    (path) => {
      const { status, output } = run('check-strings', {
        [path]: 'export const A = <p>Delete this old thing</p>;\n',
      });
      expect(status).toBe(1);
      expect(output).toContain(
        `${normalize(path)}:1 [JSX text] Delete this old thing`,
      );
    },
  );
});

describe("the waitlist's sentence for one (R850.7)", () => {
  it('is in the language its other forms are in', () => {
    const social = (locale: string) =>
      (
        JSON.parse(
          readFileSync(join(CLIENT, `src/locales/${locale}.json`), 'utf8'),
        ) as { website: { social: Record<string, string> } }
      ).website.social;
    const english = social('en');
    const mixed = SUPPORTED_LOCALES.filter((locale) => {
      const { waitlistCount, waitlistCount_one } = social(locale);
      return (
        waitlistCount !== english.waitlistCount &&
        waitlistCount_one === english.waitlistCount_one
      );
    });
    expect(mixed).toEqual([]);
  });
});

describe('the number of languages the English states (R850.11)', () => {
  it.each([
    ['src/locales/en.json', 6],
    ['src/content/legal/accessibility.en.json', 1],
  ])('%s says it %i times, each the number offered', (file, times) => {
    const stated = [
      ...readFileSync(join(CLIENT, file), 'utf8').matchAll(
        /(\d+)[ -]languages?\b/g,
      ),
    ].map((m) => Number(m[1]));
    expect(stated).toEqual(Array(times).fill(SUPPORTED_LOCALES.length));
  });
});
