/**
 * Text of a colour on a tint of that colour takes the measured on-tint pair
 * the Badge uses (R813): `bg-<c>/<n>` with n at most 15 and
 * `text-<c>-on-tint` for success, warning, danger and info, and
 * `bg-accent-subtle` with `text-accent-on-tint` for accent.
 * `badge-contrast.test.ts` measures the Badge's pairs (`/15` and
 * `bg-accent-subtle`) at least 4.5:1 over every surface in both themes;
 * the lower tints this check allows and the on-tint text on a bare surface
 * rest on R813's measurement, which no test here repeats.
 *
 * The check reads every `.ts` and `.tsx` file under `src/` but tests, line
 * by line, in SR57's form: it finds every governed token by a plain text
 * search (comments and strings included) and names each by one of the forms
 * below, matched whole, or fails naming the file and line. A token is a
 * longest run of `A-Z a-z 0-9 : / ! _ -`; it is governed when `bg-` or
 * `text-` followed by one of the five colours starts it or follows a `:` or
 * a `!`. A full stop ends a token, but a governed token followed at once by
 * a full stop and a digit (`bg-warning/15.5`, a decimal alpha Tailwind
 * reads whole) fails, naming the file and line (R821.2). Then, per line:
 *   F1: a line holding a tint of a colour holds no base text of that colour.
 *   F2: a line holding an on-tint text of a colour holds a tint of that
 *       colour that the pair allows, and no other tint of that colour.
 * F1 and F2 do not read fills or the accent's hover shades. A line split
 * from its tint (text set on a child element) is not checked here; R813.2
 * recorded each such line and put the pair on the tint's own line.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const SRC = 'src';

const COLOURS = ['success', 'warning', 'danger', 'info', 'accent'] as const;
type Colour = (typeof COLOURS)[number];
const C = `(?<colour>${COLOURS.join('|')})`;
/** Variant prefixes (`hover:`, `md:`, `group-hover/msg:`), any number. */
const PREFIX = '(?:[a-z0-9/-]+:)*';

// ── Forms (SR57) ─────────────────────────────────────────────────────
const FORMS = {
  tint: new RegExp(`^${PREFIX}bg-${C}/(?<alpha>5|10|15|20|25|30)!?$`),
  subtle: new RegExp(`^${PREFIX}bg-accent-subtle!?$`),
  fill: new RegExp(`^${PREFIX}bg-${C}(?:/(?:50|60|70|80|90))?!?$`),
  base: new RegExp(`^${PREFIX}text-${C}(?:/\\d+)?!?$`),
  onTint: new RegExp(`^${PREFIX}text-${C}-on-tint!?$`),
  hover: new RegExp(`^${PREFIX}(?:bg|text)-accent-hover!?$`),
} as const;
type Kind = keyof typeof FORMS;

/** A token: a longest run of the characters a Tailwind class may hold. */
const TOKEN = /[A-Za-z0-9:/!_-]+/g;
/** A token the check governs. */
const GOVERNED = new RegExp(`(?:^|[:!])(?:bg|text)-(?:${COLOURS.join('|')})`);
/** What follows a token that a decimal alpha would continue (R821.2). */
const DECIMAL_TAIL = /^\.[0-9]/;
/** The largest tint alpha the pair allows for the four colours. */
const PAIR_ALPHA_MAX = 15;

interface Token {
  token: string;
  kind: Kind;
  colour: Colour;
  allowed: boolean;
}

/** Names one governed token, or returns null when no form matches it. */
export function nameToken(token: string): Token | null {
  for (const kind of Object.keys(FORMS) as Kind[]) {
    const m = FORMS[kind].exec(token);
    if (!m) continue;
    const colour = (m.groups?.colour ?? 'accent') as Colour;
    const allowed =
      kind === 'subtle' ||
      (kind === 'tint' &&
        colour !== 'accent' &&
        Number(m.groups?.alpha) <= PAIR_ALPHA_MAX);
    return { token, kind, colour, allowed };
  }
  return null;
}

