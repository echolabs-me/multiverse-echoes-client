/**
 * Currency + numeric formatting helpers.
 *
 * Sister module to `formatDate.ts`. These helpers do NOT read from
 * `i18n.language`: each takes its locale as an argument. `formatNumber`
 * requires the app's. The currency helpers default to `en-US`: cents →
 * dollars is an admin-dashboard concern (always USD; per ME-MIS-001 §1.1
 * the platform's pricing-page SSOT is USD-denominated), but the digit
 * grouping and decimal separator should follow the caller's intent.
 */

import { intlLocale } from './formatDate.ts';

/** A whole number as the app's language writes it. `appLocale` is
 *  `i18n.language`: with no locale, `toLocaleString()` takes the browser's. */
export function formatNumber(value: number, appLocale: string): string {
  return new Intl.NumberFormat(intlLocale(appLocale)).format(value);
}

/**
 * Format a USD amount expressed in integer cents.
 *
 * Negative inputs render with the locale's negative-currency convention
 * (e.g. `-$123.45` in `en-US`, `-123,45 $` in `de-DE` for USD).
 * Zero renders as `$0.00`.
 *
 * `cents` is treated as an integer; fractional cent inputs are rounded
 * by `Intl.NumberFormat` per its own rounding behaviour (banker's
 * rounding on most engines). Callers should pass integer cents.
 * `fractionDigits` is 2 unless a caller shows whole dollars.
 */
export function formatUsdCents(
  cents: number,
  locale: string = 'en-US',
  fractionDigits: number = 2,
): string {
  const dollars = cents / 100;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(dollars);
}

/** The sign a locale writes for US dollars, as the browser formats it. */
export function usdSign(locale: string = 'en-US'): string {
  return (
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? ''
  );
}
