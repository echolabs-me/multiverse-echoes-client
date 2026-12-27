/**
 * Map an engine mood string to its i18n-translated display label.
 *
 * Engine moods are free-form English strings from the LLM. This normalises
 * common synonyms to the canonical keys defined in `moods.*` locale entries,
 * then returns the translated label via `i18next.t()`.
 *
 * If the mood doesn't match any known synonym, the engine's own word is
 * returned, without the space around it, its first letter capital and the
 * rest lower case, so a mood the LLM invents still reads as a label.
 *
 * This is the app's one table of other words for a mood: the page's
 * colours (`useMoodAtmosphere.ts`), the accent (`moodColor.ts`), the portrait
 * (`EchoPortrait3D.tsx`) and the hints (`activityHints.ts`) read it too.
 * A story export has the same table (`MOOD_ALIASES` in
 * `crates/api/src/routes/data_export.rs`), and its test reads this one.
 */
import i18n from '../i18n';
import { firstGraphemes } from './firstGrapheme.ts';
import { ownValue } from './ownValue.ts';

/** The moods the app has a word for, each a key of `moods.*`. */
export type Mood =
  | 'happy'
  | 'content'
  | 'sad'
  | 'melancholy'
  | 'angry'
  | 'anxious'
  | 'restless'
  | 'calm'
  | 'excited'
  | 'contemplative'
  | 'neutral';

const MOOD_ALIASES: Record<string, Mood> = {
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

/** The mood an engine's word stands for, whatever its capitals and the space
 *  around it, or `undefined` for a word no line above holds. */
export function moodOf(word: string): Mood | undefined {
  return ownValue(MOOD_ALIASES, word.trim().toLowerCase());
}

export function getMoodLabel(mood: string): string {
  const key = moodOf(mood);
  if (key) {
    return i18n.t(`moods.${key}`);
  }
  // Graceful fallback: capitalise unknown mood
  const word = mood.trim();
  const first = firstGraphemes(word, 1);
  return first.toUpperCase() + word.slice(first.length).toLowerCase();
}
