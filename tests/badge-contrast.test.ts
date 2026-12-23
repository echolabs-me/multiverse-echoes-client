/**
 * Every Badge variant's text measures at least 4.5:1 (WCAG 2.1 AA) on its
 * own background over every surface a Badge sits on, in both themes (R783).
 *
 * The colours are read from `src/styles/tokens.css` and each variant's
 * classes from `Badge.tsx`'s own table, each in SR57's form: every line the
 * test governs is found by a plain text search and must match one named
 * regular expression whole, or the test fails naming the file and line.
 * The Tailwind mapping in `src/styles/global.css` is read the same way, so a
 * class with no `--color-<name>` entry fails too.
 *
 * It measures one more pair the same way: an onboarding avatar's number, in
 * `--canvas`, on each fill `OnboardingProfilePage.tsx` names (R840).
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const TOKENS = 'src/styles/tokens.css';
const GLOBAL = 'src/styles/global.css';
const BADGE = 'src/components/Badge.tsx';

const AA = 4.5;
const SURFACES = ['canvas', 'surface', 'surface-raised'] as const;
type Theme = 'dark' | 'light';
const THEMES: Theme[] = ['dark', 'light'];

// ── Forms (SR57) ─────────────────────────────────────────────────────
/** A theme block's opening line, matched whole. */
const DARK_OPEN = /^:root \{$/;
const LIGHT_OPEN = /^\[data-theme='light'\] \{$/;
const BLOCK_CLOSE = /^\}$/;
/** The lines that may stand between a block's opening and what comes before
 *  it: blank, or a whole one-line comment. Neither ends a selector list. */
const SEPARATORS = [/^$/, /^\/\* [^*]*(?:\*(?!\/)[^*]*)* \*\/$/];
/** The one form a comment takes inside a block: a whole line, indented two
 *  spaces, opened and closed on it. A comment spanning lines is refused, so
 *  no declaration inside one is read as written. */
const BLOCK_COMMENT = /^ {2}\/\* [^*]*(?:\*(?!\/)[^*]*)* \*\/$/;
/** Any declaration a block may hold, measured or not: one whole line, its
 *  value free of a semicolon, a brace, a bracket, a backslash, a double
 *  quote and a control character (CSS reads a form feed or a carriage
 *  return as a line break), any single-quoted string closed on the line and
 *  any parenthesis closed on it with no parenthesis inside. A line that does
 *  not end its declaration, or leaves a bracket open, would carry the next
 *  lines into its value. */
const BODY_DECLARATION =
  /^ {2}--[a-z][a-z0-9-]*: (?:[^;'"\\{}()[\]\p{Cc}]|'[^'"\\{}\p{Cc}]*'|\((?:[^;'"\\{}()[\]\p{Cc}]|'[^'"\\{}\p{Cc}]*')*\))+;$/u;
/** global.css's Tailwind theme block, which holds every colour mapping. */
const THEME_OPEN = /^@theme \{$/;
/** A colour token's declaration: a six-digit lower-case hex or one var(). */
const DECLARATION =
  /^ {2}--(?<name>[a-z][a-z0-9-]*): (?:(?<hex>#[0-9a-f]{6})|var\(--(?<ref>[a-z][a-z0-9-]*)\));$/;
/** The table's opening line in Badge.tsx. */
const TABLE_OPEN = /^const variantClasses: Record<BadgeVariant, string> = \{$/;
const TABLE_CLOSE = /^\};$/;
/** The span's className line, the table's one use, matched whole: the
 *  layout classes, which set no colour or opacity, then the variant's
 *  classes, and nothing a caller passes (R813.4). */
const LAYOUT_CLASSES = [
  'inline-flex',
  'items-center',
  'rounded-full',
  'px-2',
  'py-0.5',
  'text-xs',
  'font-medium',
];
const TABLE_USE = new RegExp(
  `^ {6}className=\\{\`${LAYOUT_CLASSES.join(' ').replace(/\./g, '\\.')} \\$\\{variantClasses\\[variant\\]\\}\`\\}$`,
);
/** A utility a stylesheet defines, matched whole: a static name only. A
 *  functional utility (`@utility text-* {`) could set any Badge's colour
 *  without naming its class. */
const UTILITY = /^@utility [a-z][a-z0-9-]* \{$/;
/** One entry of the table: a background, an optional alpha (0 to 100, no
 *  leading zero), a text colour. */
const ENTRY =
  /^ {2}(?<variant>[a-z]+): '(?<classes>bg-(?<bg>[a-z][a-z-]*)(?:\/(?<alpha>100|[1-9]?[0-9]))? text-(?<text>[a-z][a-z-]*))',$/;
/** global.css's two imports, each matched whole: Tailwind itself with no
 *  prefix, layer or condition, and tokens.css with none. */
const IMPORTS = [/^@import 'tailwindcss';$/, /^@import '\.\/tokens\.css';$/];
/** At-rules that hand Tailwind what this test does not read: a
 *  configuration, a plugin, or another stylesheet by reference. */
const UNREAD_AT_RULES = ['@config', '@plugin', '@reference'];
/** The theme keys Tailwind reads before `--color-<name>` for a Badge's
 *  background (`bg-<name>`) and for its tint's alpha (`/15`): refused. */
const PRECEDING_KEYS = ['--background-color-', '--opacity-'];
/** The key Tailwind reads before `--color-<name>` for `text-<name>`. It
 *  stands on R840.1's six lines alone, each inside the @theme block. */
const TEXT_KEY = '--text-color-';
const TEXT_MAPPING =
  /^ {2}--text-color-(?<name>accent|success|warning|danger|info|accent-hover): var\(--(?<ref>[a-z][a-z0-9-]*)\);$/;
/** A Tailwind colour mapping in global.css's @theme block. */
const MAPPING =
  /^ {2}--color-(?<name>[a-z][a-z0-9-]*): var\(--(?<ref>[a-z][a-z0-9-]*)\);$/;

export class FormError extends Error {}

function lines(text: string): string[] {
  return text.split('\n');
}

function where(file: string, index: number): string {
  return `${file}:${index + 1}`;
}

/** The index of the last line before `index` that is not a separator, or
 *  -1 when only separators stand before it. */
function significantBefore(all: string[], index: number): number {
  let before = index - 1;
  while (before >= 0 && SEPARATORS.some((form) => form.test(all[before])))
    before -= 1;
  return before;
}

function blockRange(
  file: string,
  all: string[],
  open: RegExp,
  label: string,
): [number, number] {
  const starts = all.flatMap((l, i) => (open.test(l) ? [i] : []));
  if (starts.length !== 1) {
    throw new FormError(
      `${file}: expected one ${label} block opening line, found ${starts.length}`,
    );
  }
  const start = starts[0];
  // A selector list may span lines, and blank lines and comments do not end
  // one, so past any separators the line before an opening must be a block's
  // close (or there is none: the opening begins the file).
  const before = significantBefore(all, start);
  if (before >= 0 && !BLOCK_CLOSE.test(all[before])) {
    throw new FormError(
      `${where(file, start)}: the ${label} block's selector list continues the line before it`,
    );
  }
  const end = all.findIndex((l, i) => i > start && BLOCK_CLOSE.test(l));
  if (end < 0)
    throw new FormError(`${where(file, start)}: ${label} block never closes`);
  // A brace inside the block opens or closes a nested rule (an at-rule or a
  // nested selector), whose declarations apply only under its condition, so
  // no line between the opening and the close may hold one.
  for (let i = start + 1; i < end; i += 1) {
    if (all[i].includes('{') || all[i].includes('}')) {
      throw new FormError(
        `${where(file, i)}: a brace inside the ${label} block (a nested rule is not read): ${all[i]}`,
      );
    }
    if (
      (all[i].includes('/*') || all[i].includes('*/')) &&
      !BLOCK_COMMENT.test(all[i])
    ) {
      throw new FormError(
        `${where(file, i)}: a comment inside the ${label} block that is not one whole line: ${all[i]}`,
      );
    }
  }
  return [start, end];
}

/** Every line of a block's body, governed or not, in one of three forms: a
 *  blank line, a one-line comment, or a whole declaration. Run after the
 *  governed lines' own forms, whose messages are the more precise. */
function bodyForms(
  file: string,
  all: string[],
  [start, end]: [number, number],
  label: string,
): void {
  for (let i = start + 1; i < end; i += 1) {
    if (
      all[i] !== '' &&
      !BLOCK_COMMENT.test(all[i]) &&
      !BODY_DECLARATION.test(all[i])
    ) {
      throw new FormError(
        `${where(file, i)}: not a whole declaration, a one-line comment or a blank line inside the ${label} block: ${all[i]}`,
      );
    }
  }
}

/**
 * Whether `line` declares `--<name>`: an occurrence of `--<name>` (found by
 * a plain text search) followed, after any spaces, by a colon, by a
 * comment that could stand before one, or by the end of the line, after
 * which a colon could follow. An occurrence followed by anything
 * else (a longer name, a parenthesis, prose) is a mention, not governed.
 */
function declares(line: string, name: string): boolean {
  const needle = `--${name}`;
  for (
    let at = line.indexOf(needle);
    at >= 0;
    at = line.indexOf(needle, at + 1)
  ) {
    const rest = line.slice(at + needle.length).trimStart();
    // A name that ends its line may have its colon on the next one.
    if (rest === '' || rest.startsWith(':') || rest.startsWith('/*'))
      return true;
  }
  return false;
}

/**
 * The tokens each theme declares for `names`, as written: a hex or a
 * reference. Every line that `declares` a name must be a declaration in an
 * accepted form in one of the two theme blocks, and each theme declares a
 * name at most once.
 */
export function readTokens(
  file: string,
  text: string,
  names: readonly string[],
): Record<Theme, Map<string, string>> {
  const all = lines(text);
  const ranges: Record<Theme, [number, number]> = {
    dark: blockRange(file, all, DARK_OPEN, ':root'),
    light: blockRange(file, all, LIGHT_OPEN, "[data-theme='light']"),
  };
  // The two selectors weigh the same, so the light block wins only from
  // after the dark one.
  if (ranges.light[0] < ranges.dark[1]) {
    throw new FormError(
      `${where(file, ranges.light[0])}: the [data-theme='light'] block opens before the :root block closes`,
    );
  }
  // A close before an opening may end a rule nested in an at-rule, whose
  // own close comes later, so the two theme blocks must stand at the top:
  // the :root block the file's first rule, the light block right after it,
  // with only blank lines and one-line comments before each.
  if (significantBefore(all, ranges.dark[0]) !== -1) {
    throw new FormError(
      `${where(file, ranges.dark[0])}: the :root block is not the file's first rule`,
    );
  }
  if (significantBefore(all, ranges.light[0]) !== ranges.dark[1]) {
    throw new FormError(
      `${where(file, ranges.light[0])}: the [data-theme='light'] block does not follow the :root block's close`,
    );
  }
  const out: Record<Theme, Map<string, string>> = {
    dark: new Map(),
    light: new Map(),
  };
  for (const name of names) {
    all.forEach((line, i) => {
      if (!declares(line, name)) return;
      const m = DECLARATION.exec(line);
      if (!m?.groups || m.groups.name !== name) {
        throw new FormError(
          `${where(file, i)}: not a colour declaration in an accepted form: ${line}`,
        );
      }
      const theme = THEMES.find((t) => i > ranges[t][0] && i < ranges[t][1]);
      if (!theme)
        throw new FormError(
          `${where(file, i)}: --${name} declared outside a theme block`,
        );
      if (out[theme].has(name)) {
        throw new FormError(
          `${where(file, i)}: --${name} declared twice in the ${theme} theme`,
        );
      }
      out[theme].set(name, m.groups.hex ?? `var(--${m.groups.ref})`);
    });
  }
  bodyForms(file, all, ranges.dark, ':root');
  bodyForms(file, all, ranges.light, "[data-theme='light']");
  return out;
}

export interface BadgeEntry {
  variant: string;
  bg: string;
  alpha: number | null;
  text: string;
}

/** Badge.tsx's variant table, every line between its opening and close an entry. */
export function readBadgeTable(file: string, text: string): BadgeEntry[] {
  const all = lines(text);
  const starts = all.flatMap((l, i) =>
    l.includes('const variantClasses') ? [i] : [],
  );
  if (starts.length !== 1) {
    throw new FormError(
      `${file}: expected one variantClasses table, found ${starts.length}`,
    );
  }
  const start = starts[0];
  if (!TABLE_OPEN.test(all[start])) {
    throw new FormError(
      `${where(file, start)}: the table's opening line is not in the accepted form`,
    );
  }
  const entries: BadgeEntry[] = [];
  for (let i = start + 1; i < all.length; i++) {
    if (TABLE_CLOSE.test(all[i])) return entries;
    const m = ENTRY.exec(all[i]);
    if (!m?.groups)
      throw new FormError(
        `${where(file, i)}: not a table entry in the accepted form: ${all[i]}`,
      );
    entries.push({
      variant: m.groups.variant,
      bg: m.groups.bg,
      alpha: m.groups.alpha === undefined ? null : Number(m.groups.alpha),
      text: m.groups.text,
    });
  }
  throw new FormError(`${where(file, start)}: the table never closes`);
}

/** Whether the line at `index` starts inside a comment: the comments
 *  before it, each from a `/*` to the next `*\/`, found in order by a plain
 *  text search. Inside a comment CSS reads no string, so its close is the
 *  next `*\/` whatever stands before it. Outside one, a `/*` inside a string
 *  or an unquoted url opens nothing, and a string or url cannot span lines
 *  (no backslash is read), so a `/*` that a quote or `url(` precedes on its
 *  line, outside any comment, is refused with its file and line. */
export function insideComment(
  file: string,
  all: string[],
  index: number,
): boolean {
  let inComment = false;
  for (let i = 0; i < index; i += 1) {
    const line = all[i];
    let at = 0;
    for (;;) {
      if (inComment) {
        const close = line.indexOf('*/', at);
        if (close < 0) break;
        inComment = false;
        at = close + 2;
      } else {
        const open = line.indexOf('/*', at);
        if (open < 0) break;
        if (/['"]|url\(/.test(line.slice(at, open)))
          throw new FormError(
            `${where(file, i)}: a comment opening after a string or url( on its line (one inside it opens nothing): ${line}`,
          );
        inComment = true;
        at = open + 2;
      }
    }
  }
  return inComment;
}

/** The table read is the one the Badge renders: Badge.tsx holds no block
 *  comment (which could hold a dead table), no form feed or carriage return,
 *  and names `variantClasses` on two lines only, the table's opening and
 *  the span's className line, matched whole (TABLE_USE). */
export function badgeTableIsLive(file: string, text: string): void {
  const all = lines(text);
  all.forEach((line, i) => {
    if (line.includes('/*') || line.includes('*/'))
      throw new FormError(
        `${where(file, i)}: a block comment (a table inside one is not read): ${line}`,
      );
    if (/[\f\r]/.test(line))
      throw new FormError(
        `${where(file, i)}: a form feed or carriage return: ${JSON.stringify(line)}`,
      );
  });
  const named = all.flatMap((l, i) =>
    l.includes('variantClasses') ? [i] : [],
  );
  const uses = named.filter((i) => TABLE_USE.test(all[i]));
  if (
    named.length !== 2 ||
    uses.length !== 1 ||
    !named.some((i) => TABLE_OPEN.test(all[i]))
  ) {
    throw new FormError(
      `${file}: variantClasses must be named on two lines, the table's opening and the span's className line in its accepted form; found ${named.map((i) => i + 1).join(', ') || 'none'}`,
    );
  }
}

/** global.css's `--color-<name>: var(--<name>);` mappings, by name, each
 *  inside its one `@theme` block, where Tailwind makes a utility of it. */
export function readMappings(file: string, text: string): Map<string, string> {
  const out = new Map<string, string>();
  const all = lines(text);
  // Any other @theme block (`@theme inline {`, a second one) would add
  // theme keys this test does not read.
  all.forEach((line, i) => {
    if (line.includes('@theme') && !THEME_OPEN.test(line))
      throw new FormError(
        `${where(file, i)}: an @theme line not in the accepted form: ${line}`,
      );
    if (line.includes('@import') && !IMPORTS.some((form) => form.test(line)))
      throw new FormError(
        `${where(file, i)}: an @import line not in an accepted form: ${line}`,
      );
    for (const rule of UNREAD_AT_RULES) {
      if (line.includes(rule))
        throw new FormError(
          `${where(file, i)}: ${rule} hands Tailwind what this test does not read: ${line}`,
        );
    }
    for (const key of PRECEDING_KEYS) {
      if (line.includes(key))
        throw new FormError(
          `${where(file, i)}: ${key}<name> is read by Tailwind before --color-<name>: ${line}`,
        );
    }
  });
  const [start, end] = blockRange(file, all, THEME_OPEN, '@theme');
  if (insideComment(file, all, start))
    throw new FormError(
      `${where(file, start)}: the @theme block opens inside a comment`,
    );
  all.forEach((line, i) => {
    if (!line.includes('--color-')) return;
    if (i <= start || i >= end)
      throw new FormError(
        `${where(file, i)}: a colour mapping outside the @theme block: ${line}`,
      );
    const m = MAPPING.exec(line);
    if (!m?.groups)
      throw new FormError(
        `${where(file, i)}: not a colour mapping in the accepted form: ${line}`,
      );
    if (out.has(m.groups.name))
      throw new FormError(
        `${where(file, i)}: --color-${m.groups.name} mapped twice`,
      );
    out.set(m.groups.name, m.groups.ref);
  });
  bodyForms(file, all, [start, end], '@theme');
  return out;
}

/** global.css's `--text-color-<name>: var(--<ref>);` lines, by name: what
 *  `text-<name>` draws in place of `--color-<name>`. Any other line that
 *  holds the key fails, a comment included. */
export function readTextMappings(
  file: string,
  text: string,
): Map<string, string> {
  const out = new Map<string, string>();
  const all = lines(text);
  const [start, end] = blockRange(file, all, THEME_OPEN, '@theme');
  all.forEach((line, i) => {
    if (!line.includes(TEXT_KEY)) return;
    if (i <= start || i >= end)
      throw new FormError(
        `${where(file, i)}: a text colour outside the @theme block: ${line}`,
      );
    const m = TEXT_MAPPING.exec(line);
    if (!m?.groups)
      throw new FormError(
        `${where(file, i)}: not a text colour in the accepted form: ${line}`,
      );
    if (out.has(m.groups.name))
      throw new FormError(
        `${where(file, i)}: ${TEXT_KEY}${m.groups.name} set twice`,
      );
    out.set(m.groups.name, m.groups.ref);
  });
  return out;
}

// ── WCAG 2.1 relative luminance ──────────────────────────────────────
type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function channel(c8: number): number {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` (0 to 1) composited over the opaque `bg`, to 8-bit channels. */
function blend(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return fg.map((c, i) => Math.round(alpha * c + (1 - alpha) * bg[i])) as Rgb;
}

// ── The measurement ──────────────────────────────────────────────────
function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf-8');
}

export interface Measured {
  theme: Theme;
  variant: string;
  surface: string;
  ratio: number;
}

export interface Sources {
  badge: string;
  global: string;
  tokens: string;
  /** Every other stylesheet, by path: none may declare a measured token. */
  others: Record<string, string>;
}

/** Directories the walk below does not enter: none of their stylesheets is
 *  the client's own source (installed packages, build output, test output). */
const NOT_SOURCE = new Set([
  'node_modules',
  'dist',
  'dist-ssr',
  'coverage',
  'playwright-report',
  'test-results',
]);

/** Every `.css` file in the client but tokens.css and global.css, by path
 *  relative to it: any of them could be loaded after tokens.css, by an
 *  import under `src/` or by a `<link>` to a file served from `public/`. */
export function otherStylesheets(root = ROOT): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(
      rel === '' ? root : path.join(root, rel),
      {
        withFileTypes: true,
      },
    )) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!NOT_SOURCE.has(entry.name) && !entry.name.startsWith('.'))
          walk(child);
      } else if (
        entry.name.endsWith('.css') &&
        child !== TOKENS &&
        child !== GLOBAL
      )
        out[child] = fs.readFileSync(path.join(root, child), 'utf-8');
    }
  };
  walk('');
  return out;
}

/** Every variant's ratio over every surface in both themes, from the
 *  files' texts (the tree's own by default). */
export function measure(
  src: Sources = {
    badge: read(BADGE),
    global: read(GLOBAL),
    tokens: read(TOKENS),
    others: otherStylesheets(),
  },
): Measured[] {
  badgeTableIsLive(BADGE, src.badge);
  const table = readBadgeTable(BADGE, src.badge);
  const mappings = readMappings(GLOBAL, src.global);
  const textMappings = readTextMappings(GLOBAL, src.global);
  /** The token `text-<name>` draws. */
  const drawn = (name: string) => textMappings.get(name) ?? name;
  const classNames = [...new Set(table.flatMap((e) => [e.bg, e.text]))];
  for (const name of classNames) {
    if (mappings.get(name) !== name) {
      throw new FormError(
        `${GLOBAL}: no "--color-${name}: var(--${name});" for Badge's class ${name}`,
      );
    }
  }
  const tokens = readTokens(TOKENS, src.tokens, [
    ...new Set([
      ...classNames,
      ...table.map((e) => drawn(e.text)),
      ...SURFACES,
    ]),
  ]);
  // The light theme's block sits on the root element beside :root, so a
  // name it does not declare keeps the dark value; a var() resolves in the
  // theme that reads it.
  const resolve = (theme: Theme, name: string, seen: string[] = []): Rgb => {
    if (seen.includes(name))
      throw new FormError(`${TOKENS}: --${name} refers to itself`);
    const raw = tokens[theme].get(name) ?? tokens.dark.get(name);
    if (raw === undefined)
      throw new FormError(`${TOKENS}: --${name} is not declared`);
    const ref = /^var\(--(.+)\)$/.exec(raw);
    if (!ref) return hexToRgb(raw);
    // A reference names a token this test may not have read: read it too.
    if (!tokens.dark.has(ref[1]) && !tokens.light.has(ref[1])) {
      const more = readTokens(TOKENS, src.tokens, [ref[1]]);
      for (const t of THEMES) more[t].forEach((v, k) => tokens[t].set(k, v));
    }
    return resolve(theme, ref[1], [...seen, name]);
  };
  const out: Measured[] = [];
  for (const theme of THEMES) {
    for (const e of table) {
      const text = resolve(theme, drawn(e.text));
      for (const surface of SURFACES) {
        const under = resolve(theme, surface);
        const bg =
          e.alpha === null
            ? resolve(theme, e.bg)
            : blend(resolve(theme, e.bg), under, e.alpha / 100);
        out.push({
          theme,
          variant: e.variant,
          surface,
          ratio: contrast(text, bg),
        });
      }
    }
  }
  // global.css imports tokens.css, and any other stylesheet could be
  // imported after it, so a measured token declared in any of them would win
  // by order unmeasured; and a colour mapping belongs only in global.css's
  // @theme block, never in tokens.css or another stylesheet.
  const measuredNames = new Set([
    ...tokens.dark.keys(),
    ...tokens.light.keys(),
  ]);
  // A CSS escape spells a name the plain text search cannot find, so no
  // stylesheet the check reads may hold a backslash.
  for (const [file, text] of [
    [TOKENS, src.tokens],
    [GLOBAL, src.global],
    ...Object.entries(src.others),
  ]) {
    lines(text).forEach((line, i) => {
      if (line.includes('\\')) {
        throw new FormError(
          `${where(file, i)}: a backslash (a CSS escape is not read): ${line}`,
        );
      }
      // CSS reads a form feed or a carriage return as a line break, which
      // the lines read here do not.
      if (/[\f\r]/.test(line)) {
        throw new FormError(
          `${where(file, i)}: a form feed or carriage return (CSS breaks the line there): ${JSON.stringify(line)}`,
        );
      }
    });
  }
  // A rule or `@utility` named for one of the classes on the Badge's span
  // (its layout classes and the table's) would set its colour or opacity
  // beside the theme's, unmeasured, so no stylesheet names one:
  // a class name found by a plain text search, with no name character on
  // either side (`var(--text-<name>)` and longer names are not the class).
  const badgeClasses = [
    ...new Set([
      ...LAYOUT_CLASSES,
      ...table.flatMap((e) => [`bg-${e.bg}`, `text-${e.text}`]),
    ]),
  ];
  for (const [file, text] of [
    [TOKENS, src.tokens],
    [GLOBAL, src.global],
    ...Object.entries(src.others),
  ]) {
    lines(text).forEach((line, i) => {
      if (line.includes('@utility') && !UTILITY.test(line)) {
        throw new FormError(
          `${where(file, i)}: an @utility line not in the accepted form (a static name): ${line}`,
        );
      }
      for (const name of badgeClasses) {
        for (
          let at = line.indexOf(name);
          at >= 0;
          at = line.indexOf(name, at + 1)
        ) {
          const before = at === 0 ? '' : line[at - 1];
          const after = line[at + name.length] ?? '';
          if (!/[a-z0-9-]/.test(before) && !/[a-z0-9-]/.test(after)) {
            throw new FormError(
              `${where(file, i)}: names the Badge's class ${name} (a rule or utility of that name is not measured): ${line}`,
            );
          }
        }
      }
    });
  }
  // Tailwind reads an @theme block in any stylesheet it processes.
  for (const [file, text] of [
    [TOKENS, src.tokens],
    ...Object.entries(src.others),
  ]) {
    lines(text).forEach((line, i) => {
      if (line.includes('@theme')) {
        throw new FormError(
          `${where(file, i)}: an @theme block outside ${GLOBAL}: ${line}`,
        );
      }
      for (const rule of ['@import', ...UNREAD_AT_RULES]) {
        if (line.includes(rule))
          throw new FormError(
            `${where(file, i)}: ${rule} outside ${GLOBAL}: ${line}`,
          );
      }
    });
  }
  const elsewhere: [string, string][] = [
    [GLOBAL, src.global],
    ...Object.entries(src.others),
  ];
  for (const [file, text] of elsewhere) {
    lines(text).forEach((line, i) => {
      for (const name of measuredNames) {
        if (declares(line, name)) {
          throw new FormError(
            `${where(file, i)}: --${name} is declared outside ${TOKENS}: ${line}`,
          );
        }
      }
    });
  }
  for (const [file, text] of [
    [TOKENS, src.tokens],
    ...Object.entries(src.others),
  ]) {
    lines(text).forEach((line, i) => {
      if (line.includes('--color-') || line.includes(TEXT_KEY)) {
        throw new FormError(
          `${where(file, i)}: a colour mapping outside ${GLOBAL}'s @theme block: ${line}`,
        );
      }
    });
  }
  return out;
}

describe('Badge text contrast (R783)', () => {
  it('every variant measures at least 4.5:1 over every surface in both themes', () => {
    const measured = measure();
    // Six variants, three surfaces, two themes.
    expect(measured).toHaveLength(36);
    const line = (m: Measured) =>
      `${m.theme} ${m.variant} over ${m.surface}: ${m.ratio.toFixed(2)}:1`;
    // Every ratio is printed, passing or not, for the record (R783.3).
    process.stdout.write(`${measured.map(line).join('\n')}\n`);
    const below = measured.filter((m) => m.ratio < AA).map(line);
    expect(below, 'variants below 4.5:1').toEqual([]);
  });
});

/** One avatar of OnboardingProfilePage's table, matched whole. */
const AVATAR = /^ {2}\{ id: 'avatar-[1-9]', token: '--(?<name>[a-z-]+)' \},$/;

/** The fills of the avatars, by token; a line that says `token: '` in no
 *  accepted form fails. */
export function readAvatarFills(file: string, text: string): string[] {
  return lines(text).flatMap((line, i) => {
    if (!line.includes("token: '")) return [];
    const m = AVATAR.exec(line);
    if (!m?.groups)
      throw new FormError(
        `${where(file, i)}: not an avatar in an accepted form: ${line}`,
      );
    return [m.groups.name];
  });
}

describe("an onboarding avatar's number (R840)", () => {
  const PAGE = 'src/pages/OnboardingProfilePage.tsx';

  it('measures at least 4.5:1 on every fill in both themes', () => {
    const fills = readAvatarFills(PAGE, read(PAGE));
    expect(fills).toHaveLength(6);
    // A fill may refer to a base colour (`--accent-on-tint` does).
    const tokens = readTokens(TOKENS, read(TOKENS), [
      ...new Set(['canvas', 'accent', ...fills]),
    ]);
    const hex = (theme: Theme, name: string): Rgb => {
      const raw = tokens[theme].get(name) ?? tokens.dark.get(name) ?? '';
      const ref = /^var\(--(.+)\)$/.exec(raw);
      return ref ? hex(theme, ref[1]) : hexToRgb(raw);
    };
    const below = THEMES.flatMap((theme) =>
      fills
        .map((fill) => ({
          fill,
          ratio: contrast(hex(theme, 'canvas'), hex(theme, fill)),
        }))
        .filter(({ ratio }) => !(ratio >= AA))
        .map(({ fill, ratio }) => `${theme} ${fill}: ${ratio.toFixed(2)}:1`),
    );
    expect(below).toEqual([]);
  });

  it.each([
    "  { id: 'avatar-1', token: '#d4915c' },",
    "  { id: 'avatar-1', token: '--accent', x: 1 },",
    "  { token: '--accent' },",
  ])('refuses %s', (line) => {
    expect(() => readAvatarFills('fixture.tsx', line)).toThrow(
      'not an avatar in an accepted form',
    );
  });
});

describe('the forms the contrast test reads (SR57)', () => {
  const css = (dark: string[], light: string[]) =>
    [
      ':root {',
      ...dark,
      '}',
      '',
      "[data-theme='light'] {",
      ...light,
      '}',
      '',
    ].join('\n');

  it('accepts a hex and a var() declaration in each theme', () => {
    const t = readTokens(
      't.css',
      css(
        ['  --danger: #e06b6b;', '  --x: var(--danger);'],
        ['  --danger: #a84444;'],
      ),
      ['danger', 'x'],
    );
    expect(t.dark.get('danger')).toBe('#e06b6b');
    expect(t.dark.get('x')).toBe('var(--danger)');
    expect(t.light.get('danger')).toBe('#a84444');
  });

  it.each([
    ['upper-case hex', '  --danger: #E06B6B;'],
    ['no space after the colon', '  --danger:#e06b6b;'],
    ['no semicolon', '  --danger: #e06b6b'],
    ['three-digit hex', '  --danger: #e66;'],
    ['an rgb() value', '  --danger: rgb(224, 107, 107);'],
    ['four-space indent', '    --danger: #e06b6b;'],
    ['a space before the colon', '  --danger : #e06b6b;'],
    ['the name ending its line', '  --danger'],
  ])('refuses a declaration with %s', (_label, line) => {
    expect(() => readTokens('t.css', css([line], []), ['danger'])).toThrow(
      /t\.css:2: not a colour declaration/,
    );
  });

  it.each([
    ['a trailing comment', '  --danger: #e06b6b; /* red */'],
    ['a comment before the colon', '  --danger /* red */: #e06b6b;'],
  ])(
    'refuses a declaration with %s, as a comment not one whole line',
    (_label, line) => {
      expect(() => readTokens('t.css', css([line], []), ['danger'])).toThrow(
        /t\.css:2: a comment inside the :root block that is not one whole line/,
      );
    },
  );

  it('refuses a declaration outside both theme blocks', () => {
    const text = `${css([], [])}.x {\n  --danger: #e06b6b;\n}\n`;
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /declared outside a theme block/,
    );
  });

  it('refuses a token declared twice in one theme', () => {
    expect(() =>
      readTokens(
        't.css',
        css(['  --danger: #e06b6b;', '  --danger: #e06b6c;'], []),
        ['danger'],
      ),
    ).toThrow(/declared twice in the dark theme/);
  });

  const tsx = (entries: string[]) =>
    [
      'const variantClasses: Record<BadgeVariant, string> = {',
      ...entries,
      '};',
      '',
    ].join('\n');

  it('accepts an opaque entry and a tinted one', () => {
    expect(
      readBadgeTable(
        'b.tsx',
        tsx([
          "  default: 'bg-surface-raised text-text-secondary',",
          "  danger: 'bg-danger/15 text-danger-on-tint',",
        ]),
      ),
    ).toEqual([
      {
        variant: 'default',
        bg: 'surface-raised',
        alpha: null,
        text: 'text-secondary',
      },
      { variant: 'danger', bg: 'danger', alpha: 15, text: 'danger-on-tint' },
    ]);
  });

  it.each([
    ['double quotes', '  danger: "bg-danger/15 text-danger-on-tint",'],
    ['no trailing comma', "  danger: 'bg-danger/15 text-danger-on-tint'"],
    ['a template literal', '  danger: `bg-danger/15 text-danger-on-tint`,'],
    ['the classes reversed', "  danger: 'text-danger-on-tint bg-danger/15',"],
    [
      'a third class',
      "  danger: 'bg-danger/15 text-danger-on-tint font-bold',",
    ],
    ['a quoted key', "  'danger': 'bg-danger/15 text-danger-on-tint',"],
  ])('refuses an entry with %s', (_label, line) => {
    expect(() => readBadgeTable('b.tsx', tsx([line]))).toThrow(
      /b\.tsx:2: not a table entry/,
    );
  });

  it('accepts a mapping and refuses one in another form', () => {
    expect(
      readMappings(
        'g.css',
        '@theme {\n  --color-danger: var(--danger);\n}\n',
      ).get('danger'),
    ).toBe('danger');
    for (const line of [
      '  --color-danger:var(--danger);',
      '  --color-danger: #e06b6b;',
      '  --color-danger: var(--danger)',
    ]) {
      expect(() => readMappings('g.css', `@theme {\n${line}\n}\n`)).toThrow(
        /g\.css:2: not a colour mapping/,
      );
    }
  });

  it('refuses a table whose opening line changed', () => {
    expect(() =>
      readBadgeTable('b.tsx', 'const variantClasses = {\n};\n'),
    ).toThrow(/opening line is not in the accepted form/);
  });
});

describe('the forms the contrast test reads (SR57): block lines, references and alpha', () => {
  const theme = (open: string, body: string[], close = '}') =>
    [open, ...body, close].join('\n');
  const dark = (body: string[]) => theme(':root {', body);
  const light = (body: string[]) => theme("[data-theme='light'] {", body);

  it.each([
    ['a missing space before the brace', ':root{'],
    ['a trailing space', ':root { '],
    ['an indented opening', '  :root {'],
  ])('refuses a dark block opened with %s', (_label, open) => {
    const text = [theme(open, ['  --danger: #e06b6b;']), light([])].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css: expected one :root block opening line, found 0/,
    );
  });

  it.each([
    ['double quotes', '[data-theme="light"] {'],
    ['no quotes', '[data-theme=light] {'],
    ['a missing space before the brace', "[data-theme='light']{"],
  ])('refuses a light block opened with %s', (_label, open) => {
    const text = [dark([]), theme(open, [])].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css: expected one \[data-theme='light'\] block opening line, found 0/,
    );
  });

  it('refuses a light block placed before the dark one', () => {
    const text = [
      light(['  --danger: #a84444;']),
      dark(['  --danger: #e06b6b;']),
    ].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:1: the \[data-theme='light'\] block opens before the :root block closes/,
    );
  });

  it('refuses a longer name that ends in the one searched for', () => {
    const text = [
      dark(['  --a--danger: #000000;', '  --danger: #e06b6b;']),
      light([]),
    ].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:2: not a colour declaration/,
    );
  });

  it.each([
    ['no space before the brace', '@theme{'],
    ['a keyword', '@theme inline {'],
    ['an indented opening', '  @theme {'],
    ['a trailing space', '@theme { '],
  ])('refuses an @theme block opened with %s', (_label, open) => {
    expect(() =>
      readMappings('g.css', `${open}\n  --color-danger: var(--danger);\n}\n`),
    ).toThrow(/g\.css:1: an @theme line not in the accepted form/);
  });

  it('refuses two @theme blocks', () => {
    const block = '@theme {\n  --color-danger: var(--danger);\n}\n';
    expect(() => readMappings('g.css', `${block}${block}`)).toThrow(
      /g\.css: expected one @theme block opening line, found 2/,
    );
  });

  it.each([
    [
      'the dark block shared with the light selector',
      [':root,', "[data-theme='light'] {", '  --danger: #e06b6b;', '}'],
      2,
      "\\[data-theme='light'\\]",
    ],
    [
      'the light block shared with the dark selector',
      ["[data-theme='light'],", ':root {', '  --danger: #e06b6b;', '}'],
      2,
      ':root',
    ],
  ])(
    'refuses %s, its selector list spanning lines',
    (_label, block, line, label) => {
      const text = (
        label === ':root' ? [...block, light([])] : [dark([]), ...block]
      ).join('\n');
      const at = label === ':root' ? line : line + 2;
      expect(() => readTokens('t.css', text, ['danger'])).toThrow(
        new RegExp(
          `t\\.css:${at}: the ${label} block's selector list continues the line before it`,
        ),
      );
    },
  );

  it.each([
    ['a blank line', ['']],
    ['a one-line comment', ['/* Light mode overrides */']],
    ['nothing', []],
    ['a blank line and a comment', ['', '/* Light mode overrides */']],
  ])("accepts an opening after a block's close and %s", (_label, between) => {
    const text = [dark([]), ...between, light(['  --danger: #a84444;'])].join(
      '\n',
    );
    expect(readTokens('t.css', text, ['danger']).light.get('danger')).toBe(
      '#a84444',
    );
  });

  it.each([
    ['a selector and a comment', ':root, /* both */'],
    ['a selector', 'html'],
    ['an unclosed comment', '/* both'],
    ['a comment closed twice', '/* a */ */'],
    ['two comments', '/* a */ /* b */'],
    ['an indented close', '  }'],
  ])('refuses an opening after %s', (_label, before) => {
    const text = [dark([]), before, light([])].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:4: the \[data-theme='light'\] block's selector list continues the line before it/,
    );
  });

  it.each([
    ['a blank line', ['']],
    ['a one-line comment', ['/* both themes */']],
    ['a blank line and a comment', ['', '/* both themes */']],
  ])(
    'refuses a selector list separated from its opening by %s',
    (_label, between) => {
      const text = [dark([]), ':root,', ...between, light([])].join('\n');
      const at = 4 + between.length;
      expect(() => readTokens('t.css', text, ['danger'])).toThrow(
        new RegExp(
          `t\\.css:${at}: the \\[data-theme='light'\\] block's selector list continues the line before it`,
        ),
      );
    },
  );

  it('refuses an opening after a separator that follows a declaration', () => {
    const text = ['  --danger: #e06b6b;', '', ':root {', '}', light([])].join(
      '\n',
    );
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:3: the :root block's selector list continues the line before it/,
    );
  });

  it('refuses a theme block opened inside another that has not closed', () => {
    const text = [
      ':root {',
      '  --danger: #e06b6b;',
      '',
      "[data-theme='light'] {",
      '}',
    ].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:4: a brace inside the :root block \(a nested rule is not read\)/,
    );
  });

  it('refuses two dark blocks', () => {
    const text = [dark([]), dark([]), light([])].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(/found 2/);
  });

  it.each([
    ['an indented close', '  }'],
    ['a close with a semicolon', '};'],
  ])(
    'refuses a block that never closes, its close written as %s',
    (_label, close) => {
      const text = [theme(':root {', [], close), ''].join('\n');
      expect(() => readTokens('t.css', text, ['danger'])).toThrow(
        /t\.css:1: :root block never closes/,
      );
    },
  );

  it.each([
    ['an at-rule', '  @media (forced-colors: active) {'],
    ['a nested selector', '  &.x {'],
  ])(
    'refuses a rule nested in a theme block (%s), its close indented',
    (_label, open) => {
      const text = [
        theme(':root {', [open, '  --danger-on-tint: #000000;', '  }']),
        light([]),
      ].join('\n');
      expect(() => readTokens('t.css', text, ['danger-on-tint'])).toThrow(
        /t\.css:2: a brace inside the :root block \(a nested rule is not read\)/,
      );
    },
  );

  it.each([
    [
      'a declaration commented out across lines',
      ['  /*', '  --danger-on-tint: #993e3e;', '  */'],
      5,
    ],
    [
      'a comment closed on a later line',
      ['  /* first line', '     second line */'],
      5,
    ],
    ['a comment closed on a declaration', ['  --danger: #a84444; /* x */'], 5],
    ['an unindented comment', ['/* x */'], 5],
  ])('refuses %s inside a theme block', (_label, body, at) => {
    const text = [
      dark(['  --danger-on-tint: #e89191;']),
      theme("[data-theme='light'] {", body),
    ].join('\n');
    expect(() => readTokens('t.css', text, ['danger-on-tint'])).toThrow(
      new RegExp(
        `t\\.css:${at}: a comment inside the \\[data-theme='light'\\] block that is not one whole line`,
      ),
    );
  });

  it('accepts one-line comments inside a theme block', () => {
    const text = [
      dark(['  /* one */', '  --danger-on-tint: #e89191;', '  /* two */']),
      light([]),
    ].join('\n');
    expect(
      readTokens('t.css', text, ['danger-on-tint']).dark.get('danger-on-tint'),
    ).toBe('#e89191');
  });

  it('refuses a comment spanning lines inside the @theme block', () => {
    const text = [
      '@theme {',
      '  /*',
      '  --color-danger: var(--danger);',
      '  */',
      '}',
    ].join('\n');
    expect(() => readMappings('g.css', text)).toThrow(
      /g\.css:2: a comment inside the @theme block that is not one whole line/,
    );
  });

  it.each([
    ['a declaration with no semicolon', '  --accent-hover: #a06328'],
    ['an unclosed quote', "  --font-sans: 'Inter, sans-serif;"],
    ['a line ending in a backslash', '  --accent-hover: #a06328\\'],
    ['a double-quoted value', '  --font-sans: "Inter";'],
    ['a stray line', '  color: red;'],
    ['an unclosed parenthesis', '  --shadow-sm: rgba(15, 25, 35;'],
    ['a parenthesis closed twice', '  --shadow-sm: rgba(15, 25, 35));'],
    ['a parenthesis inside a parenthesis', '  --x: calc(1px + min(2px, 3px));'],
    ['an unclosed bracket', '  --x: [a;'],
    ['a bracket pair', '  --x: [a];'],
    ['a backslash inside a whole declaration', '  --x: a\\;'],
    ['a form feed inside a string', "  --font-sans: 'In\fter';"],
    ['a carriage return inside a string', "  --font-sans: 'In\rter';"],
    ['a carriage return in a value', '  --x: a\rb;'],
  ])(
    'refuses %s in a theme block, though no measured name is on it',
    (_label, line) => {
      const text = [
        dark([line, '  --danger-on-tint: #e89191;']),
        light([]),
      ].join('\n');
      expect(() => readTokens('t.css', text, ['danger-on-tint'])).toThrow(
        /t\.css:2: not a whole declaration, a one-line comment or a blank line inside the :root block/,
      );
    },
  );

  it('accepts any whole declaration in a block, a single-quoted value among them', () => {
    const text = [
      dark([
        '  --space-12: 48px;',
        "  --font-sans: 'Inter', system-ui, sans-serif;",
        '  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.3), 0 0 1px rgba(0, 0, 0, 0.2);',
        "  --x: url('a.png');",
        '  --danger-on-tint: #e89191;',
      ]),
      light([]),
    ].join('\n');
    expect(
      readTokens('t.css', text, ['danger-on-tint']).dark.get('danger-on-tint'),
    ).toBe('#e89191');
  });

  it('refuses a mapping line in @theme that never ends its declaration', () => {
    const text = [
      '@theme {',
      '  --color-danger: var(--danger)',
      '  --color-danger-on-tint: var(--danger-on-tint);',
      '}',
    ].join('\n');
    expect(() => readMappings('g.css', text)).toThrow(
      /g\.css:2: not a colour mapping in the accepted form/,
    );
    const quiet = [
      '@theme {',
      "  --font-sans: 'Inter', sans-serif",
      '  --color-danger: var(--danger);',
      '}',
    ].join('\n');
    expect(() => readMappings('g.css', quiet)).toThrow(
      /g\.css:2: not a whole declaration, a one-line comment or a blank line inside the @theme block/,
    );
  });

  it("refuses a light block that follows a close other than the :root block's", () => {
    const text = [
      dark([]),
      '@media (min-width: 1px) {',
      '  .x {',
      '}',
      light(['  --danger-on-tint: #993e3e;']),
      '}',
    ].join('\n');
    expect(() => readTokens('t.css', text, ['danger-on-tint'])).toThrow(
      /t\.css:6: the \[data-theme='light'\] block does not follow the :root block's close/,
    );
  });

  it("refuses a :root block that is not the file's first rule", () => {
    const text = ['.x {', '}', '', dark([]), light([])].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:4: the :root block is not the file's first rule/,
    );
  });

  it('refuses a brace inside the @theme block', () => {
    const text = [
      '@theme {',
      '  --color-danger: var(--danger);',
      '  @media (forced-colors: active) {',
      '  }',
      '}',
    ].join('\n');
    expect(() => readMappings('g.css', text)).toThrow(
      /g\.css:3: a brace inside the @theme block/,
    );
  });

  it.each([
    ['a fallback', '  --danger-on-tint: var(--danger, #ffffff);'],
    ['a space inside', '  --danger-on-tint: var( --danger);'],
    ['a single dash', '  --danger-on-tint: var(-danger);'],
  ])('refuses a reference with %s', (_label, line) => {
    expect(() =>
      readTokens('t.css', [dark([line]), light([])].join('\n'), [
        'danger-on-tint',
      ]),
    ).toThrow(/t\.css:2: not a colour declaration/);
  });

  const tsx = (entries: string[], close = '};') =>
    [
      'const variantClasses: Record<BadgeVariant, string> = {',
      ...entries,
      close,
      '',
    ].join('\n');

  it.each([
    ['0', 0],
    ['5', 5],
    ['15', 15],
    ['100', 100],
  ])('accepts an alpha of %s', (alpha, value) => {
    expect(
      readBadgeTable(
        'b.tsx',
        tsx([`  danger: 'bg-danger/${alpha} text-danger-on-tint',`]),
      )[0].alpha,
    ).toBe(value);
  });

  it.each([['101'], ['015'], ['1000'], ['']])(
    'refuses an alpha of "%s"',
    (alpha) => {
      expect(() =>
        readBadgeTable(
          'b.tsx',
          tsx([`  danger: 'bg-danger/${alpha} text-danger-on-tint',`]),
        ),
      ).toThrow(/b\.tsx:2: not a table entry/);
    },
  );

  it.each([
    ['an indented close', '  };'],
    ['a close with no semicolon', '}'],
  ])(
    'refuses a table closed with %s, as a line that is no entry',
    (_label, close) => {
      expect(() => readBadgeTable('b.tsx', tsx([], close))).toThrow(
        /b\.tsx:2: not a table entry/,
      );
    },
  );

  it('refuses a table that runs to the end of the file', () => {
    const text =
      "const variantClasses: Record<BadgeVariant, string> = {\n  danger: 'bg-danger/15 text-danger-on-tint',";
    expect(() => readBadgeTable('b.tsx', text)).toThrow(
      /b\.tsx:1: the table never closes/,
    );
  });

  it('refuses a file with no table and one with two', () => {
    expect(() => readBadgeTable('b.tsx', 'const other = {};\n')).toThrow(
      /found 0/,
    );
    expect(() => readBadgeTable('b.tsx', `${tsx([])}${tsx([])}`)).toThrow(
      /found 2/,
    );
  });

  it('finds a second declaration written with a space before its colon', () => {
    const text = [
      ':root {',
      '  --danger: #e06b6b;',
      '  --danger : #000000;',
      '}',
      "[data-theme='light'] {",
      '}',
      '',
    ].join('\n');
    expect(() => readTokens('t.css', text, ['danger'])).toThrow(
      /t\.css:3: not a colour declaration/,
    );
  });

  it('does not govern a longer name or a mention in prose', () => {
    const text = [
      ':root {',
      '  /* raised from #c45b5b on --danger (old) */',
      '  --danger-dark: #000000;',
      '  --danger: #e06b6b;',
      '}',
      "[data-theme='light'] {",
      '}',
      '',
    ].join('\n');
    expect(readTokens('t.css', text, ['danger']).dark.get('danger')).toBe(
      '#e06b6b',
    );
  });

  it('refuses a mapping outside the @theme block, and a file with no @theme block', () => {
    const outside =
      '@theme {\n  --color-danger: var(--danger);\n}\n:root {\n  --color-info: var(--info);\n}\n';
    expect(() => readMappings('g.css', outside)).toThrow(
      /g\.css:5: a colour mapping outside the @theme block/,
    );
    expect(() =>
      readMappings('g.css', ':root {\n  --color-info: var(--info);\n}\n'),
    ).toThrow(/g\.css: expected one @theme block opening line, found 0/);
  });

  it('refuses a colour mapped twice', () => {
    const text =
      '@theme {\n  --color-danger: var(--danger);\n  --color-danger: var(--danger);\n}\n';
    expect(() => readMappings('g.css', text)).toThrow(
      /g\.css:3: --color-danger mapped twice/,
    );
  });
});

