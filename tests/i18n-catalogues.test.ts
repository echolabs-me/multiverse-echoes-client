import { describe, it, expect } from 'vitest';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  expectedLeaves,
  flattenLeaves,
  pendingCounts,
  pluralFaults,
  type PluralForms,
} from '../scripts/i18n-catalogues.js';
import { intlLocale } from '../src/lib/formatDate.ts';
import { SUPPORTED_LOCALES } from '../src/i18n.ts';

const SCRIPTS = join(__dirname, '../scripts');
const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, 'utf8'));
const TABLE = readJson(join(SCRIPTS, 'i18n-plural-forms.json')) as PluralForms;

describe('the plural forms of each language (R852.12)', () => {
  it('are of the languages the platform has', () => {
    expect(Object.keys(TABLE.forms).sort()).toEqual(
      [...SUPPORTED_LOCALES].sort(),
    );
  });

  // i18next picks a counted text's key by Intl.PluralRules, so a form the
  // table lacks is one a reader is shown in English.
  it.each(SUPPORTED_LOCALES)('are those Intl.PluralRules gives %s', (code) => {
    for (const tag of [code, intlLocale(code)]) {
      expect([...TABLE.forms[code]].sort()).toEqual(
        [
          ...new Intl.PluralRules(tag).resolvedOptions().pluralCategories,
        ].sort(),
      );
    }
  });

  // The translating model is told which numbers take the form it is to write.
  it.each(SUPPORTED_LOCALES)('have numbers of %s that take each', (code) => {
    const examples = TABLE.examples[code];
    expect(Object.keys(examples)).toEqual(TABLE.forms[code]);
    for (const [form, numbers] of Object.entries(examples)) {
      expect(numbers).not.toEqual([]);
      for (const tag of [code, intlLocale(code)]) {
        const rules = new Intl.PluralRules(tag);
        expect(numbers.map((n) => [n, rules.select(n)])).toEqual(
          numbers.map((n) => [n, form]),
        );
      }
    }
  });
});

describe('what en.json counts, against the table (R852.12)', () => {
  const faults = (
    english: Record<string, unknown>,
    table: Partial<PluralForms> = {},
  ) =>
    pluralFaults(flattenLeaves(english), {
      forms: {},
      examples: {},
      placeholders: { count: 'number' },
      uncounted: {},
      ...table,
    });
  const votes = { votes_one: '{{count}} vote', votes_other: '{{count}} votes' };

  it('has no fault today', () => {
    const english = readJson(
      join(__dirname, '../src/locales/en.json'),
    ) as Record<string, unknown>;
    expect(pluralFaults(flattenLeaves(english), TABLE)).toEqual([]);
  });

  it('passes a counted text, and one the table explains', () => {
    const left = { left: '{{count, number}} / 20' };
    expect(faults(votes)).toEqual([]);
    expect(
      faults({ ...votes, ...left }, { uncounted: { left: 'No word.' } }),
    ).toEqual([]);
  });

  it.each([
    [
      'a number with no forms',
      { ...votes, left: '{{count}} left' },
      {},
      'en.json: left has a number: give it the forms _one and _other',
    ],
    [
      'one form without the other',
      { votes_one: '{{count}} vote' },
      {},
      'en.json: votes_one is one plural form without the others',
    ],
    [
      'a counted text that also stands without a form',
      { ...votes, votes: 'Votes' },
      {},
      'en.json: votes is counted and also stands without a form',
    ],
    [
      'a placeholder the table does not know',
      { ...votes, who: 'By {{author}}' },
      {},
      'placeholders does not say whether {{author}} is a number or other',
    ],
    [
      'a placeholder in the table that no text has',
      votes,
      { placeholders: { count: 'number', gone: 'other' } },
      'placeholders names {{gone}}, which en.json does not use',
    ],
    [
      'an explanation of a text that is counted',
      votes,
      { uncounted: { votes_one: 'No word.' } },
      'uncounted names votes_one',
    ],
  ] as const)('reports %s', (_, english, table, said) => {
    const found = faults(english, table);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(said);
  });
});

