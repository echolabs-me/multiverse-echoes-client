import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { afterEach, vi } from 'vitest';
import {
  asSeen,
  firstGrapheme,
  firstGraphemes,
  startWithin,
  resetGraphemeSegmenterForTests,
} from '../src/lib/firstGrapheme.ts';

const ROOT = path.resolve(__dirname, '..');

describe('firstGrapheme', () => {
  it.each([
    ['Sakura', 'S'],
    ['🌸Sakura', '🌸'],
    ['🇯🇵 Kyoto', '🇯🇵'],
    ['👩‍👩‍👧 family', '👩‍👩‍👧'],
    ['नमस्ते', 'न'],
    ['สวัสดี', 'ส'],
    ['é', 'é'],
    ['  Sakura', 'S'],
    ['\u200bSakura', 'S'],
    ['\u200e\u2060Kyoto', 'K'],
    [
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F} England',
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
    ],
    ['Sakura\u200b', 'S'],
    ['\u06001', '\u06001'],
    ['\ufe0fSakura', 'S'],
    ['\u200dKyoto', 'K'],
    ['\u0001Ann', 'A'],
    ['\u007fAnn', 'A'],
    ['\u0085Ann', 'A'],
    ['\ufff9Kyoto', 'K'],
    ['\u2800Mio', 'M'],
    ['\u0600', '\u0600'],
    [
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}',
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}',
    ],
  ])('takes %s whole up to its first character, %s', (text, first) => {
    expect(firstGrapheme(text)).toBe(first);
  });

  it.each([
    [''],
    ['   '],
    [null],
    [undefined],
    ['\u200b'],
    [' \u200e '],
    ['\ufe0f'],
    ['\u{E0067}\u{E007F}'],
    ['\u0001\ufffb'],
    ['\u2800\u2800'],
  ])('gives undefined for %s', (text) => {
    expect(firstGrapheme(text)).toBeUndefined();
  });
});

describe('asSeen', () => {
  it.each([
    ['', ''],
    [' \u2800\u200b\ufe0f\u0001', ''],
    ['Yo\u200du\u2060', 'You'],
    // A mark with a glyph of its own is seen, as `firstGrapheme` has it.
    ['\u0600', '\u0600'],
    ['\u200b\u06dd ', '\u06dd'],
    ['\u{110BD}', '\u{110BD}'],
  ])('leaves of %j what a person sees, %j', (text, seen) => {
    expect(asSeen(text)).toBe(seen);
    expect(asSeen(text) === '').toBe(firstGrapheme(text) === undefined);
  });
});

/**
 * No source text takes a name's first UTF-16 unit or code point by any of
 * these spellings, each refused with its file and the line it starts on. The
 * name is an identifier ending in `name` or `word` (any case of its first
 * letter), reached by any chain of `.` or `?.`, optionally followed by `!`
 * and any of `.trim()`, `.trimStart()`, `.trimEnd()`, `.toUpperCase()`,
 * `.toLowerCase()`, `.toLocaleUpperCase()`, `.toLocaleLowerCase()` and
 * `.normalize(…)` (each also after `?.`). The receiver is such a name, or
 * one inside parentheses with a `??` or `||` fallback (the fallback may hold
 * one level of calls, such as `t('x')`) and then any of those methods; and
 * either of those spread into an array (`[...name]`) or passed to
 * `Array.from`, which also takes a name with a fallback unparenthesised. The read is `[0]`, `.charAt(0)`,
 * `.at(0)`, `.codePointAt(0)`, `.slice(0, 1)`, `.substring(0, 1)` or
 * `.substr(0, 1)`, each also after `?.`. The whole file is searched, so a
 * read split over lines before a `.` or `?.` is found too. A name read any
 * other way is not governed here; the callers of `firstGrapheme` are the
 * tree's initials.
 */
