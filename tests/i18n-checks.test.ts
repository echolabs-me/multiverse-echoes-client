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

/** The plural table of the client the checks are run on. French has a form
 *  English has not. */
const PLURALS = {
  forms: { en: ['one', 'other'], fr: ['one', 'many', 'other'] },
  placeholders: {},
  uncounted: {},
};

/** Runs the package's `script` as the hook and CI do, on a client that holds
 *  the scripts, two locale files and `files`. The checks print a path as the
 *  system writes it, so a test names it by `normalize`. */
function run(script: string, files: Record<string, string>) {
  // A folder of its own above the client too, since a catalogue may be there.
  const top = mkdtempSync(join(tmpdir(), 'i18n-checks-'));
  const root = join(top, 'client');
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    for (const file of readdirSync(join(CLIENT, 'scripts'))) {
      if (/\.(js|ya?ml)$/.test(file)) {
        copyFileSync(
          join(CLIENT, 'scripts', file),
          join(root, 'scripts', file),
        );
      }
    }
    copyFileSync(
      join(CLIENT, 'scripts/i18n-catalogues.json'),
      join(root, 'scripts/i18n-catalogues.json'),
    );
    copyFileSync(join(CLIENT, 'package.json'), join(root, 'package.json'));
    const locale = JSON.stringify({ a: { known: 'Known' } });
    const tree = {
      'scripts/i18n-brand-baseline.json': '[]',
      'scripts/i18n-plural-forms.json': JSON.stringify(PLURALS),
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
    rmSync(top, { recursive: true, force: true });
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

describe('check-i18n and a counted text (R852.12)', () => {
  const table = { ...PLURALS, placeholders: { count: 'number' } };
  const english = {
    votes_one: '{{count}} vote',
    votes_other: '{{count}} votes',
  };
  const french = {
    votes_one: '{{count}} voix',
    votes_many: '{{count}} de voix',
    votes_other: '{{count}} voix',
  };
  const check = (files: Record<string, string>) =>
    run('check-i18n', {
      'scripts/i18n-plural-forms.json': JSON.stringify(table),
      'src/locales/en.json': JSON.stringify({ a: english }),
      'src/locales/fr.json': JSON.stringify({ a: french }),
      ...files,
    });
  const page = (call: string) => ({
    'src/Page.tsx': `const { t } = useTranslation();\nexport const x = ${call};\n`,
  });

  it("passes with each language's own forms, called by the text's key with its count", () => {
    const done = check(page("t('a.votes', { count: n })"));
    expect(done.output).toContain('fr: 3 keys OK');
    expect(done.status).toBe(0);
  });

  it.each([
    [
      'a form too few',
      { ...french, votes_many: undefined },
      'MISSING in fr: a.votes_many',
    ],
    ['a form too many', { ...french, votes_two: 'x' }, 'a.votes_two'],
    ['the text without a form', { ...french, votes: 'x' }, 'a.votes'],
  ])('fails on %s, naming the key', (_, own, said) => {
    const done = check({ 'src/locales/fr.json': JSON.stringify({ a: own }) });
    expect(done.output).toContain(said);
    expect(done.status).toBe(1);
  });

  it.each([
    ['no count', "t('a.votes')"],
    ['a count under another name', "t('a.votes', { total: n })"],
    ['its count after another option', "t('a.votes', { total: m, count: n })"],
    ['one of its forms', "t('a.votes_one', { count: n })"],
  ])('fails on a call with %s', (_, call) => {
    const done = check(page(call));
    expect(done.output).toContain('a.votes');
    expect(done.status).toBe(1);
  });

  it.each([
    ['in a table', "{ up: 'a.votes' }"],
    ['given to another function', 'pick("a.votes", { count: n })'],
    ['by one of its forms', "{ up: 'a.votes_one' }"],
    ['beside a call that counts it', "[t('a.votes', { count: n }), 'a.votes']"],
    ['in a comment', '1; // draws a.votes.'],
  ])('fails on its key %s, naming the line', (_, code) => {
    const done = check(page(code));
    expect(done.output).toContain(
      `ERROR: 1 use(s) of a counted text that are no call with its count:\n  ${normalize('src/Page.tsx')}:2`,
    );
    expect(done.status).toBe(1);
  });

  it.each([
    "'b.a.votes'",
    "'a.votes.up'",
    "'a.votesCast'",
    "'a.votes_onerous'",
  ])('passes another word that holds its key, as %s', (word) => {
    expect(check(page(word)).status).toBe(0);
  });

  it('fails on a language the table has no forms for, naming it', () => {
    const done = check({
      'src/locales/xx.json': JSON.stringify({ a: french }),
    });
    expect(done.output).toContain(
      "ERROR: i18n-plural-forms.json has no forms for 'xx'",
    );
    expect(done.status).toBe(1);
  });

  it('measures a form English has not against its last form', () => {
    const root = mkdtempSync(join(tmpdir(), 'i18n-lengths-'));
    try {
      mkdirSync(join(root, 'src/locales'), { recursive: true });
      mkdirSync(join(root, 'scripts'));
      const write = (path: string, value: unknown) =>
        writeFileSync(join(root, path), JSON.stringify(value));
      write('scripts/i18n-plural-forms.json', table);
      write('src/locales/en.json', english);
      write('src/locales/fr.json', {
        ...french,
        votes_many: '{{count}} de très nombreuses voix',
      });
      const done = spawnSync(
        'node',
        [join(CLIENT, 'scripts/check-locale-lengths.js')],
        { cwd: root, encoding: 'utf8' },
      );
      expect(done.stdout).toContain('::warning::1 translation keys exceed');
      expect(done.stdout).toContain('fr votes_many length=33 > en×1.5=22.5');
      expect(done.status).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails on a text with a number that is neither counted nor explained', () => {
    const left = '{{count}} days left';
    const done = check({
      'src/locales/en.json': JSON.stringify({ a: english, b: left }),
      'src/locales/fr.json': JSON.stringify({ a: french, b: left }),
    });
    expect(done.output).toContain('en.json: b has a number');
    expect(done.status).toBe(1);
  });

  it('says how many texts wait for a translation, and passes', () => {
    const done = check({});
    expect(done.output).toContain(
      'INFO: texts that wait for a translation: fr 3',
    );
    expect(done.status).toBe(0);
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