describe('the measurement from given texts', () => {
  const USE =
    '      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${variantClasses[variant]}`}';
  const badge = (entries: string[]) =>
    [
      'const variantClasses: Record<BadgeVariant, string> = {',
      ...entries,
      '};',
      USE,
      '',
    ].join('\n');
  const mapping = (names: string[]) =>
    [
      '@theme {',
      ...names.map((n) => `  --color-${n}: var(--${n});`),
      '}',
      '',
    ].join('\n');
  const surfaces = [
    '  --canvas: #ffffff;',
    '  --surface: #ffffff;',
    '  --surface-raised: #ffffff;',
  ];
  const tokens = (dark: string[], light: string[]) =>
    [
      ':root {',
      ...surfaces,
      ...dark,
      '}',
      "[data-theme='light'] {",
      ...light,
      '}',
      '',
    ].join('\n');
  const one = "  danger: 'bg-danger/15 text-danger-on-tint',";
  const names = ['danger', 'danger-on-tint'];

  it('refuses a Badge class with no --color mapping, naming it', () => {
    expect(() =>
      measure({
        badge: badge([one]),
        others: {},
        global: mapping(['danger']),
        tokens: tokens(
          ['  --danger: #993e3e;', '  --danger-on-tint: #000000;'],
          [],
        ),
      }),
    ).toThrow(
      /no "--color-danger-on-tint: var\(--danger-on-tint\);" for Badge's class danger-on-tint/,
    );
  });

  it('refuses a mapping that names another token', () => {
    expect(() =>
      measure({
        badge: badge([one]),
        others: {},
        global: mapping(['danger']).replace(
          '@theme {',
          '@theme {\n  --color-danger-on-tint: var(--info);',
        ),
        tokens: tokens(
          [
            '  --danger: #993e3e;',
            '  --danger-on-tint: #000000;',
            '  --info: #000000;',
          ],
          [],
        ),
      }),
    ).toThrow(/no "--color-danger-on-tint: var\(--danger-on-tint\);"/);
  });

  it.each([
    ['tokens.css', 'tokens', 'src\\/styles\\/tokens\\.css'],
    ['global.css', 'global', 'src\\/styles\\/global\\.css'],
  ])('refuses a backslash in %s', (_label, key, file) => {
    const good = {
      badge: badge([one]),
      others: {},
      global: mapping(names),
      tokens: tokens(
        ['  --danger: #993e3e;', '  --danger-on-tint: #000000;'],
        [],
      ),
    };
    const escaped = '.x {\n  --danger-on-tin\\74: #ff0000;\n}\n';
    expect(() =>
      measure({
        ...good,
        [key]: `${good[key as 'tokens' | 'global']}${escaped}`,
      }),
    ).toThrow(
      new RegExp(`${file}:\\d+: a backslash \\(a CSS escape is not read\\)`),
    );
  });

  it('refuses a backslash in any other stylesheet', () => {
    expect(() =>
      measure({
        badge: badge([one]),
        global: mapping(names),
        tokens: tokens(
          ['  --danger: #993e3e;', '  --danger-on-tint: #000000;'],
          [],
        ),
        others: {
          'public/x.css': ':root {\n  --danger-on-tin\\t: #ff0000;\n}\n',
        },
      }),
    ).toThrow(/public\/x\.css:2: a backslash \(a CSS escape is not read\)/);
  });

  it('refuses a measured token declared in global.css or another stylesheet, and a mapping in tokens.css or another stylesheet', () => {
    const good = {
      badge: badge([one]),
      others: {},
      global: mapping(names),
      tokens: tokens(
        ['  --danger: #993e3e;', '  --danger-on-tint: #000000;'],
        [],
      ),
    };
    expect(measure(good)).toHaveLength(6);
    expect(() =>
      measure({
        ...good,
        global: `${good.global}:root {\n  --danger-on-tint: #ff0000;\n}\n`,
      }),
    ).toThrow(
      /src\/styles\/global\.css:\d+: --danger-on-tint is declared outside src\/styles\/tokens\.css/,
    );
    expect(() =>
      measure({
        ...good,
        global: `${good.global}:root {\n  --surface : #ff0000;\n}\n`,
      }),
    ).toThrow(/--surface is declared outside/);
    expect(() =>
      measure({
        ...good,
        others: {
          'src/styles/extra.css': `.x {\n  color: red;\n}\n:root {\n  --danger-on-tint: #ff0000;\n}\n`,
        },
      }),
    ).toThrow(
      /src\/styles\/extra\.css:5: --danger-on-tint is declared outside src\/styles\/tokens\.css/,
    );
    expect(() =>
      measure({
        ...good,
        others: {
          'src/styles/extra.css':
            '.x {\n  --color-danger-on-tint: var(--danger);\n}\n',
        },
      }),
    ).toThrow(
      /src\/styles\/extra\.css:2: a colour mapping outside src\/styles\/global\.css's @theme block/,
    );
    expect(() =>
      measure({
        ...good,
        others: {
          'src/styles/extra.css': '.x {\n  --text-color-danger: #ffffff;\n}\n',
        },
      }),
    ).toThrow(/src\/styles\/extra\.css:2: a colour mapping outside/);
    expect(() =>
      measure({
        ...good,
        tokens: good.tokens.replace(
          ':root {\n',
          ':root {\n  --text-color-danger: #ffffff;\n',
        ),
      }),
    ).toThrow(/src\/styles\/tokens\.css:\d+: a colour mapping outside/);
    expect(
      measure({
        ...good,
        others: {
          'src/styles/extra.css': '.x {\n  color: var(--danger-on-tint);\n}\n',
        },
      }),
    ).toHaveLength(6);
    expect(() =>
      measure({
        ...good,
        tokens: `${good.tokens}.x {\n  --color-danger-on-tint: var(--danger-on-tint);\n}\n`,
      }),
    ).toThrow(/src\/styles\/tokens\.css:\d+: a colour mapping outside/);
  });

  it('finds every other stylesheet in the client, at any depth, but the installed and built ones', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'badge-contrast-'));
    try {
      const put = (rel: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
      };
      put(TOKENS, ':root {\n}\n');
      put(GLOBAL, '@theme {\n}\n');
      put('src/pages/deep/page.css', ':root {\n  --danger-on-tint: #f00;\n}\n');
      put('src/top.css', '.x {\n}\n');
      put('src/styles/notcss.ts', 'export {};\n');
      put('at-the-root.css', '.x {\n}\n');
      put('public/served.css', '.x {\n}\n');
      put(
        'node_modules/pkg/pkg.css',
        ':root {\n  --danger-on-tint: #f00;\n}\n',
      );
      put('dist/assets/built.css', ':root {\n  --danger-on-tint: #f00;\n}\n');
      put('coverage/report.css', '.x {\n}\n');
      put('.cache/cached.css', '.x {\n}\n');
      expect(Object.keys(otherStylesheets(root)).sort()).toEqual([
        'at-the-root.css',
        'public/served.css',
        'src/pages/deep/page.css',
        'src/top.css',
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a token no theme declares', () => {
    expect(() =>
      measure({
        badge: badge([one]),
        others: {},
        global: mapping(names),
        tokens: tokens(['  --danger: #993e3e;'], []),
      }),
    ).toThrow(/--danger-on-tint is not declared/);
  });

  it('refuses a token that refers to itself', () => {
    expect(() =>
      measure({
        badge: badge([one]),
        others: {},
        global: mapping(names),
        tokens: tokens(
          [
            '  --danger: #993e3e;',
            '  --danger-on-tint: var(--danger-on-tint);',
          ],
          [],
        ),
      }),
    ).toThrow(/--danger-on-tint refers to itself/);
  });

  it('gives the light theme the dark value of a token it does not declare, and resolves a reference in the theme that reads it', () => {
    // The dark block's --danger-on-tint is var(--x); the light block declares
    // only --x, so the light text is the light --x (white over a dark tint),
    // and the dark text is the dark --x (black over a light tint).
    const measured = measure({
      badge: badge(["  danger: 'bg-danger text-danger-on-tint',"]),
      others: {},
      global: mapping(names),
      tokens: tokens(
        [
          '  --danger: #ffffff;',
          '  --danger-on-tint: var(--x);',
          '  --x: #000000;',
        ],
        ['  --danger: #000000;', '  --x: #ffffff;'],
      ),
    });
    expect(measured).toHaveLength(6);
    for (const m of measured) expect(m.ratio).toBeCloseTo(21, 5);
  });

  it("composites a 15% tint over each surface: the old dark danger badge measures axe-core's 3.92:1 on a card", () => {
    // R783's inversion: text-danger (#e06b6b) on bg-danger/15. Over a card
    // (#1a2633) the tint is #38303b, which axe-core reported at 3.92:1; an
    // untinted card or a wrong alpha scale gives another figure.
    const measured = measure({
      badge: badge(["  danger: 'bg-danger/15 text-danger',"]),
      others: {},
      global: mapping(['danger']),
      tokens: [
        ':root {',
        '  --canvas: #0f1923;',
        '  --surface: #1a2633;',
        '  --surface-raised: #243340;',
        '  --danger: #e06b6b;',
        '}',
        "[data-theme='light'] {",
        '}',
        '',
      ].join('\n'),
    });
    const at = (surface: string) =>
      measured.find(
        (m) =>
          m.theme === 'dark' && m.variant === 'danger' && m.surface === surface,
      );
    expect(at('surface')?.ratio).toBeCloseTo(
      contrast([0xe0, 0x6b, 0x6b], [0x38, 0x30, 0x3b]),
      10,
    );
    expect(at('surface')?.ratio.toFixed(2)).toBe('3.92');
    expect(at('canvas')?.ratio.toFixed(2)).toBe('4.57');
    expect(at('surface-raised')?.ratio.toFixed(2)).toBe('3.36');
  });
});