const DOT = String.raw`\s*\??\.`;
const NAME = String.raw`(?:[A-Za-z0-9_]*${DOT})*[A-Za-z0-9_]*(?:[nN]ame|[wW]ord)`;
const METHODS = String.raw`(?:${DOT}(?:trim|trimStart|trimEnd|toUpperCase|toLowerCase|toLocaleUpperCase|toLocaleLowerCase|normalize)\([^()]*\))*`;
const CHAIN = String.raw`${NAME}!?${METHODS}`;
const FALLBACK = String.raw`\s*(?:\?\?|\|\|)(?:[^()]|\([^()]*\))*`;
const GROUPED = String.raw`\(${CHAIN}${FALLBACK}\)${METHODS}`;
const RECEIVER = String.raw`(?:${GROUPED}|\[\.\.\.(?:${GROUPED}|${CHAIN})\]|Array\.from\((?:${CHAIN}(?:${FALLBACK})?|${GROUPED})\)|${CHAIN})`;
const READ = String.raw`(?:${DOT}(?:charAt|at|codePointAt)\(0\)|${DOT}(?:slice|substring|substr)\(0,\s*1\)|(?:\?\.)?\[0\])`;
const FIRST_UNIT = new RegExp(RECEIVER + READ, 'g');

export function firstUnitUses(file: string, text: string): string[] {
  return Array.from(text.matchAll(FIRST_UNIT), (m) => {
    const line = text.slice(0, m.index).split('\n').length;
    return `${file}:${line}: ${m[0].replace(/\s*\n\s*/g, '')}`;
  });
}

function sourceFiles(dir: string): string[] {
  return fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(rel);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
        ? [rel]
        : [];
    });
}

describe('firstGraphemes (R839.5)', () => {
  it.each([
    ['', 3, ''],
    ['abc', 3, 'abc'],
    ['abcd', 3, 'abc'],
    ['ab👩‍👩‍👧cd', 3, 'ab👩‍👩‍👧'],
    ['🇯🇵🇩🇪🇫🇷', 2, '🇯🇵🇩🇪'],
    ['e\u0301e\u0301e\u0301', 2, 'e\u0301e\u0301'],
    ['🌸🌸', 2, '🌸🌸'],
    ['abc', 0, ''],
  ])('%j cut to %i is %j', (text, max, cut) => {
    expect(firstGraphemes(text, max)).toBe(cut);
  });
});

describe('startWithin (R839.5)', () => {
  it.each([
    ['', 3, ''],
    ['abc', 3, 'abc'],
    ['abcd', 3, 'abc'],
    // Each letter is two units, and a third letter's half does not fit.
    ['e\u0301e\u0301e\u0301', 5, 'e\u0301e\u0301'],
    ['a👩‍👩‍👧b', 8, 'a'],
    ['a👩‍👩‍👧b', 9, 'a👩‍👩‍👧'],
    // One character longer than the limit is cut between code points.
    ['e' + '\u0301'.repeat(9), 4, 'e' + '\u0301'.repeat(3)],
    ['👩‍👩‍👧', 4, '👩\u200d'],
  ])('%j within %i units is %j', (text, max, start) => {
    expect(startWithin(text, max)).toBe(start);
  });
});

describe('firstGrapheme where the browser has no Intl.Segmenter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetGraphemeSegmenterForTests();
  });

  it('takes the first code point, never half a surrogate pair', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    resetGraphemeSegmenterForTests();
    expect(firstGrapheme('🌸Sakura')).toBe('🌸');
    expect(firstGrapheme('  kyoto')).toBe('k');
    expect(firstGrapheme('')).toBeUndefined();
    expect(firstGrapheme('\u200b\ufe0fKyoto')).toBe('K');
    expect(firstGrapheme('\u0600')).toBe('\u0600');
    expect(firstGrapheme('\ufe0f')).toBeUndefined();
    expect(firstGrapheme('\u0001\ufff9Ann')).toBe('A');
    // A cut falls back to code points, so no surrogate pair is split.
    expect(firstGraphemes('a🌸b', 2)).toBe('a🌸');
  });
});

