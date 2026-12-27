import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../lib/format.ts';

interface WaitlistCountProps {
  /** How many people wait, or `null` while that is not known. */
  count: number | null;
  /** The number's colour. */
  className: string;
}

/**
 * How many people wait, as a large number over the sentence that says it. A
 * screen reader is given the sentence alone, which holds the number.
 */
export function WaitlistCount({ count, className }: WaitlistCountProps) {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-2">
      <p className={`text-4xl font-light ${className}`} aria-hidden="true">
        {count !== null ? formatNumber(count, i18n.language) : '—'}
      </p>
      <p className="text-sm text-(--text-secondary)">
        {count !== null
          ? t('website.social.waitlistCount', { count })
          : t('website.social.waitlistCountUnknown')}
      </p>
    </div>
  );
}
