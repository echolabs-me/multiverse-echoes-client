import type { TFunction } from 'i18next';
import type {
  DunningPhase,
  EchoStatus,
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

export function echoStatusText(t: TFunction, status: string): string {
  const labels: Record<EchoStatus, string> = {
    Active: t('echoStatus.active'),
    Travelling: t('echoStatus.travelling'),
    Hibernated: t('echoStatus.hibernated'),
    Quarantined: t('echoStatus.quarantined'),
    Deleted: t('echoStatus.deleted'),
  };
  return ownValue(labels, status) ?? status;
}

export function dunningPhaseText(t: TFunction, phase: string): string {
  const labels: Record<DunningPhase, string> = {
    active: t('admin.billing.dunning.phase.active'),
    renewal_pending: t('admin.billing.dunning.phase.renewalPending'),
    renewal_imminent: t('admin.billing.dunning.phase.renewalImminent'),
    grace_period: t('admin.billing.dunning.phase.gracePeriod'),
    lapsed: t('admin.billing.dunning.phase.lapsed'),
  };
  return ownValue(labels, phase) ?? phase;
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

/** The part of a built-in shard's locale key its name makes. */
function shardSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '-');
}

/** A shard's name: a built-in one's from the locale files, a user's own as
 *  they wrote it, one that shares a built-in's name included. Every built-in
 *  is Public, and no user's own is. */
export function shardNameText(
  t: TFunction,
  shard: { name: string; shard_type: string },
): string {
  if (shard.shard_type !== 'Public') return shard.name;
  return t(`shardNames.${shardSlug(shard.name)}`, { defaultValue: shard.name });
}

/** A shard's description, told apart as `shardNameText` tells its name. */
export function shardDescriptionText(
  t: TFunction,
  shard: { name: string; shard_type: string; description: string },
): string {
  if (shard.shard_type !== 'Public') return shard.description;
  return t(`shardDescriptions.${shardSlug(shard.name)}`, {
    defaultValue: shard.description,
  });
}

/** The reason the server stores in place of a deleted user's own, which
 *  `client/scripts/test_anonymised_reason.py` holds equal to the server's. */
export const ANONYMISED_REASON = '[Anonymised — user deleted]';
