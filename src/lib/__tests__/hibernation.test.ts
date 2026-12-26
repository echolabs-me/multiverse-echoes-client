import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  echoDeletionDate,
  isEchoHibernated,
  isShardArchived,
  shardDeletionDate,
} from '../hibernation.ts';
import { HIBERNATION_GRACE_DAYS } from '../../constants/retention.ts';

const hibernated = (hibernated_at: string | null) => ({
  status: 'Hibernated',
  hibernated_at,
});

// A day on which none of the dates below is past.
beforeEach(() => {
  vi.setSystemTime(new Date('2026-02-01T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('echoDeletionDate', () => {
  it('returns 90 days after hibernated_at for a hibernated Echo', () => {
    const hibernatedAt = '2026-01-15T12:00:00Z';
    const result = echoDeletionDate(hibernated(hibernatedAt));
    const expected = new Date('2026-04-15T12:00:00Z');
    expect(result).not.toBeNull();
    expect(result?.getTime()).toBe(expected.getTime());
  });

  it('uses the HIBERNATION_GRACE_DAYS constant as the offset', () => {
    const hibernatedAt = '2026-01-01T00:00:00Z';
    const result = echoDeletionDate(hibernated(hibernatedAt));
    const diffMs = result!.getTime() - new Date(hibernatedAt).getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    expect(diffDays).toBe(HIBERNATION_GRACE_DAYS);
  });

  it('returns now for an Echo still there past its 90 days', () => {
    const now = new Date('2026-04-20T08:00:00Z');
    vi.setSystemTime(now);
    expect(echoDeletionDate(hibernated('2026-01-15T12:00:00Z'))).toEqual(now);
  });

  it('returns null when hibernated_at is null', () => {
    expect(echoDeletionDate(hibernated(null))).toBeNull();
  });

  it.each(['Active', 'Quarantined', 'Travelling'])(
    'returns null for an Echo that is %s, whatever its stamp',
    (status) => {
      const echo = { status, hibernated_at: '2026-01-15T12:00:00Z' };
      expect(echoDeletionDate(echo)).toBeNull();
    },
  );

  it('returns null when hibernated_at is not a parseable date', () => {
    expect(echoDeletionDate(hibernated('not-a-date'))).toBeNull();
  });
});

describe('isEchoHibernated', () => {
  it('returns true when the status is Hibernated', () => {
    expect(isEchoHibernated({ status: 'Hibernated' })).toBe(true);
  });

  it.each(['Active', 'Quarantined', 'Travelling'])(
    'returns false when the status is %s',
    (status) => {
      expect(isEchoHibernated({ status })).toBe(false);
    },
  );
});

describe('isShardArchived', () => {
  it('returns true when provisioning_type is exactly "Archived"', () => {
    expect(isShardArchived({ provisioning_type: 'Archived' })).toBe(true);
  });

  it('returns false when provisioning_type is "Included"', () => {
    expect(isShardArchived({ provisioning_type: 'Included' })).toBe(false);
  });

  it('returns false when provisioning_type is "PaidAddon"', () => {
    expect(isShardArchived({ provisioning_type: 'PaidAddon' })).toBe(false);
  });
});

describe('shardDeletionDate', () => {
  it('parses a valid ISO timestamp into a Date at the same instant', () => {
    const iso = '2026-07-15T09:30:00Z';
    const result = shardDeletionDate(iso);
    expect(result).not.toBeNull();
    expect(result?.getTime()).toBe(new Date(iso).getTime());
  });

  it('returns now for a Shard still there past its expiry', () => {
    const now = new Date('2026-07-20T08:00:00Z');
    vi.setSystemTime(now);
    expect(shardDeletionDate('2026-07-15T09:30:00Z')).toEqual(now);
  });

  it('returns null when archive_expires_at is null', () => {
    expect(shardDeletionDate(null)).toBeNull();
  });

  it('returns null when archive_expires_at is undefined', () => {
    expect(shardDeletionDate(undefined)).toBeNull();
  });

  it('returns null when archive_expires_at is un-parseable', () => {
    expect(shardDeletionDate('not-a-date')).toBeNull();
  });
});
