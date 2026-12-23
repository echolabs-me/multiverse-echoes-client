/**
 * What may stand on what, by R840's measurement (WCAG 2.1 contrast over
 * `tokens.css`, the lowest over canvas, surface and raised surface in both
 * themes, at least 4.5:1). The theme lines in `global.css` make `text-<c>`
 * and `text-<c>-on-tint` one colour, so the check reads both spellings as
 * text of that colour. This test holds the pairs to that table; it does not
 * measure them (`badge-contrast.test.ts` measures the Badge's).
 *
 * The check reads every `.ts` and `.tsx` file under `src/` but tests, line
 * by line, in SR57's form: it finds every governed token by a plain text
 * search (comments and strings included) and names each by one of the forms
 * below, matched whole, or fails naming the file and line. A token is a
 * longest run of `A-Z a-z 0-9 : / ! _ -`; it is governed when `bg-` or
 * `text-` followed by one of the five colours, or `text-text-`, `text-canvas`
 * or `text-white`, starts it or follows a `:` or a `!`. A full stop ends a token, but a governed token
 * followed at once by a full stop and a digit (`bg-warning/15.5`, a decimal
 * alpha Tailwind reads whole) fails, naming the file and line (R821.2).
 * The website's spelling of a neutral or canvas text, `text-(--text-muted)`,
 * is read as its named class; any other arbitrary spelling of one
 * (`text-[var(--text-muted)]`, `text-(color:--text-muted)`) fails.
 * Then, per line, whatever variant (`hover:`) each token carries:
 *   F1: text of one of the five colours carries no alpha.
 *   F2: text stands on no tint `allowed` refuses it, its own colour's or
 *       another's, neutral text included.
 *   F3: a solid fill of accent, success, warning or info in its base colour
 *       holds no `text-canvas` and no `text-white`; a solid on-tint fill
 *       holds no text colour but `text-canvas`.
 * A line split from its tint (text set on a child element) is not read by
 * the per-line rules; `NESTED` lists the places R840 measured, each found
 * whole or the test fails.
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
  onTintFill: new RegExp(`^${PREFIX}bg-${C}-on-tint!?$`),
  hoverFill: new RegExp(`^${PREFIX}bg-accent-hover!?$`),
  colourText: new RegExp(`^${PREFIX}text-${C}(?:-on-tint)?!?$`),
  colourTextAlpha: new RegExp(`^${PREFIX}text-${C}(?:-on-tint)?/\\d+!?$`),
  primaryText: new RegExp(`^${PREFIX}text-(?:text-primary|accent-hover)!?$`),
  secondaryText: new RegExp(`^${PREFIX}text-text-secondary!?$`),
  mutedText: new RegExp(`^${PREFIX}text-text-muted!?$`),
  inkText: new RegExp(`^${PREFIX}text-(?:canvas|white)(?:/\\d+)?!?$`),
} as const;
type Kind = keyof typeof FORMS;
/** The kinds that are text, each measured on the tints. */
const TEXT: readonly Kind[] = [
  'colourText',
  'primaryText',
  'secondaryText',
  'mutedText',
];

/** A token: a longest run of the characters a Tailwind class may hold. */
const TOKEN = /[A-Za-z0-9:/!_-]+/g;
/** A token the check governs. */
const GOVERNED = new RegExp(
  `(?:^|[:!])(?:(?:bg|text)-(?:${COLOURS.join('|')})|text-text-|text-canvas|text-white)`,
);
/** The website files' spelling of a neutral or canvas token, a fallback
 *  included: `-(--text-muted)` is read as `-text-muted`. */
const ARBITRARY_NEUTRAL = /-\(--((?:text-|canvas)[a-z-]*)(?:,[^)]*)?\)/g;
/** Every other arbitrary spelling of one as text: after `text-`, or in a
 *  `[color:…]` property. No rule below would read it. */