describe('every initial is a first grapheme', () => {
  it('no source line takes a name by its first UTF-16 unit', () => {
    const files = sourceFiles('src');
    // The population is not empty (SR16): the helper's callers are read.
    expect(files).toContain(path.join('src', 'components', 'Avatar.tsx'));
    const uses = files.flatMap((file) =>
      firstUnitUses(file, fs.readFileSync(path.join(ROOT, file), 'utf8')),
    );
    expect(uses).toEqual([]);
  });

  it.each([
    'echoName[0]',
    'displayName?.[0]',
    'word[0]',
    'name[0]',
    "(username ?? '?')[0]",
    'name.trim()[0]',
    'name![0]',
    'echo.name.charAt(0)',
    'name.at(0)',
    'user.displayName?.charAt(0)',
    "(name || '?')[0]",
    'name?.trim()[0]',
    'name.toUpperCase()[0]',
    'name.slice(0, 1)',
    'name.substring(0, 1)',
    'echoName?.substr(0,1)',
    '[...name][0]',
    "(user?.name ?? '?')[0]",
    "(name.trim() || '?')[0]",
    'Array.from(name)[0]',
    'name.codePointAt(0)',
    'user?.name[0]',
    "(displayName || t('community.unknownUser'))[0]",
    "(name ?? t('x')).charAt(0)",
    "Array.from(name ?? '')[0]",
    "[...(name ?? '')][0]",
    "(name ?? '').trim()[0]",
    "(name || '?').trim().charAt(0)",
    'name.trimStart()[0]',
    "name.normalize('NFC')[0]",
    'name.toLocaleUpperCase()[0]',
  ])('refuses %s', (expr) => {
    expect(firstUnitUses('fixture.tsx', `{${expr}}`)).toEqual([
      `fixture.tsx:1: ${expr}`,
    ]);
  });

  it.each([
    'echoList[0]',
    'names[0]',
    'nameMap.get(x)',
    'name[1]',
    'mood.charAt(0)',
    "lower.split('-')[0]",
    'name.slice(1)',
    'name.slice(0, 2)',
    '[...names][0]',
    'Array.from(names)[0]',
    'name.codePointAt(1)',
    "(names || t('x'))[0]",
    "Array.from(names ?? '')[0]",
    "(names ?? '').trim()[0]",
    'name.split()[0]',
  ])('leaves %s alone', (expr) => {
    expect(firstUnitUses('fixture.tsx', `{${expr}}`)).toEqual([]);
  });

  it('refuses a read split over lines, at the line it starts on', () => {
    const text =
      'const a = 1;\nconst b = echo.name\n  .trim()\n  ?.charAt(0);\n';
    expect(firstUnitUses('fixture.tsx', text)).toEqual([
      'fixture.tsx:2: echo.name.trim()?.charAt(0)',
    ]);
  });
});

/**
 * Every use of `firstGrapheme` draws a fallback when it gives `undefined` (a
 * name with no character a person sees), in SR57's form: every occurrence of
 * the whole identifier `firstGrapheme` (a longer name such as
 * `firstGraphemeIndex`, `$firstGrapheme`, `firstGraphemeé` (precomposed or
 * with a combining mark) or `firstGrapheme‿x` is another identifier, since any
 * character of `ID_Continue`, `$`, U+200C or U+200D continues one, push 3's
 * Copilot review and push 4's reads 1 and 2) under `src/` but the
 * helper's own file is found by a plain text search (comments and strings
 * included), and each must lie
 * inside a match of one of these forms, each a whole-line regular expression,
 * or the check fails naming the file and line (TN push 2 read 1). Each form
 * spans the whole statement or JSX child, so nothing before or after the
 * fallback can change what it gives (TN push 2's Copilot review; push 3's
 * read 1).
 *   I:  the helper's import, `import { firstGrapheme } from '<..>/lib/firstGrapheme.ts';`
 *       alone or after `asSeen`, which cuts nothing
 *   J:  the import of one of the two cuts beside it, which names the file and not the
 *       function: `import { firstGraphemes } from '<..>/lib/firstGrapheme.ts';`,
 *       or from './firstGrapheme.ts' in a file beside it, or `startWithin`
 *   G1: a JSX child `{firstGrapheme(<name>) ?? '?'}` alone on its line
 *   G2: a JSX child `{firstGrapheme(<name>)?.toUpperCase() ?? '?'}` alone on its line
 *   G3: `const <id> = firstGrapheme(<name>)?.toUpperCase() ?? '?';`, on one
 *       line or with the call on the line after `const <id> =`
 *   G4: Avatar's `getInitials` chain, from `const initials = name` through
 *       the line that falls back to `?` when no word gave an initial.
 */
