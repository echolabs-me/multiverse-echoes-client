/**
 * A colour class under `src/` that names one of the theme's colour families
 * names a colour the theme defines. A class that names one it does not
 * (`bg-error`, `text-text-tertiary`) draws no colour at all, silently;
 * `BillingBanner.tsx`, `ShareModal.tsx`,
 * `VoiceSessionModal.tsx`, `TipPage.tsx` and `SettingsPage.tsx` each held
 * one until R813's unit found them.
 *
 * The check reads every `.ts` and `.tsx` file under `src/` but tests, line
 * by line, in SR57's form. A token is a longest run of `A-Z a-z 0-9 : / ! _
 * -`. It is governed when a colour utility (`bg`, `text`, `border` and its
 * sided forms such as `border-s`, `ring`, `ring-offset`, `inset-ring`,
 * `inset-shadow`, `text-shadow`, `drop-shadow`, `placeholder`, `accent`,
 * `outline`, `divide`, `fill`, `stroke`, `shadow`, `from`, `via`,
 * `to`, `decoration`, `caret`) followed by one of these colour families
 * (`canvas`, `surface`, `border`, `text`, `accent`, `success`, `warning`,
 * `danger`, `info`, `error`, `mood`) starts it or follows a `:` or a `!`.
 * A governed token matches the one form below, whose colour names are the
 * `--color-*` names `src/styles/global.css`'s `@theme` block defines, or
 * fails naming its file and line. A class that names no family on this
 * list (`bg-hover`, `text-tertiary`) is not governed. A full stop ends a
 * token, but a governed token followed at once by a full stop and a digit
 * (`bg-canvas/100.5`, a decimal alpha Tailwind reads whole) fails, naming
 * its file and line (R821.2).
 *
 * Two more tokens are refused (R840), each because no theme line reaches
 * it. A Tailwind palette class: a colour utility, a palette name and a
 * number of two or three digits (`bg-red-500`), the same in both themes. An
 * arbitrary form of one of the five colours: `(--accent)`, `[var(--accent)]`
 * or either with a further name (`-hover`), wherever it stands on a line
 * after a `-` or a `[`.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const SRC = 'src';
const THEME = path.join(SRC, 'styles', 'global.css');

const UTILITIES = [
  'bg',
  'text',
  'border-(?:x|y|t|r|b|l|s|e|bs|be|is|ie)',
  'border',
  'ring-offset',
  'inset-ring',
  'ring',
  'inset-shadow',
  'text-shadow',
  'drop-shadow',
  'placeholder',
  'accent',
  'outline',
  'divide',
  'fill',
  'stroke',
  'shadow',
  'from',
  'via',
  'to',
  'decoration',
  'caret',
].join('|');
const FAMILIES = [
  'canvas',
  'surface',
  'border',
  'text',
  'accent',
  'success',
  'warning',
  'danger',
  'info',
  'error',
  'mood',
].join('|');

/** The `@theme {` line that opens the theme, and the `}` that closes it. */
const THEME_OPEN = /^@theme\s*\{\s*$/;
const BLOCK_CLOSE = /^\}\s*$/;
/** A theme colour's definition: one `--color-<name>:` at a line's start. */
const DEFINITION = /^\s*--color-([a-z0-9-]+):/;
/** A token: a longest run of the characters a Tailwind class may hold. */
const TOKEN = /[A-Za-z0-9:/!_-]+/g;
/** What follows a token that a decimal alpha would continue (R821.2). */
const DECIMAL_TAIL = /^\.[0-9]/;
/** A token the check governs. */
const GOVERNED = new RegExp(`(?:^|[:!])(?:${UTILITIES})-(?:${FAMILIES})`);

