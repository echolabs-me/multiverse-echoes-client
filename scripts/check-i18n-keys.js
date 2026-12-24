#!/usr/bin/env node
/**
 * i18n key sync checker.
 *
 * Verifies seven things:
 *   1. Every `t('key')` call in the source tree resolves to a key in en.json
 *      (the primary check from CC-066). A counted text, which en.json holds as
 *      `key_one` and `key_other`, stands nowhere but in a call by `key`, with
 *      `count` as the first of its options.
 *   2. Every non-English locale bundle has the keys of en.json and no others
 *      (added in CC TASK 4 Part B), a counted text in exactly the plural forms
 *      i18n-plural-forms.json gives the language (R852).
 *   3. Every leaf of en.json and of every other locale bundle is a string,
 *      not null, a number, a boolean or a list (R272.3).
 *   4. No such string is blank: empty, or white space only (R301).
 *   5. Every locale keeps the brand words of i18n-do-not-translate.yaml
 *      that each English value contains, outside the shrinking baseline in
 *      i18n-brand-baseline.json (R256, R260, see i18n-brand-words.js).
 *   6. No t() call carries English of its own: each takes a key and at most
 *      an object of options, whose `defaultValue` is a value the code holds
 *      (R850).
 *   7. Every text of en.json with a number in it is counted, or
 *      i18n-plural-forms.json says why it needs no forms (R852).
 *
 * It also prints how many texts each language still waits for, and never
 * fails on that: `translate-i18n-anthropic.py` translates them.
 *
 * Exit code 1 if any of the seven fails.
 * Usage: node scripts/check-i18n-keys.js
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import {
  blankLeaves,
  brandWordFailures,
  compareToBaseline,
  describeEntry,
  nonStringLeaves,
  readDoNotTranslate,
} from './i18n-brand-words.js';
import {
  countedKeys,
  expectedLeaves,
  flattenLeaves,
  pendingCounts,
  pluralFaults,
} from './i18n-catalogues.js';
import { localeCodes } from './i18n-locales.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, '..');

// The locales to check: every .json file in src/locales/ other than en.json,
// the source, which the others must match (R266.5). A vitest test holds the
// folder to client/src/i18n.ts's SUPPORTED_LOCALES.
const NON_EN_LOCALES = localeCodes(join(ROOT, 'src/locales'));

/** @type {import('./i18n-catalogues.js').PluralForms} */
const pluralForms = JSON.parse(
  readFileSync(join(__dirname, 'i18n-plural-forms.json'), 'utf8'),
);

// 1. Parse en.json — flatten to dot-notation keys
const enJson = JSON.parse(
  readFileSync(join(ROOT, 'src/locales/en.json'), 'utf8'),
);

const english = flattenLeaves(enJson);
const counted = countedKeys(english);
// What a t() call may name: a counted text by its key without a form.
const availableKeys = new Set([
  ...[...english.keys()].filter(
    (key) => !counted.has(key.replace(/_(?:one|other)$/, '')),
  ),
  ...counted,
]);

// 2. Scan .ts/.tsx files for t('...') calls
function collectFiles(dir, extensions) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (
      stat.isDirectory() &&
      !entry.startsWith('.') &&
      entry !== 'node_modules'
    ) {
      files.push(...collectFiles(fullPath, extensions));
    } else if (extensions.some((ext) => entry.endsWith(ext))) {
      files.push(fullPath);
    }
  }
  return files;
}

const srcFiles = collectFiles(join(ROOT, 'src'), ['.ts', '.tsx']);