const ID = String.raw`[A-Za-z_][A-Za-z0-9_]*`;
const CALL_NAME = String.raw`${ID}(?:\.${ID})*`;
const UPPER_OR_MARK = String.raw`\?\.toUpperCase\(\) \?\? '\?'`;
const USE_FORMS = [
  String.raw`^import \{ (?:asSeen, )?firstGrapheme \} from '(?:\.\./)+lib/firstGrapheme\.ts';$`,
  String.raw`^import \{ (?:firstGraphemes|startWithin) \} from '(?:(?:\.\./)+lib|\.)/firstGrapheme\.ts';$`,
  String.raw`^[ \t]*\{firstGrapheme\(${CALL_NAME}\) \?\? '\?'\}$`,
  String.raw`^[ \t]*\{firstGrapheme\(${CALL_NAME}\)${UPPER_OR_MARK}\}$`,
  String.raw`^[ \t]*const ${ID} =(?: |\n[ \t]*)firstGrapheme\(${CALL_NAME}\)${UPPER_OR_MARK};$`,
  [
    String.raw`^[ \t]*const initials = name\n`,
    String.raw`[ \t]*\.split\(/\\s\+/\)\n`,
    String.raw`[ \t]*\.map\(\(word\) => firstGrapheme\(word\)\)\n`,
    String.raw`[ \t]*\.filter\(\(initial\): initial is string => initial !== undefined\)\n`,
    String.raw`[ \t]*\.slice\(0, 2\)\n`,
    String.raw`[ \t]*\.join\(''\);\n`,
    String.raw`[ \t]*return initials === '' \? '\?' : initials\.toUpperCase\(\);$`,
  ].join(''),
].map((form) => new RegExp(form, 'gm'));
const HELPER = path.join('src', 'lib', 'firstGrapheme.ts');

export function usesWithoutFallback(file: string, text: string): string[] {
  const named: Array<[number, number]> = [];
  for (const form of USE_FORMS)
    for (const match of text.matchAll(form))
      named.push([match.index, match.index + match[0].length]);
  const errors: string[] = [];
  for (const use of text.matchAll(
    /(?<![\p{ID_Continue}$\u200C\u200D])firstGrapheme(?![\p{ID_Continue}$\u200C\u200D])/gu,
  )) {
    if (named.some(([from, to]) => use.index >= from && use.index < to))
      continue;
    const line = text.slice(0, use.index).split('\n').length;
    errors.push(`${file}:${line}: firstGrapheme takes no named form`);
  }
  return errors;
}

/** Avatar's chain as `src/components/Avatar.tsx` writes it (G4). */
const AVATAR_CHAIN = [
  '  const initials = name',
  '    .split(/\\s+/)',
  '    .map((word) => firstGrapheme(word))',
  '    .filter((initial): initial is string => initial !== undefined)',
  '    .slice(0, 2)',
  "    .join('');",
  "  return initials === '' ? '?' : initials.toUpperCase();",
].join('\n');

