import { useTranslation } from 'react-i18next';
import { LegalDocument } from '../components/LegalDocument.tsx';

/**
 * AccessibilityPage — renders the structured Accessibility Statement via
 * LegalDocument. Source of truth is `src/content/legal/accessibility.{locale}.json`.
 */
export function AccessibilityPage() {
  const { t } = useTranslation();
  return (
    <LegalDocument
      docName="accessibility"
      metaDescription={t('common.legalMetaDescAccessibility')}
    />
  );
}
