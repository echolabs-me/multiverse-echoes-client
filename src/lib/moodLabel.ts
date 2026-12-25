/**
 * Map an engine mood string to its i18n-translated display label.
 *
 * Engine moods are free-form English strings from the LLM. This normalises
 * common synonyms to the canonical keys defined in `moods.*` locale entries,
 * then returns the translated label via `i18next.t()`.
 *
 * If the mood doesn't match any known synonym, the raw string is returned
 * with its first letter capitalised (graceful degradation for any new moods
 * the LLM invents before we add them here).
 *
 * A story export has the same table (`MOOD_ALIASES` in
 * `crates/api/src/routes/data_export.rs`), and its test reads this one.
 */
import i18n from '../i18n';
import { firstGraphemes } from './firstGrapheme.ts';
import { ownValue } from './ownValue.ts';

const MOOD_ALIASES: Record<string, string> = {
  happy: 'happy',
  joyful: 'happy',
  content: 'content',
  satisfied: 'content',
  sad: 'sad',
  lonely: 'sad',
  melancholy: 'melancholy',
  nostalgic: 'melancholy',
  angry: 'angry',
  frustrated: 'angry',
  conflict: 'angry',
  anxious: 'anxious',
  nervous: 'anxious',
  worried: 'anxious',
  restless: 'restless',
  calm: 'calm',
  peaceful: 'calm',
  serene: 'calm',
  excited: 'excited',
  energetic: 'excited',
  elated: 'excited',
  contemplative: 'contemplative',
  curious: 'contemplative',
  reflective: 'contemplative',
  neutral: 'neutral',
};

export function getMoodLabel(mood: string): string {
  const key = ownValue(MOOD_ALIASES, mood.toLowerCase());
  if (key) {
    return i18n.t(`moods.${key}`);
  }
  // Graceful fallback: capitalise unknown mood
  const first = firstGraphemes(mood, 1);
  return first.toUpperCase() + mood.slice(first.length).toLowerCase();
}
