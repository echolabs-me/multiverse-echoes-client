import { useTranslation } from 'react-i18next';
import { LegalDocument } from '../components/LegalDocument.tsx';

/**
 * PrivacyPolicyPage — renders the structured Privacy Policy JSON via
 * LegalDocument. Source of truth is `src/content/legal/privacy.{locale}.json`.
 */
export function PrivacyPolicyPage() {
  const { t } = useTranslation();
  return (
    <LegalDocument
      docName="privacy"
      metaDescription={t('common.legalMetaDescPrivacy')}
    />
  );
}
