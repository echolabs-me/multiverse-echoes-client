import { useTranslation } from 'react-i18next';
import { LegalDocument } from '../components/LegalDocument.tsx';

/**
 * TermsPage — renders the structured Terms of Service JSON via LegalDocument.
 * Source of truth is `src/content/legal/terms.{locale}.json`; LegalDocument
 * handles lazy-loading, fallback, and markdown-inline rendering.
 */
export function TermsPage() {
  const { t } = useTranslation();
  return (
    <LegalDocument
      docName="terms"
      metaDescription={t('common.legalMetaDescTerms')}
    />
  );
}