/** Every failure in one file's text, each naming the file and line. */
export function checkText(file: string, text: string): string[] {
  const errors: string[] = [];
  text.split('\n').forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    const named: Token[] = [];
    for (const match of line.matchAll(TOKEN)) {
      const token = match[0];
      if (!GOVERNED.test(token)) continue;
      const after = line.slice(match.index + token.length);
      if (DECIMAL_TAIL.test(after)) {
        errors.push(
          `${at}: ${token} is followed by a full stop and a digit, which no form reads`,
        );
        continue;
      }
      const t = nameToken(token);
      if (t === null) {
        errors.push(`${at}: ${token} matches no form`);
        continue;
      }
      named.push(t);
    }
    for (const colour of COLOURS) {
      const tints = named.filter(
        (t) =>
          t.colour === colour && (t.kind === 'tint' || t.kind === 'subtle'),
      );
      const has = (kind: Kind) =>
        named.some((t) => t.colour === colour && t.kind === kind);
      if (tints.length > 0 && has('base'))
        errors.push(
          `${at}: F1: base text-${colour} on a tint of ${colour} (${tints.map((t) => t.token).join(' ')}); use the on-tint pair`,
        );
      if (
        has('onTint') &&
        (tints.length === 0 || tints.some((t) => !t.allowed))
      )
        errors.push(
          `${at}: F2: text-${colour}-on-tint needs a tint of ${colour} the pair allows and no other (${tints.map((t) => t.token).join(' ') || 'none'})`,
        );
    }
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

describe('text on a tint takes the on-tint pair (R813)', () => {
  it('every governed token under src/ is named, and F1 and F2 hold', () => {
    const files = sourceFiles(SRC);
    // The population is not empty: the Badge's table is read, and it holds
    // a tint and an on-tint text of every colour (SR16).
    expect(files).toContain(path.join(SRC, 'components', 'Badge.tsx'));
    const badge = fs.readFileSync(
      path.join(ROOT, SRC, 'components', 'Badge.tsx'),
      'utf8',
    );
    for (const colour of COLOURS) {
      expect(badge).toMatch(new RegExp(`text-${colour}-on-tint`));
    }
    const errors = files.flatMap((file) =>
      checkText(file, fs.readFileSync(path.join(ROOT, file), 'utf8')),
    );
    expect(errors).toEqual([]);
  });
});

describe('the forms the tint check reads (SR57)', () => {
  it.each([
    ['bg-success/5', 'tint'],
    ['bg-warning/30', 'tint'],
    ['hover:bg-accent/10', 'tint'],
    ['bg-danger/15!', 'tint'],
    ['bg-accent-subtle', 'subtle'],
    ['group-hover/msg:bg-accent-subtle!', 'subtle'],
    ['bg-info', 'fill'],
    ['bg-accent/90', 'fill'],
    ['text-danger', 'base'],
    ['text-accent/70', 'base'],
    ['md:text-success!', 'base'],
    ['text-info-on-tint', 'onTint'],
    ['hover:text-accent-on-tint', 'onTint'],
    ['hover:bg-accent-hover', 'hover'],
    ['text-accent-hover', 'hover'],
  ])('names %s as %s', (token, kind) => {
    expect(nameToken(token)?.kind).toBe(kind);
  });

  it.each([
    'bg-accent/12',
    'text-accent-on-tints',
    'bg-successs/10',
    'hover:bg-accent-hovered',
    'bg-accent/10!!',
    'bg-danger/40',
    'text-warning-on',
    'bg-accent-subtlety',
    'bg-accent-subtle/50',
  ])('fails %s, which no form matches', (token) => {
    expect(checkText('fixture.tsx', `className="${token}"`)).toEqual([
      `fixture.tsx:1: ${token} matches no form`,
    ]);
  });

  it('reads a token a full stop ends in a comment as the token before it', () => {
    expect(checkText('fixture.tsx', '// the label is text-accent.')).toEqual(
      [],
    );
    expect(
      checkText('fixture.tsx', '// bg-accent/10 holds text-accent.'),
    ).toEqual([
      'fixture.tsx:1: F1: base text-accent on a tint of accent (bg-accent/10); use the on-tint pair',
    ]);
  });

  it.each([
    ['className="bg-warning/15.5"', 'bg-warning/15'],
    ['className="hover:bg-accent/10.5"', 'hover:bg-accent/10'],
  ])('fails %s, a decimal alpha, naming the file and line', (line, token) => {
    expect(checkText('fixture.tsx', `x\n${line}`)).toEqual([
      `fixture.tsx:2: ${token} is followed by a full stop and a digit, which no form reads`,
    ]);
  });

  it('passes a governed token a full stop ends at the close of a sentence', () => {
    expect(
      checkText('fixture.tsx', '// the banner tints with bg-warning/15.'),
    ).toEqual([]);
    expect(
      checkText('fixture.tsx', '// bg-warning/15. Then text-warning-on-tint.'),
    ).toEqual([]);
  });

  it("fails a governed token with Tailwind's leading !", () => {
    expect(checkText('fixture.tsx', 'className="hover:!bg-accent/10"')).toEqual(
      ['fixture.tsx:1: hover:!bg-accent/10 matches no form'],
    );
    expect(checkText('fixture.tsx', 'className="!text-danger"')).toEqual([
      'fixture.tsx:1: !text-danger matches no form',
    ]);
  });

  it('leaves out tokens it does not govern', () => {
    expect(
      checkText(
        'fixture.tsx',
        'className="border-accent/30 ring-accent/25 accent-accent text-text-primary bg-surface"',
      ),
    ).toEqual([]);
  });

  it('passes each pair, a fill with its text and a base text with no tint', () => {
    expect(
      checkText(
        'fixture.tsx',
        [
          'className="bg-success/15 text-success-on-tint"',
          'className="bg-accent-subtle text-accent-on-tint hover:bg-accent-subtle"',
          'className="text-accent-on-tint hover:bg-accent-subtle"',
          'className="bg-accent text-canvas hover:bg-accent-hover"',
          'className="text-accent hover:text-accent-hover"',
          'className="bg-danger/10 text-text-primary"',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('fails a line breaking F1', () => {
    expect(
      checkText('fixture.tsx', 'x\nclassName="bg-warning/10 text-warning"'),
    ).toEqual([
      'fixture.tsx:2: F1: base text-warning on a tint of warning (bg-warning/10); use the on-tint pair',
    ]);
  });

  it('fails a line breaking F1 under a variant prefix', () => {
    expect(
      checkText(
        'fixture.tsx',
        'className="hover:bg-accent/5 hover:text-accent"',
      ),
    ).toEqual([
      'fixture.tsx:1: F1: base text-accent on a tint of accent (hover:bg-accent/5); use the on-tint pair',
    ]);
  });

  it.each([
    [
      'a tint past the pair',
      'className="bg-success/20 text-success-on-tint"',
      'fixture.tsx:1: F2: text-success-on-tint needs a tint of success the pair allows and no other (bg-success/20)',
    ],
    [
      'an accent tint that is not accent-subtle',
      'className="bg-accent/5 text-accent-on-tint"',
      'fixture.tsx:1: F2: text-accent-on-tint needs a tint of accent the pair allows and no other (bg-accent/5)',
    ],
    [
      'an allowed tint beside one past the pair',
      'className="bg-info/10 text-info-on-tint hover:bg-info/25"',
      'fixture.tsx:1: F2: text-info-on-tint needs a tint of info the pair allows and no other (bg-info/10 hover:bg-info/25)',
    ],
    [
      'no tint',
      'className="text-danger-on-tint"',
      'fixture.tsx:1: F2: text-danger-on-tint needs a tint of danger the pair allows and no other (none)',
    ],
  ])('fails a line breaking F2: %s', (_label, line, error) => {
    expect(checkText('fixture.tsx', line)).toEqual([error]);
  });
});
