/**
 * The theme gives `text-<colour>` its on-tint value and leaves the colour's
 * fills and borders as they are (R840.1). Compiled with the installed
 * Tailwind from `global.css`'s own `@theme` block, so an upgrade that drops
 * the `--text-color-*` names fails here.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { compile } from 'tailwindcss';

const css = fs.readFileSync(
  path.resolve(__dirname, '../src/styles/global.css'),
  'utf8',
);
const theme = /^@theme\s*\{\n[\s\S]*?^\}$/m.exec(css)?.[0] ?? '';

const COLOURS = ['success', 'warning', 'danger', 'info', 'accent'];
let built = '';

/** What a class's rule declares, with the theme's variables followed to the
 *  token they name. */
function draws(className: string): string {
  const rule = new RegExp(`\\.${className} \\{\\s*([^}]*?)\\s*\\}`).exec(built);
  let value = rule?.[1] ?? `no rule for ${className}`;
  for (;;) {
    const next = value.replace(
      /var\((--(?:text-)?color-[a-z-]+)\)/,
      (whole, name: string) =>
        new RegExp(`${name}: ([^;]+);`).exec(built)?.[1] ??
        `undefined ${whole}`,
    );
    if (next === value) return value;
    value = next;
  }
}

beforeAll(async () => {
  expect(theme).toContain('--color-accent: var(--accent);');
  const compiler = await compile(`${theme}\n@tailwind utilities;`);
  built = compiler.build(
    COLOURS.flatMap((c) => [`text-${c}`, `bg-${c}`, `border-${c}`]).concat(
      'text-accent-hover',
      'bg-accent-hover',
    ),
  );
});

describe('the theme lines for text', () => {
  it.each(COLOURS)('text-%s draws the on-tint token', (c) => {
    expect(draws(`text-${c}`)).toBe(`color: var(--${c}-on-tint);`);
  });

  it.each(COLOURS)('bg-%s and border-%s draw the base colour', (c) => {
    expect(draws(`bg-${c}`)).toBe(`background-color: var(--${c});`);
    expect(draws(`border-${c}`)).toBe(`border-color: var(--${c});`);
  });

  it('text-accent-hover draws the primary text, and its fill the hover colour', () => {
    expect(draws('text-accent-hover')).toBe('color: var(--text-primary);');
    expect(draws('bg-accent-hover')).toBe(
      'background-color: var(--accent-hover);',
    );
  });
});
