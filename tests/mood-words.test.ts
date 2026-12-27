import { describe, it, expect } from 'vitest';
import { getRandomHint } from '../src/lib/activityHints.ts';
import { getMoodColor } from '../src/lib/moodColor.ts';
import { getMoodLabel, moodOf, type Mood } from '../src/lib/moodLabel.ts';
import { getMoodPalette } from '../src/hooks/useMoodAtmosphere.ts';
import en from '../src/locales/en.json';

/**
 * R873.2: a mood's other words stand in one table, so the word drawn, the
 * colour and the hint of one Echo agree. Every word that any of the three
 * tables before it held is here.
 */
const WORDS: Record<string, Mood> = {
  happy: 'happy',
  joyful: 'happy',
  content: 'content',
  satisfied: 'content',
  hopeful: 'content',
  grateful: 'content',
  sad: 'sad',
  lonely: 'sad',
  sorrowful: 'sad',
  melancholy: 'melancholy',
  nostalgic: 'melancholy',
  angry: 'angry',
  frustrated: 'angry',
  irritated: 'angry',
  conflict: 'angry',
  anxious: 'anxious',
  nervous: 'anxious',
  worried: 'anxious',
  tense: 'anxious',
  restless: 'restless',
  calm: 'calm',
  peaceful: 'calm',
  serene: 'calm',
  relaxed: 'calm',
  excited: 'excited',
  energetic: 'excited',
  elated: 'excited',
  enthusiastic: 'excited',
  determined: 'excited',
  contemplative: 'contemplative',
  curious: 'contemplative',
  reflective: 'contemplative',
  thoughtful: 'contemplative',
  pensive: 'contemplative',
  neutral: 'neutral',
  bored: 'neutral',
  indifferent: 'neutral',
};

/** The mood a surface shows when it has nothing of its own for one. */
const shown = (mood: Mood): Exclude<Mood, 'restless'> =>
  mood === 'restless' ? 'neutral' : mood;

describe('the one table of moods (R873.2)', () => {
  it.each(Object.entries(WORDS))(
    '%s is %s in its word, its colours and its hint',
    (word, mood) => {
      expect(moodOf(word)).toBe(mood);
      expect(moodOf(` ${word.toUpperCase()} `)).toBe(mood);
      expect(getMoodLabel(word)).toBe(en.moods[mood]);
      expect(getMoodPalette(word)).toBe(getMoodPalette(shown(mood)));
      expect(getMoodColor(` ${word} `)).toBe(getMoodColor(shown(mood)));
      expect(Object.values(en.activityHints[shown(mood)])).toContain(
        getRandomHint(word),
      );
    },
  );

  it('shows a word it lacks without the space around it', () => {
    expect(getMoodLabel(' bittersweet ')).toBe('Bittersweet');
  });

  // Calm and contemplative share their colours and move at their own speeds.
  it('draws no two moods alike, restless as neutral apart', () => {
    const moods = new Set(Object.values(WORDS).map(shown));
    const drawn = [...moods].map((mood) =>
      JSON.stringify(getMoodPalette(mood)),
    );
    expect(new Set(drawn).size).toBe(10);
  });

  it('still finds a mood inside a longer word, for its colour alone', () => {
    expect(moodOf('bittersweet and calm')).toBeUndefined();
    expect(getMoodPalette(' Bittersweet and calm ')).toBe(
      getMoodPalette('calm'),
    );
  });
});