/** Tailwind's palette names. */
const PALETTE = [
  'slate',
  'gray',
  'zinc',
  'neutral',
  'stone',
  'mauve',
  'olive',
  'mist',
  'taupe',
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose',
].join('|');
/** A palette class, any variant prefixes and alpha included. */
const PALETTE_CLASS = new RegExp(
  `(?:^|[:!])(?:${UTILITIES})-(?:${PALETTE})-[0-9]{2,3}(?![0-9A-Za-z-])`,
);
/** One of the five colours in an arbitrary form, a fallback included. */
const ARBITRARY =
  /(?:-\(|\[(?:[a-z-]+:)?var\()--(?:accent|success|warning|danger|info)(?:-[a-z-]+)?[,)]/g;

/** A CSS comment, to the star and slash that close it or, unclosed, to
 *  the text's end. */
const COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g;

/** The colour names a theme's text defines, in order. A definition inside a
 *  comment defines nothing (Tailwind generates no utility for it), so every
 *  comment is blanked first, its newlines kept so the lines stay as they
 *  were (TN push 2's Copilot review). */
export function themeColours(css: string): string[] {
  const names: string[] = [];
  let inTheme = false;
  const uncommented = css.replace(COMMENT, (comment) =>
    comment.replace(/[^\n]/g, ' '),
  );
  for (const line of uncommented.split('\n')) {
    if (THEME_OPEN.test(line)) inTheme = true;
    else if (inTheme && BLOCK_CLOSE.test(line)) inTheme = false;
    else if (inTheme) {
      const name = DEFINITION.exec(line)?.[1];
      if (name !== undefined) names.push(name);
    }
  }
  return names;
}

/** The one form: variant prefixes, a utility, a defined colour, an alpha
 *  of 0 to 100 with no leading zero (Tailwind draws nothing for `/05` or
 *  `/150`). */
export function colourForm(colours: string[]): RegExp {
  return new RegExp(
    `^(?:[a-z0-9/-]+:)*(?:${UTILITIES})-(?:${colours.join('|')})(?:/(?:100|[1-9]?\\d))?!?$`,
  );
}

/** Every failure in one file's text, each naming the file and line. */
export function checkText(file: string, text: string, form: RegExp): string[] {
  const errors: string[] = [];
  text.split('\n').forEach((line, i) => {
    for (const match of line.matchAll(TOKEN)) {
      const token = match[0];
      if (PALETTE_CLASS.test(token))
        errors.push(
          `${file}:${i + 1}: ${token} is a palette colour, which no theme changes`,
        );
      if (!GOVERNED.test(token)) continue;
      if (DECIMAL_TAIL.test(line.slice(match.index + token.length)))
        errors.push(
          `${file}:${i + 1}: ${token} is followed by a full stop and a digit, which no form reads`,
        );
      else if (!form.test(token))
        errors.push(`${file}:${i + 1}: ${token} names no theme colour`);
    }
    for (const [found] of line.matchAll(ARBITRARY))
      errors.push(
        `${file}:${i + 1}: ${found} is an arbitrary form of a theme colour; use its named class`,
      );
  });
  return errors;
}

/** Every `.ts` and `.tsx` file under `src/` but tests, relative to ROOT. */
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

const colours = themeColours(fs.readFileSync(path.join(ROOT, THEME), 'utf8'));
const form = colourForm(colours);

describe('every colour class names a theme colour', () => {
  it('reads the theme: the colours the Badge and the pages use are there', () => {
    // The population is not empty (SR16).
    for (const name of [
      'canvas',
      'surface-raised',
      'border',
      'text-muted',
      'accent-subtle',
      'danger-on-tint',
    ]) {
      expect(colours).toContain(name);
    }
  });

  it('every governed token under src/ names a defined colour', () => {
    const files = sourceFiles(SRC);
    expect(files).toContain(path.join(SRC, 'components', 'Badge.tsx'));
    const errors = files.flatMap((file) =>
      checkText(file, fs.readFileSync(path.join(ROOT, file), 'utf8'), form),
    );
    expect(errors).toEqual([]);
  });
});

describe('the form the colour check reads (SR57)', () => {
  const fixture = colourForm([
    'canvas',
    'surface',
    'surface-raised',
    'border',
    'text-muted',
    'accent',
    'danger-on-tint',
  ]);

  it.each([
    'bg-canvas/95',
    'bg-canvas/0',
    'bg-canvas/100',
    'hover:bg-surface-raised',
    'border-border',
    'md:text-text-muted!',
    'ring-accent/25',
    'group-hover/msg:text-danger-on-tint',
    'shadow-accent/20',
    'accent-accent',
    'ring-offset-canvas',
    'placeholder-text-muted',
    'border-s-accent',
  ])('accepts %s', (token) => {
    expect(checkText('fixture.tsx', `className="${token}"`, fixture)).toEqual(
      [],
    );
  });

  it.each([
    'bg-error/10',
    'text-text-tertiary',
    'border-border-default',
    'bg-surface-base/95',
    'hover:bg-surface-hover',
    'ring-offset-surface-base',
    'placeholder-text-tertiary',
    'accent-error',
    'border-s-border-default',
    'inset-ring-error',
    'drop-shadow-surface-base',
    'text-shadow-text-tertiary',
    'inset-shadow-error/20',
    'bg-surfaces',
    'bg-canvas/1000',
    'bg-canvas/05',
    'ring-accent/007',
    'bg-canvas/150',
    'ring-accent/999',
    'bg-canvas!!',
    '!bg-canvas',
    'hover:!bg-canvas',
  ])('fails %s, which names no theme colour', (token) => {
    expect(checkText('fixture.tsx', `className="${token}"`, fixture)).toEqual([
      `fixture.tsx:1: ${token} names no theme colour`,
    ]);
  });

  it('leaves alone a utility that names no colour family', () => {
    expect(
      checkText(
        'fixture.tsx',
        'className="border-s-2 text-sm bg-linear-to-b border-be-2"',
        fixture,
      ),
    ).toEqual([]);
  });

  it('reads a token a full stop ends in a comment as the token before it', () => {
    expect(
      checkText('fixture.tsx', '// drawn in text-text-muted.', fixture),
    ).toEqual([]);
  });

  it.each([
    ['className="bg-canvas/100.5"', 'bg-canvas/100'],
    ['className="hover:text-text-muted/50.5"', 'hover:text-text-muted/50'],
  ])('fails %s, a decimal alpha, naming the file and line', (line, token) => {
    expect(checkText('fixture.tsx', `x\n${line}`, fixture)).toEqual([
      `fixture.tsx:2: ${token} is followed by a full stop and a digit, which no form reads`,
    ]);
  });

  it('passes a governed token a full stop ends at the close of a sentence', () => {
    expect(
      checkText('fixture.tsx', '// drawn on bg-canvas/50. Then more.', fixture),
    ).toEqual([]);
  });

  it('reads definitions only inside the @theme block', () => {
    expect(
      themeColours(
        ':root {\n  --color-outside: red;\n}\n@theme {\n  --color-canvas: var(--canvas);\n}\n.x {\n  --color-after: blue;\n}',
      ),
    ).toEqual(['canvas']);
  });

  it('reads no definition inside a comment', () => {
    expect(
      themeColours(
        '@theme {\n  --color-canvas: var(--canvas);\n  /*\n  --color-border: var(--border);\n  */\n  /* --color-a: red; */ --color-b: blue;\n  --color-c: green; /* --color-d: red;\n  --color-e: red;\n  */\n}',
      ),
    ).toEqual(['canvas', 'b', 'c']);
  });

  it('reads nothing after a comment that never closes', () => {
    expect(
      themeColours('@theme {\n  --color-canvas: x;\n  /*\n  --color-f: y;\n}'),
    ).toEqual(['canvas']);
  });

  it('reads one definition per line from a theme', () => {
    expect(
      themeColours(
        '@theme {\n  --color-canvas: var(--canvas);\n  --colour-x: 1;\n  --color-a-b: red;\n}',
      ),
    ).toEqual(['canvas', 'a-b']);
  });
});

describe('the colours no theme line reaches are refused (R840)', () => {
  const check = (line: string) =>
    checkText('fixture.tsx', `x\n${line}`, colourForm(['accent', 'danger']));

  it.each([
    'bg-red-500',
    'hover:text-blue-400/80',
    'border-s-amber-50',
    'group-hover/msg:ring-pink-950!',
    'from-emerald-300',
  ])('refuses %s', (token) => {
    expect(check(`className="${token}"`)).toEqual([
      `fixture.tsx:2: ${token} is a palette colour, which no theme changes`,
    ]);
  });

  it.each([
    'bg-red',
    'bg-redder-500',
    'bg-red-5',
    'bg-red-5000',
    'bg-red-500-soft',
    'mood-red-500',
    'bg-black',
  ])('leaves %s out', (token) => {
    expect(check(`className="${token}"`)).toEqual([]);
  });

  it.each([
    ['text-(--accent)', '-(--accent)'],
    ['hover:bg-(--accent-hover)', '-(--accent-hover)'],
    ['text-(--danger,#dc2626)', '-(--danger,'],
    ['border-[var(--info)]', '[var(--info)'],
    ['text-[color:var(--success)]', '[color:var(--success)'],
  ])('refuses %s', (token, found) => {
    expect(check(`className="${token}"`)).toEqual([
      `fixture.tsx:2: ${found} is an arbitrary form of a theme colour; use its named class`,
    ]);
  });

  it.each([
    'bg-(--mood-calm)',
    "getComputedTokenColor('--accent')",
    'w-(--accented)',
    'bg-[url(--accent)]',
  ])('leaves %s out', (text) => {
    expect(check(text)).toEqual([]);
  });
});