describe('the two readers of a catalogue (R852)', () => {
  // client/scripts/test_translate_i18n_anthropic.py reads the same file.
  const fixture = readJson(join(SCRIPTS, 'fixtures/catalogues.json')) as {
    english: Record<string, unknown>;
    record: Record<string, Record<string, string>>;
  };

  /** How many texts `locale` waits for on a client of one catalogue. */
  function pending(locale: string, record: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'catalogues-'));
    try {
      mkdirSync(join(root, 'client/scripts/i18n-sources'), { recursive: true });
      copyFileSync(
        join(SCRIPTS, 'i18n-plural-forms.json'),
        join(root, 'client/scripts/i18n-plural-forms.json'),
      );
      const write = (path: string, value: unknown) =>
        writeFileSync(join(root, path), JSON.stringify(value));
      write('client/en.json', fixture.english);
      write('client/scripts/i18n-catalogues.json', [
        {
          name: 'one',
          kind: 'json',
          english: 'client/en.json',
          skip: ['type', 'size'],
        },
        // Outside `client/`, as the public mirror has it: not there.
        { name: 'gone', kind: 'json', english: 'assets/en.json' },
        { name: 'mail', kind: 'template', english: 'assets/en/{text}.tera' },
      ]);
      write(`client/scripts/i18n-sources/${locale}.json`, { one: record });
      return pendingCounts(join(root, 'client'), [locale]).get(locale);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it.each(Object.entries(fixture.record))(
    'make the same keys and digits of it for %s',
    (locale, record) => {
      const all = Object.keys(record).length;
      expect(pending(locale, record)).toBe(0);
      expect(pending(locale, {})).toBe(all);
      const [first, ...others] = Object.keys(record);
      expect(pending(locale, { ...record, [first]: '00000000' })).toBe(1);
      for (const key of others) {
        const rest = Object.fromEntries(
          Object.entries(record).filter(([name]) => name !== key),
        );
        expect(pending(locale, rest), key).toBe(1);
      }
    },
  );

  it('counts a text of its own file under its name', () => {
    const root = mkdtempSync(join(tmpdir(), 'catalogues-'));
    try {
      mkdirSync(join(root, 'client/scripts'), { recursive: true });
      mkdirSync(join(root, 'assets/en'), { recursive: true });
      copyFileSync(
        join(SCRIPTS, 'i18n-plural-forms.json'),
        join(root, 'client/scripts/i18n-plural-forms.json'),
      );
      writeFileSync(
        join(root, 'client/scripts/i18n-catalogues.json'),
        JSON.stringify([
          { name: 'mail', kind: 'template', english: 'assets/en/{text}.tera' },
        ]),
      );
      // A checkout on Windows may end each line with \r\n, which the tool reads
      // as \n.
      writeFileSync(join(root, 'assets/en/a.subject.tera'), 'Hello\r\nyou\r\n');
      writeFileSync(join(root, 'assets/en/notes.txt'), 'No text of it');
      expect(pendingCounts(join(root, 'client'), ['ja']).get('ja')).toBe(1);
      mkdirSync(join(root, 'client/scripts/i18n-sources'));
      writeFileSync(
        join(root, 'client/scripts/i18n-sources/ja.json'),
        JSON.stringify({ mail: { 'a.subject': 'b668f663' } }),
      );
      expect(pendingCounts(join(root, 'client'), ['ja']).get('ja')).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([null, 3, true])('refuses %s, as the tool does', (value) => {
    const root = mkdtempSync(join(tmpdir(), 'catalogues-'));
    try {
      mkdirSync(join(root, 'client/scripts'), { recursive: true });
      const write = (path: string, json: unknown) =>
        writeFileSync(join(root, 'client', path), JSON.stringify(json));
      write('scripts/i18n-plural-forms.json', { forms: { ja: ['other'] } });
      write('scripts/i18n-catalogues.json', [
        { name: 'one', kind: 'json', english: 'client/en.json' },
      ]);
      write('en.json', { a: { b: value } });
      expect(() => pendingCounts(join(root, 'client'), ['ja'])).toThrow(
        'a.b is not a text',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('gives a language no form of a text that is not counted', () => {
    const english = new Map([['step_one', 'Step one']]);
    expect([...expectedLeaves(english, ['other'])]).toEqual([...english]);
  });
});