describe('what the contrast test reads is what CSS and the Badge use (SR57)', () => {
  const USE =
    '      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${variantClasses[variant]}`}';
  const table = [
    'const variantClasses: Record<BadgeVariant, string> = {',
    "  danger: 'bg-danger/15 text-danger-on-tint',",
    '};',
  ];
  const good = {
    badge: [...table, USE, ''].join('\n'),
    others: {},
    global:
      '@theme {\n  --color-danger: var(--danger);\n  --color-danger-on-tint: var(--danger-on-tint);\n}\n',
    tokens:
      ":root {\n  --canvas: #ffffff;\n  --surface: #ffffff;\n  --surface-raised: #ffffff;\n  --danger: #993e3e;\n  --danger-on-tint: #000000;\n}\n[data-theme='light'] {\n}\n",
  };

  it('measures the given texts as they stand', () => {
    expect(measure(good)).toHaveLength(6);
  });

  it.each([
    ['tokens.css', 'tokens', 'src\\/styles\\/tokens\\.css', '\r'],
    ['global.css', 'global', 'src\\/styles\\/global\\.css', '\f'],
  ])(
    'refuses a form feed or carriage return in %s',
    (_label, key, file, char) => {
      expect(() =>
        measure({
          ...good,
          [key]: `${good[key as 'tokens' | 'global']}.x {${char}  --y: 1px;\n}\n`,
        }),
      ).toThrow(
        new RegExp(
          `${file}:\\d+: a form feed or carriage return \\(CSS breaks the line there\\)`,
        ),
      );
    },
  );

  it.each([
    [
      '@import',
      'tokens.css',
      { tokens: `${good.tokens}@import './x.css';\n` },
      'src\\/styles\\/tokens\\.css',
    ],
    [
      '@plugin',
      'another stylesheet',
      { others: { 'src/x.css': "@plugin './p.js';\n" } },
      'src\\/x\\.css',
    ],
    [
      '@config',
      'another stylesheet',
      { others: { 'src/x.css': "@config './c.js';\n" } },
      'src\\/x\\.css',
    ],
    [
      '@reference',
      'another stylesheet',
      { others: { 'src/x.css': "@reference './r.css';\n" } },
      'src\\/x\\.css',
    ],
  ])('refuses %s in %s', (rule, _where, change, file) => {
    expect(() => measure({ ...good, ...change })).toThrow(
      new RegExp(`${file}:\\d+: ${rule} outside src\\/styles\\/global\\.css`),
    );
  });

  it.each([
    [
      'tokens.css',
      { tokens: `${good.tokens}@theme {\n}\n` },
      'src\\/styles\\/tokens\\.css',
    ],
    [
      'another stylesheet',
      { others: { 'src/x.css': '@theme {\n}\n' } },
      'src\\/x\\.css',
    ],
  ])('refuses an @theme block in %s', (_label, change, file) => {
    expect(() => measure({ ...good, ...change })).toThrow(
      new RegExp(
        `${file}:\\d+: an @theme block outside src\\/styles\\/global\\.css`,
      ),
    );
  });

  it.each([
    [
      'an inline theme block',
      '@theme inline {\n}\n',
      'an @theme line not in the accepted form',
    ],
    [
      'a background colour key',
      '.x {\n  --background-color-danger: #e06b6b;\n}\n',
      '--background-color-<name> is read by Tailwind',
    ],
    [
      'an opacity key',
      '.x {\n  --opacity-15: 90%;\n}\n',
      '--opacity-<name> is read by Tailwind',
    ],
  ])('refuses %s in global.css', (_label, extra, message) => {
    expect(() => readMappings('g.css', `${good.global}${extra}`)).toThrow(
      new RegExp(
        `g\\.css:\\d+: ${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      ),
    );
  });

  it.each([
    ['a comment', '/* off\n.x {\n}\n'],
    ['a comment that opens with a slash after it', '/*/ off\n.x {\n}\n'],
  ])('refuses an @theme block inside %s', (_label, before) => {
    const text = `${before}${good.global.trimEnd()}\n*/\n`;
    expect(() => readMappings('g.css', text)).toThrow(
      /g\.css:4: the @theme block opens inside a comment/,
    );
  });

  it('reads an @theme block after closed comments', () => {
    const text = `/* one */\n/* two\n   lines */\n.x {\n}\n${good.global}`;
    expect(readMappings('g.css', text).get('danger')).toBe('danger');
    expect(insideComment('g.css', ['/* a */', 'b'], 1)).toBe(false);
    expect(insideComment('g.css', ['/* a', 'b'], 1)).toBe(true);
    expect(insideComment('g.css', ['/*/ a', 'b'], 1)).toBe(true);
    expect(insideComment('g.css', ['b'], 0)).toBe(false);
    expect(
      insideComment('g.css', ["/* the browser's 'x' url(", '*/', 'b'], 2),
    ).toBe(false);
    expect(insideComment('g.css', ['/* a */ /* b', "  'c' */", 'd'], 2)).toBe(
      false,
    );
  });

  it.each([
    [
      'a dead table in a block comment beside a renamed live one',
      [
        '/*',
        ...table,
        '*/',
        ...table.map((l) => l.replace('variantClasses', 'liveClasses')),
        '  const classes = `${liveClasses[variant]}`;',
      ],
      /a block comment \(a table inside one is not read\)/,
    ],
    [
      'a table no line indexes',
      [...table, '  const classes = `${other[variant]}`;'],
      /variantClasses must be named on two lines/,
    ],
    [
      'a table named on a third line',
      [...table, USE, '// variantClasses'],
      /variantClasses must be named on two lines/,
    ],
    [
      'a carriage return',
      [...table, `${USE}\r`],
      /a form feed or carriage return/,
    ],
  ])('refuses Badge.tsx with %s', (_label, badgeLines, message) => {
    expect(() =>
      measure({ ...good, badge: [...badgeLines, ''].join('\n') }),
    ).toThrow(message);
    expect(() =>
      badgeTableIsLive('b.tsx', [...badgeLines, ''].join('\n')),
    ).toThrow(message);
  });

  it("accepts the tree's own Badge.tsx", () => {
    expect(() =>
      badgeTableIsLive(BADGE, fs.readFileSync(path.join(ROOT, BADGE), 'utf-8')),
    ).not.toThrow();
  });
});

describe('the strings, imports and use the contrast test reads past (SR57)', () => {
  const theme = '@theme {\n  --color-danger: var(--danger);\n}\n';
  it.each([
    [
      'a string',
      ".a::before {\n  content: '/*';\n}\n.b {\n  color: red; /*/\n}\n",
    ],
    ['a double-quoted string', '.a::before {\n  content: "x/*";\n}\n'],
    ['an unquoted url', '.a {\n  background: url(a/*b);\n}\n'],
  ])('refuses a comment opening after %s on its line', (_label, before) => {
    expect(() => readMappings('g.css', `${before}${theme}*/\n`)).toThrow(
      /g\.css:\d+: a comment opening after a string or url\( on its line/,
    );
  });

  it.each([
    [
      'a prefix',
      "@import 'tailwindcss' prefix(tw);",
      'an @import line not in an accepted form',
    ],
    [
      'a condition on tokens.css',
      "@import './tokens.css' screen;",
      'an @import line not in an accepted form',
    ],
    [
      'a package stylesheet',
      "@import 'some-package/theme.css';",
      'an @import line not in an accepted form',
    ],
    [
      'a configuration',
      "@config './tailwind.config.js';",
      '@config hands Tailwind what this test does not read',
    ],
    [
      'a plugin',
      "@plugin './p.js';",
      '@plugin hands Tailwind what this test does not read',
    ],
    [
      'a reference',
      "@reference 'some-package/theme.css';",
      '@reference hands Tailwind what this test does not read',
    ],
  ])('refuses %s in global.css', (_label, line, message) => {
    expect(() => readMappings('g.css', `${line}\n${theme}`)).toThrow(
      new RegExp(
        `g\\.css:1: ${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      ),
    );
  });

  it('accepts the two imports global.css has', () => {
    const text = `@import 'tailwindcss';\n@import './tokens.css';\n.x {\n}\n${theme}`;
    expect(readMappings('g.css', text).get('danger')).toBe('danger');
  });

  it.each([
    [
      'a use outside the className line',
      '  console.log(`${variantClasses[variant]}`);',
    ],
    [
      'a second colour class beside the table',
      '      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium text-danger ${variantClasses[variant]}`}',
    ],
    [
      "a caller's className after the table, as before R813.4",
      '      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${variantClasses[variant]} ${className}`}',
    ],
    [
      'an opacity class beside the table',
      '      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium opacity-50 ${variantClasses[variant]}`}',
    ],
  ])('refuses Badge.tsx with %s', (_label, use) => {
    const text = [
      'const variantClasses: Record<BadgeVariant, string> = {',
      "  danger: 'bg-danger/15 text-danger-on-tint',",
      '};',
      use,
      '',
    ].join('\n');
    expect(() => badgeTableIsLive('b.tsx', text)).toThrow(
      /variantClasses must be named on two lines, the table's opening and the span's className line/,
    );
  });
});

describe('no stylesheet names a Badge class (SR57)', () => {
  const sources = {
    badge: [
      'const variantClasses: Record<BadgeVariant, string> = {',
      "  danger: 'bg-danger/15 text-danger-on-tint',",
      '};',
      '      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${variantClasses[variant]}`}',
      '',
    ].join('\n'),
    others: {},
    global:
      '@theme {\n  --color-danger: var(--danger);\n  --color-danger-on-tint: var(--danger-on-tint);\n}\n',
    tokens:
      ":root {\n  --canvas: #ffffff;\n  --surface: #ffffff;\n  --surface-raised: #ffffff;\n  --danger: #993e3e;\n  --danger-on-tint: #000000;\n}\n[data-theme='light'] {\n}\n",
  };

  it.each([
    [
      'global',
      'a utility',
      '@utility text-danger-on-tint {\n  color: #fff;\n}\n',
      'src\\/styles\\/global\\.css',
      'text-danger-on-tint',
    ],
    [
      'global',
      'a rule',
      '.text-danger-on-tint {\n  color: #fff;\n}\n',
      'src\\/styles\\/global\\.css',
      'text-danger-on-tint',
    ],
    [
      'tokens',
      'a rule for the background',
      '.bg-danger {\n  opacity: 1;\n}\n',
      'src\\/styles\\/tokens\\.css',
      'bg-danger',
    ],
  ])('refuses %s stylesheet naming %s', (key, _what, extra, file, name) => {
    expect(() =>
      measure({
        ...sources,
        [key]: `${sources[key as 'global' | 'tokens']}${extra}`,
      }),
    ).toThrow(new RegExp(`${file}:\\d+: names the Badge's class ${name}`));
  });

  it.each([
    ['a layout class', '.text-xs {\n  color: red;\n}\n', 'text-xs'],
    [
      'another layout class',
      '@utility font-medium {\n  opacity: 0.4;\n}\n',
      'font-medium',
    ],
    [
      'a class after a near miss on its line',
      '.bg-danger-x, .bg-danger {\n  opacity: 1;\n}\n',
      'bg-danger',
    ],
  ])('refuses a stylesheet naming %s', (_label, extra, name) => {
    expect(() =>
      measure({ ...sources, others: { 'src/x.css': extra } }),
    ).toThrow(new RegExp(`src\\/x\\.css:1: names the Badge's class ${name}`));
  });

  it.each([
    ['a functional text utility', '@utility text-* {\n  opacity: 0.4;\n}\n'],
    [
      'a functional background utility',
      '@utility bg-* {\n  opacity: 0.4;\n}\n',
    ],
    ['an indented utility', '  @utility x {\n}\n'],
  ])('refuses %s', (_label, extra) => {
    expect(() =>
      measure({ ...sources, others: { 'src/x.css': extra } }),
    ).toThrow(/src\/x\.css:1: an @utility line not in the accepted form/);
  });

  it('accepts a static utility of another name', () => {
    expect(
      measure({
        ...sources,
        global: `${sources.global}@utility scrollbar-hide {\n  scrollbar-width: none;\n}\n`,
      }),
    ).toHaveLength(6);
  });

  it('refuses another stylesheet naming a Badge class', () => {
    expect(() =>
      measure({
        ...sources,
        others: {
          'src/x.css': '.a .text-danger-on-tint {\n  color: red;\n}\n',
        },
      }),
    ).toThrow(/src\/x\.css:1: names the Badge's class text-danger-on-tint/);
  });

  it.each([
    ['a longer class', '.text-danger-on-tint-x {\n  color: red;\n}\n'],
    [
      'a token reference',
      '.x {\n  color: var(--text-danger-on-tint-y, red);\n  border-color: var(--bg-danger);\n}\n',
    ],
    ['a prefixed name', '.my-bg-danger {\n  color: red;\n}\n'],
  ])('accepts %s', (_label, extra) => {
    expect(
      measure({ ...sources, others: { 'src/x.css': extra } }),
    ).toHaveLength(6);
  });
});

describe("a text colour's own theme line (R840.1)", () => {
  const theme = (line: string) => `@theme {\n${line}\n}\n`;

  it('reads the line, and measures a Badge by the token it names', () => {
    const line = '  --text-color-danger: var(--danger-on-tint);';
    expect(readTextMappings('g.css', theme(line))).toEqual(
      new Map([['danger', 'danger-on-tint']]),
    );
    const danger = (src: Sources) =>
      measure(src)
        .filter((m) => m.variant === 'danger')
        .map((m) => m.ratio);
    const own = {
      badge: read(BADGE),
      global: read(GLOBAL),
      tokens: read(TOKENS),
      others: {},
    };
    expect(own.global).toContain(`${line}\n`);
    const base = {
      ...own,
      badge: own.badge.replace('text-danger-on-tint', 'text-danger'),
    };
    expect(base.badge).not.toBe(own.badge);
    expect(danger(base)).toEqual(danger(own));
    const without = { ...base, global: base.global.replace(`${line}\n`, '') };
    expect(Math.min(...danger(without))).toBeLessThan(4.5);
  });

  it.each([
    [
      'a line outside the theme',
      `${theme('')}.x {\n  --text-color-danger: var(--danger-on-tint);\n}\n`,
      'g.css:5: a text colour outside the @theme block',
    ],
    [
      'a literal colour',
      theme('  --text-color-danger: #e06b6b;'),
      'g.css:2: not a text colour in the accepted form',
    ],
    [
      'a name R840.1 does not give',
      theme('  --text-color-danger-on-tint: var(--danger);'),
      'g.css:2: not a text colour in the accepted form',
    ],
    [
      'a comment that holds the key',
      theme('  /* --text-color-danger: var(--danger); */'),
      'g.css:2: not a text colour in the accepted form',
    ],
    [
      'a name set twice',
      theme(
        '  --text-color-info: var(--info);\n  --text-color-info: var(--info);',
      ),
      'g.css:3: --text-color-info set twice',
    ],
  ])('refuses %s', (_label, text, message) => {
    expect(() => readTextMappings('g.css', text)).toThrow(message);
  });
});