const OTHER_ARBITRARY =
  /(?:text-(?:\[[^\s'"`\]]*|\((?!--(?:text-|canvas))[^\s'"`)]*)|(?<![a-z-])\[color:[^\s'"`\]]*)--(?:color-)?(?:text-(?:primary|secondary|muted)|canvas)(?![a-z-])/g;
const named = (text: string) => text.replace(ARBITRARY_NEUTRAL, '-$1');
/** What follows a token that a decimal alpha would continue (R821.2). */
const DECIMAL_TAIL = /^\.[0-9]/;

interface Token {
  token: string;
  kind: Kind;
  colour: Colour;
  alpha: number;
}

/** Names one governed token, or returns null when no form matches it. */
export function nameToken(token: string): Token | null {
  for (const kind of Object.keys(FORMS) as Kind[]) {
    const m = FORMS[kind].exec(token);
    if (!m) continue;
    return {
      token,
      kind,
      colour: (m.groups?.colour ?? 'accent') as Colour,
      alpha: Number(m.groups?.alpha ?? 0),
    };
  }
  return null;
}

/** Whether R840's table lets `text` stand on `tint`. */
export function allowed(text: Token, tint: Token): boolean {
  if (text.kind === 'primaryText' || tint.kind === 'subtle') return true;
  if (text.kind === 'mutedText') return false;
  if (text.kind === 'secondaryText')
    return (
      tint.alpha <=
      (tint.colour === 'warning' || tint.colour === 'danger' ? 5 : 10)
    );
  if (text.colour === 'accent') return false;
  return tint.alpha <= (text.colour === tint.colour ? 15 : 10);
}

/** Every failure in one file's text, each naming the file and line. */
export function checkText(file: string, text: string): string[] {
  const errors: string[] = [];
  text.split('\n').forEach((written, i) => {
    const line = named(written);
    const at = `${file}:${i + 1}`;
    const tokens: Token[] = [];
    for (const [found] of written.matchAll(OTHER_ARBITRARY))
      errors.push(`${at}: ${found} is a spelling no rule reads`);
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
      tokens.push(t);
    }
    const of = (...kinds: Kind[]) =>
      tokens.filter((t) => kinds.includes(t.kind));
    for (const t of of('colourTextAlpha'))
      errors.push(`${at}: F1: ${t.token} carries an alpha`);
    for (const tint of of('tint', 'subtle'))
      for (const t of of(...TEXT))
        if (!allowed(t, tint))
          errors.push(`${at}: F2: ${t.token} may not stand on ${tint.token}`);
    for (const fill of of('fill'))
      for (const t of of('inkText'))
        if (fill.colour !== 'danger')
          errors.push(
            `${at}: F3: ${t.token} on ${fill.token}; use bg-${fill.colour}-on-tint text-canvas`,
          );
    for (const fill of of('onTintFill'))
      for (const t of of(...TEXT, 'inkText'))
        if (!/^(?:.*:)?text-canvas!?$/.test(t.token))
          errors.push(
            `${at}: F3: ${t.token} on ${fill.token}, which holds text-canvas alone`,
          );
  });
  return errors;
}

/**
 * Text set on a child of a tinted element, which no line's rule reads
 * (R840.4). Each is held by the two class strings its file has now: the
 * tinted element's, then the first of the child's after it. Where `ends` is
 * given, every governed text from the tinted string to the first `ends` after
 * it is held too.
 */
const NESTED: {
  file: string;
  tinted: string;
  child: string;
  ends?: string;
}[] = [
  {
    file: 'pages/OnboardingProfilePage.tsx',
    tinted: 'border-accent/30 bg-accent/5 p-4',
    child: 'mbs-1 text-end text-xs text-text-secondary',
  },
  {
    file: 'pages/CommunityPage.tsx',
    tinted: 'border-accent/30 bg-accent/5 p-3',
    child: 'mbs-1.5 text-xs text-text-secondary',
  },
  {
    file: 'pages/ContactPage.tsx',
    tinted: 'border-accent/30 bg-accent/5 p-6 text-center',
    child: 'leading-relaxed text-(--text-secondary)',
    ends: ') : (',
  },
  {
    file: 'pages/EchoCreationPage.tsx',
    tinted: 'border-accent/30 bg-accent/5 px-3 py-2.5',
    child: 'bg-transparent text-text-secondary',
  },
  {
    file: 'pages/EchoCreationPage.tsx',
    tinted: 'border-accent bg-accent/10! ring-2 ring-accent/25',
    child: 'text-xs text-text-secondary',
  },
  {
    file: 'pages/EchoCreationPage.tsx',
    tinted: 'mbe-4 rounded-lg bg-danger/10 px-4 py-3 text-danger-on-tint',
    child: 'text-sm text-text-primary',
  },
  {
    file: 'pages/SettingsPage.tsx',
    tinted:
      'mbe-3 rounded-md border border-danger/30 bg-danger/10 p-3 text-danger-on-tint',
    child: 'mbs-1 text-xs text-text-primary',
  },
  {
    file: 'pages/SettingsPage.tsx',
    tinted: 'border-warning/30 bg-warning/10 px-3 py-2 text-warning-on-tint',
    child: 'text-[11px] text-text-primary',
  },
  {
    file: 'components/Toast.tsx',
    tinted: 'bg-warning/10',
    child: 'text-text-primary underline underline-offset-2',
  },
  {
    file: 'components/Toast.tsx',
    tinted: 'bg-warning/10',
    child: 'transition-color-opacity shrink-0 text-text-primary',
  },
];

/** Every failure of one nested place, given its file's text. */
export function checkNested(
  { file, tinted, child, ends }: (typeof NESTED)[number],
  text: string,
): string[] {
  const outer = text.indexOf(tinted);
  if (outer < 0 || text.indexOf(tinted, outer + 1) >= 0)
    return [`${file}: ${tinted} is not there once`];
  if (text.indexOf(child, outer) < 0)
    return [`${file}: ${child} is not after ${tinted}`];
  const end = ends === undefined ? -1 : text.indexOf(ends, outer);
  if (ends !== undefined && end < 0)
    return [`${file}: ${ends} is not after ${tinted}`];
  const tokensOf = (classes: string) =>
    [...named(classes).matchAll(TOKEN)].flatMap(([token]) =>
      GOVERNED.test(token) ? [nameToken(token)] : [],
    );
  const tints = tokensOf(tinted).filter(
    (t) => t?.kind === 'tint' || t?.kind === 'subtle',
  );
  const held = ends === undefined ? child : text.slice(outer, end);
  const texts = tokensOf(held).filter((t) => t && TEXT.includes(t.kind));
  if (tints.length === 0 || texts.length === 0)
    return [`${file}: ${tinted} holds no tint, or ${child} no text`];
  return tints.flatMap((tint) =>
    texts.flatMap((t) =>
      allowed(t!, tint!)
        ? []
        : [`${file}: F2: ${t!.token} may not stand on ${tint!.token}`],
    ),
  );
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

describe('text on a tint stands where it passes contrast (R840)', () => {
  it('every governed token under src/ is named, and F1 to F3 hold', () => {
    const files = sourceFiles(SRC);
    // The population is not empty: the Badge's table is read, and it holds
    // a tint and a text of every colour (SR16).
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

  it.each(NESTED)('$child in $tinted ($file)', (place) => {
    const text = fs.readFileSync(path.join(ROOT, SRC, place.file), 'utf8');
    expect(checkNested(place, text)).toEqual([]);
  });
});

describe('text that passes contrast is not dimmed under it (R840)', () => {
  // A disabled control is exempt (WCAG 1.4.3), so its form alone is left out.
  const DIMMED = /(?<![A-Za-z0-9-])(?<!disabled:)opacity-[^\s'"`]+/g;
  it.each([
    'components/EchoConversationPanel.tsx',
    'components/OracleSidebar.tsx',
    'components/website/PricingSection.tsx',
    'pages/EchoConversationPage.tsx',
    'pages/EchoCreationPage.tsx',
  ])('%s has no opacity class but a disabled one', (file) => {
    const text = fs.readFileSync(path.join(ROOT, SRC, file), 'utf8');
    expect(text.match(DIMMED)).toBeNull();
  });

  it('reads a bare, a hover and an arbitrary opacity, and no disabled one', () => {
    expect(
      'opacity-60 hover:opacity-85 opacity-[0.6] md:opacity-(--x) disabled:opacity-40 transition-opacity me-opacity-60'.match(
        DIMMED,
      ),
    ).toEqual(['opacity-60', 'opacity-85', 'opacity-[0.6]', 'opacity-(--x)']);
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
    ['bg-accent-on-tint', 'onTintFill'],
    ['hover:bg-accent-hover', 'hoverFill'],
    ['text-danger', 'colourText'],
    ['md:text-success!', 'colourText'],
    ['text-info-on-tint', 'colourText'],
    ['hover:text-accent-on-tint', 'colourText'],
    ['text-accent/70', 'colourTextAlpha'],
    ['text-info-on-tint/80', 'colourTextAlpha'],
    ['text-accent-hover', 'primaryText'],
    ['text-text-primary!', 'primaryText'],
    ['hover:text-text-secondary', 'secondaryText'],
    ['text-text-muted', 'mutedText'],
    ['text-canvas', 'inkText'],
    ['text-white/90', 'inkText'],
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
    'bg-accent-on-tint/50',
    'text-text-muted/50',
    'text-text-mutedly',
    'text-canvass',
    'text-whiter',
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
    ).toEqual(['fixture.tsx:1: F2: text-accent may not stand on bg-accent/10']);
  });

  it.each([
    ['className="bg-warning/15.5"', 'bg-warning/15'],
    ['className="hover:bg-accent/10.5"', 'hover:bg-accent/10'],
  ])('fails %s, a decimal alpha, naming the file and line', (line, token) => {
    expect(checkText('fixture.tsx', `x\n${line}`)).toEqual([
      `fixture.tsx:2: ${token} is followed by a full stop and a digit, which no form reads`,
    ]);
  });

  it("fails a governed token with Tailwind's leading !", () => {
    expect(checkText('fixture.tsx', 'className="hover:!bg-accent/10"')).toEqual(
      ['fixture.tsx:1: hover:!bg-accent/10 matches no form'],
    );
  });

  it.each([
    ['text-[var(--text-muted)]', 'text-[var(--text-muted'],
    ['hover:text-[color:var(--canvas)]', 'text-[color:var(--canvas'],
    ['text-(color:--text-muted)', 'text-(color:--text-muted'],
    ['text-(--color-text-muted)', 'text-(--color-text-muted'],
    ['text-[var(--color-text-muted)]', 'text-[var(--color-text-muted'],
    ['[color:var(--text-muted)]', '[color:var(--text-muted'],
  ])('fails %s, a spelling no rule reads', (classes, found) => {
    expect(checkText('fixture.tsx', `className="${classes}"`)).toEqual([
      `fixture.tsx:1: ${found} is a spelling no rule reads`,
    ]);
  });

  it('leaves out an arbitrary form that is not text', () => {
    expect(
      checkText(
        'fixture.tsx',
        'className="bg-[var(--canvas)] [background:var(--canvas)] bg-[color:var(--canvas)] text-[length:var(--text-sm)] text-(length:--text-xs) border-[var(--text-muted)] ring-offset-[var(--canvas)] shadow-[0_0_2px_var(--canvas)]" rgb(var(--canvas))',
      ),
    ).toEqual([]);
  });

  it('leaves out tokens it does not govern', () => {
    expect(
      checkText(
        'fixture.tsx',
        'className="border-accent/30 ring-accent/25 accent-accent text-sm bg-surface"',
      ),
    ).toEqual([]);
  });

  it.each([
    'bg-success/15 text-success-on-tint',
    'bg-success/15 text-success',
    'bg-warning/10 text-danger',
    'bg-accent/10 text-info-on-tint',
    'bg-accent-subtle text-accent hover:bg-accent-subtle',
    'bg-accent-subtle text-warning text-text-secondary text-text-muted',
    'bg-info/10 text-text-secondary',
    'bg-danger/5 text-text-secondary',
    'bg-danger/30 text-text-primary',
    'bg-accent/10 text-accent-hover',
    'bg-accent text-text-primary',
    'bg-danger text-canvas',
    'bg-accent-on-tint text-canvas hover:bg-accent-hover',
    'text-danger-on-tint',
  ])('passes %s', (classes) => {
    expect(checkText('fixture.tsx', `className="${classes}"`)).toEqual([]);
  });

  it.each([
    ['text-accent/85', 'F1: text-accent/85 carries an alpha'],
    [
      'hover:text-danger-on-tint/80',
      'F1: hover:text-danger-on-tint/80 carries an alpha',
    ],
    [
      'bg-success/20 text-success',
      'F2: text-success may not stand on bg-success/20',
    ],
    [
      'bg-success/15 text-info-on-tint',
      'F2: text-info-on-tint may not stand on bg-success/15',
    ],
    [
      'hover:bg-accent/5 hover:text-accent',
      'F2: hover:text-accent may not stand on hover:bg-accent/5',
    ],
    [
      'bg-warning/5 text-accent-on-tint',
      'F2: text-accent-on-tint may not stand on bg-warning/5',
    ],
    [
      'bg-success/15 text-text-secondary',
      'F2: text-text-secondary may not stand on bg-success/15',
    ],
    [
      'bg-warning/10 text-text-secondary',
      'F2: text-text-secondary may not stand on bg-warning/10',
    ],
    [
      'bg-danger/10 text-text-secondary',
      'F2: text-text-secondary may not stand on bg-danger/10',
    ],
    [
      'bg-accent/5 text-text-muted',
      'F2: text-text-muted may not stand on bg-accent/5',
    ],
    [
      'bg-accent/10 text-(--text-muted)',
      'F2: text-text-muted may not stand on bg-accent/10',
    ],
    [
      'bg-warning/10 hover:text-(--text-secondary,#9ba8b4)',
      'F2: hover:text-text-secondary may not stand on bg-warning/10',
    ],
    ['text-(--text-mutedly)', 'text-text-mutedly matches no form'],
    [
      'bg-accent text-(--canvas)',
      'F3: text-canvas on bg-accent; use bg-accent-on-tint text-canvas',
    ],
    [
      'bg-accent text-canvas',
      'F3: text-canvas on bg-accent; use bg-accent-on-tint text-canvas',
    ],
    [
      'bg-success/90 text-white',
      'F3: text-white on bg-success/90; use bg-success-on-tint text-canvas',
    ],
    [
      'bg-accent-on-tint text-white',
      'F3: text-white on bg-accent-on-tint, which holds text-canvas alone',
    ],
    [
      'bg-info-on-tint text-text-primary',
      'F3: text-text-primary on bg-info-on-tint, which holds text-canvas alone',
    ],
  ])('fails %s', (classes, error) => {
    expect(checkText('fixture.tsx', `x\nclassName="${classes}"`)).toEqual([
      `fixture.tsx:2: ${error}`,
    ]);
  });

  it('fails a nested place that breaks the table, or that moved or was renamed', () => {
    const place = {
      file: 'fixture.tsx',
      tinted: 'p-3 bg-danger/10',
      child: 'text-text-secondary',
    };
    const source =
      '<div className="p-3 bg-danger/10"><p className="text-text-secondary">';
    expect(checkNested(place, source)).toEqual([
      'fixture.tsx: F2: text-text-secondary may not stand on bg-danger/10',
    ]);
    expect(checkNested(place, source + source)).toEqual([
      'fixture.tsx: p-3 bg-danger/10 is not there once',
    ]);
    expect(checkNested(place, '')).toEqual([
      'fixture.tsx: p-3 bg-danger/10 is not there once',
    ]);
    expect(checkNested(place, '<div className="p-3 bg-danger/10">')).toEqual([
      'fixture.tsx: text-text-secondary is not after p-3 bg-danger/10',
    ]);
    const bounded = { ...place, child: 'text-text-primary', ends: '</div>' };
    const open =
      '<div className="p-3 bg-danger/10"><p className="text-text-primary">';
    expect(
      checkNested(bounded, `${open}</div><i className="text-text-muted">`),
    ).toEqual([]);
    expect(
      checkNested(bounded, `${open}<i className="text-(--text-muted)"></div>`),
    ).toEqual([
      'fixture.tsx: F2: text-text-muted may not stand on bg-danger/10',
    ]);
    expect(checkNested(bounded, open)).toEqual([
      'fixture.tsx: </div> is not after p-3 bg-danger/10',
    ]);
    expect(
      checkNested(
        { ...place, tinted: 'p-3' },
        '<i className="p-3 text-text-secondary">',
      ),
    ).toEqual([
      'fixture.tsx: p-3 holds no tint, or text-text-secondary no text',
    ]);
  });
});
