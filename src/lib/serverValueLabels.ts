import type { TFunction } from 'i18next';
import type {
  FeedbackStatus,
  FeedbackType,
  SubscriptionTier,
} from '../types/generated.ts';
import { ownValue } from './ownValue.ts';

// Text for the values the server sends as an enum's name, for the pages that
// share one. Each map is keyed on the value's generated type, so the type
// check fails when the server adds a value until it has a key; a value this
// build does not know (a cached bundle after the server adds one) is drawn
// as it came.

export function tierText(t: TFunction, tier: string): string {
  const labels: Record<SubscriptionTier, string> = {
    Free: t('tiers.free'),
    Starter: t('tiers.starter'),
    Core: t('tiers.core'),
    Creator: t('tiers.creator'),
    GodMode: t('tiers.godMode'),
  };
  return ownValue(labels, tier) ?? tier;
}

export function feedbackTypeText(t: TFunction, type: string): string {
  const labels: Record<FeedbackType, string> = {
    Bug: t('admin.feedbackTypeBug'),
    FeatureRequest: t('admin.feedbackTypeFeatureRequest'),
    Frustration: t('admin.feedbackTypeFrustration'),
    Praise: t('admin.feedbackTypePraise'),
    General: t('admin.feedbackTypeGeneral'),
  };
  return ownValue(labels, type) ?? type;
}

export function feedbackStatusText(t: TFunction, status: string): string {
  const labels: Record<FeedbackStatus, string> = {
    New: t('admin.feedbackStatusNew'),
    Acknowledged: t('admin.feedbackStatusAcknowledged'),
    Resolved: t('admin.feedbackStatusResolved'),
    Wontfix: t('admin.feedbackStatusWontfix'),
  };
  return ownValue(labels, status) ?? status;
}

/** The reason the server stores in place of a deleted user's own, which
 *  `client/scripts/test_anonymised_reason.py` holds equal to the server's. */
export const ANONYMISED_REASON = '[Anonymised — user deleted]';
