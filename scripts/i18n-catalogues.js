/**
 * What each language's files hold, and which of it still waits for a
 * translation (R852).
 *
 * `i18n-catalogues.json` lists what is translated, `i18n-plural-forms.json`
 * the plural forms of each language, and `i18n-sources/<locale>.json` the
 * English each translation was made from. `translate-i18n-anthropic.py` writes
 * the translations and reads the same three; `fixtures/catalogues.json` holds
 * the two readers equal.
 */

import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { basename, dirname, join } from 'path';

/**
 * Flattens a locale bundle to `{ "a.b.c": value }`, one entry per leaf. An
 * object is followed into; any other value, a list included, is a leaf, as
 * `check-i18n-keys.js`'s parity check reads the bundle.
 * @param {Record<string, unknown>} bundle
 * @returns {Map<string, unknown>}
 */
export function flattenLeaves(bundle, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(bundle)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value))
      flattenLeaves(/** @type {Record<string, unknown>} */ (value), full, out);
    else out.set(full, value);
  }
  return out;
}

/**
 * The counted texts of the English, by the key a `t()` call gives: those it
 * holds as `<key>_one` and `<key>_other`.
 * @param {Map<string, unknown>} english its leaves
 * @returns {Set<string>}
 */
export function countedKeys(english) {
  return new Set(
    [...english.keys()]
      .filter((key) => key.endsWith('_one'))
      .map((key) => key.slice(0, -'_one'.length))
      .filter((key) => english.has(`${key}_other`)),
  );
}

/**
 * The leaves a language has to hold, each with the English it is made from: a
 * counted text in each of the language's own plural forms, from `_other`
 * where the English has no such form, and every other text once.
 * @template T
 * @param {Map<string, T>} english its leaves
 * @param {string[]} [forms] the language's plural forms; the English's own
 *   when left out
 * @returns {Map<string, T>}
 */
export function expectedLeaves(english, forms = ['one', 'other']) {
  const counted = countedKeys(english);
  const expected = new Map();
  for (const [key, value] of english) {
    const base = key.replace(/_(?:one|other)$/, '');
    if (base === key || !counted.has(base)) {
      expected.set(key, value);
      continue;
    }
    for (const form of forms) {
      const own = `${base}_${form}`;
      expected.set(own, english.get(english.has(own) ? own : `${base}_other`));
    }
  }
  return expected;
}

/**
 * @typedef {object} PluralForms
 * @property {Record<string, string[]>} forms each language's plural forms
 * @property {Record<string, Record<string, number[]>>} examples numbers that
 *   take each of a language's forms
 * @property {Record<string, string>} placeholders each placeholder name of
 *   en.json, as `number` or `other`
 * @property {Record<string, string>} uncounted each English text with a
 *   number that needs no forms, with why
 */

/**
 * What is wrong with the English's counted texts and with the table that
 * names them, each in a sentence. A text with a number in it is counted, or
 * the table says why it is not, so a new one cannot be left with one form.
 * @param {Map<string, unknown>} english en.json's leaves
 * @param {PluralForms} table
 * @returns {string[]}
 */
export function pluralFaults(english, { placeholders, uncounted }) {
  const faults = [];
  const counted = countedKeys(english);
  const named = new Set();
  const needsReason = new Set();
  for (const [key, value] of english) {
    const form = /^(.+)_(?:zero|one|two|few|many|other)$/.exec(key);
    if (form && !counted.has(form[1]))
      faults.push(`en.json: ${key} is one plural form without the others`);
    if (counted.has(key))
      faults.push(`en.json: ${key} is counted and also stands without a form`);
    const names = [...String(value).matchAll(/\{\{\s*([^\s,}]+)/g)].map(
      (match) => match[1],
    );
    for (const name of names) named.add(name);
    if (!form && names.some((name) => placeholders[name] === 'number'))
      needsReason.add(key);
  }
  for (const name of named) {
    if (!['number', 'other'].includes(placeholders[name]))
      faults.push(
        `i18n-plural-forms.json: placeholders does not say whether {{${name}}} is a number or other`,
      );
  }
  for (const name of Object.keys(placeholders)) {
    if (!named.has(name))
      faults.push(
        `i18n-plural-forms.json: placeholders names {{${name}}}, which en.json does not use`,
      );
  }
  for (const key of needsReason) {
    if (!uncounted[key])
      faults.push(
        `en.json: ${key} has a number: give it the forms _one and _other, or say in i18n-plural-forms.json's uncounted why it needs none`,
      );
  }
  for (const key of Object.keys(uncounted)) {
    if (!needsReason.has(key))
      faults.push(
        `i18n-plural-forms.json: uncounted names ${key}, which is no text of en.json with a number and without forms`,
      );
  }
  return faults;
}

/** Every text under `node`, by its dotted key, a list's by its places, and
 * none under a key `skip` names.
 * @param {unknown} node
 * @param {string[]} skip
 * @returns {Map<string, string>} */
function textsIn(node, skip, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(/** @type {object} */ (node))) {
    if (value !== null && typeof value === 'object')
      textsIn(value, skip, `${prefix}${key}.`, out);
    else if (skip.includes(key)) continue;
    else if (typeof value === 'string') out.set(prefix + key, value);
    else throw new Error(`${prefix}${key} is not a text`);
  }
  return out;
}

const readJson = (/** @type {string} */ path) =>
  JSON.parse(readFileSync(path, 'utf8'));

/**
 * How many texts each language still waits for: those whose English is not
 * the one the record says they were made from. The public mirror of `client/`
 * holds only the catalogues inside it, so one whose English is not there is
 * not counted.
 * @param {string} client the folder `client/`
 * @param {string[]} locales
 * @returns {Map<string, number>}
 */
export function pendingCounts(client, locales) {
  const place = (/** @type {string} */ path) =>
    path.startsWith('client/')
      ? join(client, path.slice('client/'.length))
      : join(client, '..', path);
  const { forms } = readJson(join(client, 'scripts/i18n-plural-forms.json'));
  /** @type {Map<string, Map<string, string>>} */
  const catalogues = new Map();
  for (const { name, kind, english, skip = [] } of readJson(
    join(client, 'scripts/i18n-catalogues.json'),
  )) {
    const path = place(english);
    if (kind === 'json') {
      if (existsSync(path)) catalogues.set(name, textsIn(readJson(path), skip));
      continue;
    }
    if (!existsSync(dirname(path))) continue;
    const [before, after] = basename(path).split('{text}');
    catalogues.set(
      name,
      new Map(
        readdirSync(dirname(path))
          .filter((file) => file.startsWith(before) && file.endsWith(after))
          .map((file) => [
            file.slice(before.length, file.length - after.length),
            // The tool reads a line's end as \n, whatever the checkout wrote.
            readFileSync(join(dirname(path), file), 'utf8').replace(
              /\r\n?/g,
              '\n',
            ),
          ]),
      ),
    );
  }
  return new Map(
    locales.map((locale) => {
      const path = join(client, 'scripts/i18n-sources', `${locale}.json`);
      const record = existsSync(path) ? readJson(path) : {};
      let pending = 0;
      for (const [name, english] of catalogues) {
        for (const [key, text] of expectedLeaves(english, forms[locale])) {
          const digest = createHash('sha256').update(text).digest('hex');
          if (record[name]?.[key] !== digest.slice(0, 8)) pending += 1;
        }
      }
      return [locale, pending];
    }),
  );
}
