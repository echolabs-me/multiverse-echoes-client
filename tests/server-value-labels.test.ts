import { describe, it, expect } from 'vitest';
import i18next from 'i18next';
import en from '../src/locales/en.json';
import { ownValue } from '../src/lib/ownValue.ts';
import { getMoodPalette } from '../src/hooks/useMoodAtmosphere.ts';
import {
  dunningPhaseText,
  echoStatusText,
  feedbackStatusText,
  feedbackTypeText,
  tierText,
} from '../src/lib/serverValueLabels.ts';
import { getMoodColor } from '../src/lib/moodColor.ts';
import { getMoodLabel } from '../src/lib/moodLabel.ts';

/**
 * R839.2 and R839.3: a value the server sends is drawn through its own key,
 * and a lookup by such a value reads only its map's own keys. Each key is
 * worded apart from the server's value, so a value drawn raw fails.
 */

const bundle = structuredClone(en);
Object.assign(bundle.tiers, {
  free: '«free»',
  starter: '«starter»',
  core: '«core»',
  creator: '«creator»',
  godMode: '«god»',
});
Object.assign(bundle.admin, {
  feedbackTypeBug: '«bug»',
  feedbackTypeFeatureRequest: '«feature»',
  feedbackTypeFrustration: '«frustration»',
  feedbackTypePraise: '«praise»',
  feedbackTypeGeneral: '«general»',
  feedbackStatusNew: '«new»',
  feedbackStatusAcknowledged: '«acknowledged»',
  feedbackStatusResolved: '«resolved»',
  feedbackStatusWontfix: '«wontfix»',
});
Object.assign(bundle.echoStatus, {
  active: '«active»',
  travelling: '«travelling»',
  hibernated: '«hibernated»',
  quarantined: '«quarantined»',
  deleted: '«deleted»',
});
Object.assign(bundle.admin.billing.dunning.phase, {
  active: '«current»',
  renewalPending: '«pending»',
  renewalImminent: '«imminent»',
  gracePeriod: '«grace»',
  lapsed: '«lapsed»',
});
const instance = i18next.createInstance();
void instance.init({
  resources: { en: { translation: bundle } },
  lng: 'en',
  interpolation: { escapeValue: false },
});
const t = instance.t;

const INHERITED = ['constructor', '__proto__', 'toString'];

describe('ownValue (R839.3)', () => {
  it("answers the map's own value", () => {
    expect(ownValue({ a: 1 }, 'a')).toBe(1);
  });

  it.each([...INHERITED, 'missing', ''])('answers undefined for %j', (key) => {
    expect(ownValue({ a: 1 }, key)).toBeUndefined();
  });
});

describe('the shared labels (R839.2)', () => {
  it.each([
    [
      'tier',
      tierText,
      {
        Free: '«free»',
        Starter: '«starter»',
        Core: '«core»',
        Creator: '«creator»',
        GodMode: '«god»',
      },
    ],
    [
      'Echo status',
      echoStatusText,
      {
        Active: '«active»',
        Travelling: '«travelling»',
        Hibernated: '«hibernated»',
        Quarantined: '«quarantined»',
        Deleted: '«deleted»',
      },
    ],
    [
      'dunning phase',
      dunningPhaseText,
      {
        active: '«current»',
        renewal_pending: '«pending»',
        renewal_imminent: '«imminent»',
        grace_period: '«grace»',
        lapsed: '«lapsed»',
      },
    ],
    [
      'feedback type',
      feedbackTypeText,
      {
        Bug: '«bug»',
        FeatureRequest: '«feature»',
        Frustration: '«frustration»',
        Praise: '«praise»',
        General: '«general»',
      },
    ],
    [
      'feedback status',
      feedbackStatusText,
      {
        New: '«new»',
        Acknowledged: '«acknowledged»',
        Resolved: '«resolved»',
        Wontfix: '«wontfix»',
      },
    ],
  ] as const)('draw each %s through its key', (_, text, labels) => {
    const drawn = Object.fromEntries(
      Object.keys(labels).map((value) => [value, text(t, value)]),
    );
    expect(drawn).toEqual(labels);
  });

  it.each([...INHERITED, 'Patron'])(
    'draw %s, which no map holds, as the server sent it',
    (value) => {
      expect([
        tierText(t, value),
        echoStatusText(t, value),
        dunningPhaseText(t, value),
        feedbackTypeText(t, value),
        feedbackStatusText(t, value),
      ]).toEqual([value, value, value, value, value]);
    },
  );
});

describe('a mood no map holds (R839.3)', () => {
  it.each([
    ['constructor', 'Constructor'],
    ['__proto__', '__proto__'],
    ['toString', 'Tostring'],
  ])('%s takes the neutral colour and is drawn as %s', (mood, text) => {
    expect(getMoodColor(mood)).toBe(getMoodColor('neutral'));
    expect(getMoodPalette(mood)).toBe(getMoodPalette('neutral'));
    expect(getMoodLabel(mood)).toBe(text);
  });

  it('starts with a capital when its first letter is two UTF-16 units', () => {
    // Deseret small long I, twice; the first becomes its capital.
    expect(getMoodLabel('\u{10428}\u{10428}')).toBe('\u{10400}\u{10428}');
  });
});