describe('every use of firstGrapheme falls back to ?', () => {
  it('each use under src/ takes one of the forms', () => {
    const files = sourceFiles('src').filter((file) => file !== HELPER);
    // The population is not empty (SR16): Avatar calls the helper.
    expect(files).toContain(path.join('src', 'components', 'Avatar.tsx'));
    const errors = files.flatMap((file) =>
      usesWithoutFallback(file, fs.readFileSync(path.join(ROOT, file), 'utf8')),
    );
    expect(errors).toEqual([]);
  });

  it.each([
    "import { firstGrapheme } from '../lib/firstGrapheme.ts';",
    "import { asSeen, firstGrapheme } from '../lib/firstGrapheme.ts';",
    "import { firstGraphemes } from '../lib/firstGrapheme.ts';",
    "import { firstGraphemes } from './firstGrapheme.ts';",
    "import { startWithin } from '../lib/firstGrapheme.ts';",
    "            {firstGrapheme(echoName) ?? '?'}",
    "{firstGrapheme(echo.name) ?? '?'}",
    "  {firstGrapheme(username)?.toUpperCase() ?? '?'}",
    "const i = firstGrapheme(displayName)?.toUpperCase() ?? '?';",
    "  const initial =\n    firstGrapheme(displayName)?.toUpperCase() ?? '?';",
    AVATAR_CHAIN,
    'const firstGraphemeIndex = 0;',
    'const myfirstGrapheme = 0;',
    'const firstGrapheme$x = 0;',
    'const $firstGrapheme = 0;',
    'const firstGraphemeé = 0;',
    'const éfirstGrapheme = 0;',
    'const firstGrapheme\u0301 = 0;',
    'const firstGrapheme\u203Fx = 0;',
    'const firstGrapheme\u200Dx = 0;',
    'const x\u200CfirstGrapheme = 0;',
  ])('names %s', (text) => {
    expect(usesWithoutFallback('fixture.tsx', text)).toEqual([]);
  });

  it.each([
    ['{firstGrapheme(echoName)}', 2],
    ['{firstGrapheme(echo.name)}', 2],
    ["{firstGrapheme(name) || '?'}", 2],
    ["{firstGrapheme(name) ?? ''}", 2],
    ['{firstGrapheme(name)?.toUpperCase()}', 2],
    ["{firstGrapheme(a.b()) ?? '?'}", 2],
    ["{firstGrapheme(name) ?? '?'.slice(1)}", 2],
    ["{firstGrapheme(name)?.toUpperCase() ?? '?'.repeat(0)}", 2],
    ["{firstGrapheme(name) ?? '?' + ''}", 2],
    ["{(firstGrapheme(name) ?? '?').slice(1)}", 2],
    ["f(firstGrapheme(a) ?? '?', b)", 2],
    ["{'' + firstGrapheme(name) ?? '?'}", 2],
    ["{!firstGrapheme(name) ?? '?'}", 2],
    ["const i = '' + firstGrapheme(n)?.toUpperCase() ?? '?';", 2],
    ["const i = firstGrapheme(n)?.toUpperCase() ?? '?'\n  .slice(1);", 2],
    ["const i =\n  firstGrapheme(n)?.toUpperCase() ?? '?'.trim();", 3],
    ["const i = '' +\n  firstGrapheme(n)?.toUpperCase() ?? '?';", 3],
    ["const initials = names.map(firstGrapheme).join('');", 2],
    ["import { firstGrapheme as g } from '../lib/firstGrapheme.ts';", 2],
    ["import { firstGraphemes as g } from '../lib/firstGrapheme.ts';", 2],
    [
      "import { asSeen, firstGrapheme as g } from '../lib/firstGrapheme.ts';",
      2,
    ],
    [
      "import { asSeen as g, firstGrapheme } from '../lib/firstGrapheme.ts';",
      2,
    ],
    ["import * as g from '../lib/firstGrapheme.ts';", 2],
    ["import { startWithin as g } from '../lib/firstGrapheme.ts';", 2],
    ["import { firstGraphemes } from './other/firstGrapheme.ts';", 2],
    ["import { firstGraphemes } from '../lib/firstGrapheme.ts'; g()", 2],
    ['    .map((word) => firstGrapheme(word))', 2],
    [
      AVATAR_CHAIN.replace(
        "initials === '' ? '?' : initials.toUpperCase()",
        'initials.toUpperCase()',
      ),
      4,
    ],
    [AVATAR_CHAIN.replace("? '?' :", "? '' :"), 4],
    [AVATAR_CHAIN.replace('.slice(0, 2)', '.slice(0, 2).slice(9)'), 4],
  ] as const)('fails %s, naming the file and line', (text, line) => {
    const errors = usesWithoutFallback('fixture.tsx', `x\n${text}`);
    expect(errors.length).toBeGreaterThan(0);
    expect(new Set(errors)).toEqual(
      new Set([`fixture.tsx:${line}: firstGrapheme takes no named form`]),
    );
  });
});