// Regex to match t('key') or t("key") — captures the key string
const tCallRegex = /\bt\(\s*['"]([^'"]+)['"]/g;
// The forms a t() call may take: its key a quoted text, a template of a key's
// characters and a dot that a value goes into (one without is read by neither
// key check) or a name, then nothing or an object of options; and the bare
// `t()` a comment writes. Every other call fails, one in a comment included
// (SR57), so no text can stand as a second argument, whatever goes before it.
// The check reads each place the name `t` stands, however it is reached
// (`i18n.t`, `i18n['t']`), and not the `t` of a word such as "can't" or of a
// text's '\t'.
const nameRegex = /(?<![\p{L}\p{N}_$\\]|\p{L}['’])t(?![\p{L}\p{N}_$])/gu;
// Where the name may stand without being called, each place named by what the
// tree writes there (SR57). A second name for it, however it is given
// (`{ t: tr }`, `= t`, `= (t)`, `= ok ? t : u`, `[t]`), a call in any other
// spelling and a quoted `t` match none, so they fail.
const allowedName = new RegExp(
  [
    // taken out of the hook
    String.raw`(?<=\bconst \{ )t(?=(?:, i18n)? \} = useTranslation\(\))`,
    // passed to a helper that makes a text
    String.raw`(?<=\b\w+Text\(\s*(?:[\w$.]+,\s*)*(?:i18n\.)?)t(?=\s*[,)])`,
    // in a hook's list of what it depends on
    String.raw`(?<=,\s*\[\s*(?:[\w$.?]+,\s*)*)t(?=(?:,\s*[\w$.?]+)*,?\s*\],?\s*\))`,
    // another value of that name: a parameter, a type's, a number
    String.raw`(?<=\()t(?=\) =>)`,
    String.raw`(?<=\bswitch \()t(?=\) \{)`,
    String.raw`t(?=: (?:TFunction|SubscriptionTier|number)\b)`,
    String.raw`(?<=\bconst )t(?= = )`,
    String.raw`(?<=\.style\.\w+ = )t(?= \?\? '';)`,
    String.raw`t(?= [-+*<] )`,
    String.raw`(?<=[-+*<] )t(?= )`,
    String.raw`t(?=\.(?!(?:call|apply|bind)\b)\w)`,
    // in code a comment quotes
    '(?<=`Some\\()t(?=\\)`)',
    't(?=`[.,;:)])',
  ].join('|'),
  'yu',
);
// What gives `t` where no `t` need be written: the hook, imported, or its parts
// taken out by name; `getFixedT`, in no form; and the function's type, imported,
// or given to a parameter named `t`.
const sourceRegex = /\b(?:useTranslation|getFixedT|TFunction)\b/g;
const allowedSource =
  /(?<=\bimport \{ )useTranslation(?= \} from 'react-i18next';)|(?<=\bconst \{ (?:t|i18n|t, i18n) \} = )useTranslation(?=\(\);)|(?<=\bimport type \{ )TFunction(?= \} from 'i18next';)|(?<=[(\s]t: )TFunction\b/y;
const allowedCall =
  /^t\((?:\)|\s*(?:'[^'\\\n]*'|"[^"\\\n]*"|`\w+\.(?=[^`]*\$\{)(?:[\w.]|\$\{[\w$.?()]+\})+`|[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*(?:,?\s*\)|,\s*\{))/;
// The forms of `defaultValue` allowed, each a value the code holds: a t()
// option, such as an enum's name from the server that this build does not
// know; and a form field's own prop. Every other `defaultValue` fails, one in a comment included (SR57).
const allowedDefaultValue =
  /^defaultValue(?::\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*[,}]|=\{[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\})/;
// Regex to detect dynamic keys like t(`settings.${x}`)
const dynamicKeyRegex = /\bt\(\s*`[^`]*\$\{/g;

const missingKeys = [];
const uncountedCalls = [];
const englishInCode = [];
const dynamicKeys = [];

for (const file of srcFiles) {
  const content = readFileSync(file, 'utf8');
  const relPath = relative(ROOT, file);
  let match;

  // Check for dynamic keys (skip these)
  while ((match = dynamicKeyRegex.exec(content)) !== null) {
    const lineNum = content.substring(0, match.index).split('\n').length;
    dynamicKeys.push({ file: relPath, line: lineNum });
  }

  // Check static t() calls
  while ((match = tCallRegex.exec(content)) !== null) {
    const key = match[1];
    if (!availableKeys.has(key)) {
      const lineNum = content.substring(0, match.index).split('\n').length;
      missingKeys.push({ file: relPath, line: lineNum, key });
    }
  }

  // Check each place a counted text's key stands, one in a table, a variable
  // or a comment included (SR57)
  for (const key of counted) {
    for (
      let at = content.indexOf(key);
      at !== -1;
      at = content.indexOf(key, at + 1)
    ) {
      const before = content.substring(0, at);
      const after = content.substring(at + key.length);
      if (
        /[\w.-]$/.test(before) ||
        /^(?:(?!_(?:one|other)\b)[\w-]|\.\w)/.test(after)
      )
        continue;
      if (
        /\bt\(\s*['"]$/.test(before) &&
        /^['"]\s*,\s*\{\s*count\b/.test(after)
      )
        continue;
      const lineNum = before.split('\n').length;
      uncountedCalls.push({ file: relPath, line: lineNum, key });
    }
  }

  // Check for English kept in the code
  while ((match = nameRegex.exec(content)) !== null) {
    const rest = content.substring(match.index);
    allowedName.lastIndex = match.index;
    if (allowedCall.test(rest) || allowedName.test(content)) continue;
    const lineNum = content.substring(0, match.index).split('\n').length;
    const call = rest.substring(0, 80).replace(/\s+/g, ' ');
    englishInCode.push({ file: relPath, line: lineNum, call });
  }
  while ((match = sourceRegex.exec(content)) !== null) {
    allowedSource.lastIndex = match.index;
    if (allowedSource.test(content)) continue;
    const lineNum = content.substring(0, match.index).split('\n').length;
    const call = content.substring(match.index).split('\n')[0];
    englishInCode.push({ file: relPath, line: lineNum, call });
  }
  for (
    let at = content.indexOf('defaultValue');
    at !== -1;
    at = content.indexOf('defaultValue', at + 1)
  ) {
    if (allowedDefaultValue.test(content.substring(at))) continue;
    const lineNum = content.substring(0, at).split('\n').length;
    const call = content.substring(at).split('\n')[0];
    englishInCode.push({ file: relPath, line: lineNum, call });
  }
}

// 3. Report
if (dynamicKeys.length > 0) {
  console.log(
    `INFO: ${dynamicKeys.length} dynamic t() call(s) found (cannot statically check):`,
  );
  for (const { file, line } of dynamicKeys) {
    console.log(`  ${file}:${line}`);
  }
  console.log('');
}

if (missingKeys.length > 0) {
  console.error(`ERROR: ${missingKeys.length} missing i18n key(s):`);
  for (const { file, line, key } of missingKeys) {
    console.error(`  ${file}:${line} — t('${key}') not found in en.json`);
  }
}

if (uncountedCalls.length > 0) {
  console.error(
    `ERROR: ${uncountedCalls.length} use(s) of a counted text that are no call with its count:`,
  );
  for (const { file, line, key } of uncountedCalls) {
    console.error(
      `  ${file}:${line} — write t('${key}', { count: <the number>, … }), the key in the call and count first`,
    );
  }
}

if (englishInCode.length > 0) {
  console.error(
    `ERROR: ${englishInCode.length} use(s) of t, of what gives it, or of a default in a form this check does not know:`,
  );
  for (const { file, line, call } of englishInCode) {
    console.error(`  ${file}:${line} — ${call}`);
  }
  console.error(
    'Put the text in en.json, and give t() a key and an object of options alone. Take t from the hook as `const { t } = useTranslation();` or `const { t, i18n } = useTranslation();`, and keep that name for it, a parameter included (`t: TFunction`).',
  );
}

if (missingKeys.length + uncountedCalls.length + englishInCode.length > 0)
  process.exit(1);

const faults = pluralFaults(english, pluralForms);
for (const fault of faults) console.error(`ERROR: ${fault}`);
if (faults.length > 0) process.exit(1);

// 4. Multi-locale parity — every non-English bundle must have the keys of
//    en.json, a counted text in the language's own forms. Enforces that
//    translations stay in lockstep as en.json gains or loses keys. Reference:
//    CC TASK 4 Part B Step 21.
let parityFailed = false;
const bundles = {};
for (const locale of NON_EN_LOCALES) {
  const path = join(ROOT, 'src/locales', `${locale}.json`);
  let json;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error(
      `ERROR: failed to load locale bundle '${locale}': ${err.message}`,
    );
    parityFailed = true;
    continue;
  }
  bundles[locale] = json;
  if (!pluralForms.forms[locale]) {
    parityFailed = true;
    console.error(`ERROR: i18n-plural-forms.json has no forms for '${locale}'`);
    continue;
  }
  const localeKeys = new Set(flattenLeaves(json).keys());
  const expected = expectedLeaves(english, pluralForms.forms[locale]);

  const missing = [...expected.keys()].filter((k) => !localeKeys.has(k));
  const extra = [...localeKeys].filter((k) => !expected.has(k));

  if (missing.length || extra.length) {
    parityFailed = true;
    console.error(
      `ERROR: locale '${locale}' is out of sync with en.json ` +
        `(${missing.length} missing, ${extra.length} extra):`,
    );
    for (const k of missing) console.error(`  MISSING in ${locale}: ${k}`);
    for (const k of extra) console.error(`  EXTRA   in ${locale}: ${k}`);
  } else {
    console.log(`  ${locale}: ${localeKeys.size} keys OK`);
  }
}

if (parityFailed) {
  console.error(
    'One or more locales are out of sync with en.json. Fix before committing.',
  );
  process.exit(1);
}

// 5. Every leaf is a string (R272.3) with text in it (R301), in en.json and
//    in every other locale, so the brand-word check below reads every value
//    and no reader is shown a blank.
let leavesFailed = false;
for (const [locale, bundle] of [['en', enJson], ...Object.entries(bundles)]) {
  for (const key of nonStringLeaves(bundle)) {
    leavesFailed = true;
    console.error(`ERROR: src/locales/${locale}.json: ${key} is not a string`);
  }
  for (const key of blankLeaves(bundle)) {
    leavesFailed = true;
    console.error(`ERROR: src/locales/${locale}.json: ${key} has no text`);
  }
}
if (leavesFailed) {
  console.error(
    'Every locale value must be a string with text in it. Fix before committing.',
  );
  process.exit(1);
}

// 6. Brand words (R256, R260): each word of i18n-do-not-translate.yaml that
//    a locale value loses, and its English value contains, fails unless the
//    baseline lists that locale, key and word; a baseline entry that no
//    longer fails fails too.
const words = readDoNotTranslate(join(__dirname, 'i18n-do-not-translate.yaml'));
const baseline = JSON.parse(
  readFileSync(join(__dirname, 'i18n-brand-baseline.json'), 'utf8'),
);
const { unlisted, fixed } = compareToBaseline(
  brandWordFailures(words, enJson, bundles, pluralForms.forms),
  baseline,
);
if (unlisted.length || fixed.length) {
  for (const entry of unlisted) {
    console.error(
      `ERROR: brand word translated (keep it in English): ${describeEntry(entry)}`,
    );
  }
  for (const entry of fixed) {
    console.error(
      `ERROR: no longer fails, remove it from i18n-brand-baseline.json: ${describeEntry(entry)}`,
    );
  }
  process.exit(1);
}

const pending = [...pendingCounts(ROOT, NON_EN_LOCALES)].filter(
  ([, count]) => count > 0,
);
if (pending.length > 0) {
  console.log(
    `INFO: texts that wait for a translation: ${pending.map(([locale, count]) => `${locale} ${count}`).join(', ')}`,
  );
}

console.log(
  `i18n key check passed. ${english.size} keys in en.json, all t() calls resolved, ` +
    `${NON_EN_LOCALES.length} non-en locales in sync, every value a string with text, ` +
    `brand words kept outside ${baseline.length} baseline entries.`,
);
