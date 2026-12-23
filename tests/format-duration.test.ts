import { describe, it, expect } from 'vitest';
import { formatDuration } from '../src/lib/formatDuration.ts';

/**
 * R839.4: a duration's units and the way they are joined are the locale's
 * own. Each expectation is what `Intl` answers for the same parts, so the
 * test holds whatever wording the runtime's locale data has; that the units
 * are not always the English letters is asserted by itself.
 */

const S = 1000;
const M = 60 * S;
const H = 60 * M;
const D = 24 * H;

type Part = [number, 'day' | 'hour' | 'minute' | 'second'];

function intl(locale: string, parts: Part[]): string {
  return new Intl.ListFormat(locale, { type: 'unit', style: 'narrow' }).format(
    parts.map(([value, unit]) =>
      new Intl.NumberFormat(locale, {
        style: 'unit',
        unit,
        unitDisplay: 'narrow',
      }).format(value),
    ),
  );
}

describe.each(['en', 'de', 'ja', 'ar'])('formatDuration in %s', (locale) => {
  it.each<[string, number, Part[]]>([
    [
      'days and hours',
      2 * D + 3 * H + 59 * M,
      [
        [2, 'day'],
        [3, 'hour'],
      ],
    ],
    [
      'a whole day',
      D,
      [
        [1, 'day'],
        [0, 'hour'],
      ],
    ],
    [
      'just under a day',
      D - 1,
      [
        [23, 'hour'],
        [59, 'minute'],
      ],
    ],
    [
      'hours and minutes',
      5 * H + 7 * M,
      [
        [5, 'hour'],
        [7, 'minute'],
      ],
    ],
    [
      'minutes and seconds',
      4 * M + 9 * S,
      [
        [4, 'minute'],
        [9, 'second'],
      ],
    ],
    ['seconds', 42 * S + 999, [[42, 'second']]],
    ['zero', 0, [[0, 'second']]],
    ['a time that has run out', -5 * S, [[0, 'second']]],
  ])('%s', (_, ms, parts) => {
    expect(formatDuration(ms, locale)).toBe(intl(locale, parts));
  });
});

it('does not write English units in every locale', () => {
  expect(formatDuration(2 * D + 3 * H, 'ja')).not.toBe(
    formatDuration(2 * D + 3 * H, 'en'),
  );
});
