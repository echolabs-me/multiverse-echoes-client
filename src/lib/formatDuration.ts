const UNITS = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1],
] as const;

/**
 * `ms` as its largest unit and the next one down ("2d 3h" in English), each
 * in `locale`'s own narrow form, joined as `locale` joins units. The second
 * part is drawn at zero too, so a countdown keeps its width; a time that has
 * run out is zero seconds.
 */
export function formatDuration(ms: number, locale: string): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const first = UNITS.findIndex(([, size]) => total >= size);
  const start = first === -1 ? UNITS.length - 1 : first;
  const parts = UNITS.slice(start, start + 2).map(([unit, size], i) => {
    const within = i === 0 ? total : total % UNITS[start][1];
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit,
      unitDisplay: 'narrow',
    }).format(Math.floor(within / size));
  });
  return new Intl.ListFormat(locale, { type: 'unit', style: 'narrow' }).format(
    parts,
  );
}
