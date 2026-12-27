import { moodOf } from './moodLabel.ts';
import { ownValue } from './ownValue.ts';

/**
 * Map a mood string to its accent colour: the `primary` of EchoPortrait3D's
 * MOOD_THEMES where that has a line, and a blue of its own for
 * `contemplative`, which the portrait draws in its default grey.
 * A word without a line here takes the colour of the mood it is drawn as,
 * and one whose mood has none either (`restless`) the neutral grey.
 */

const MOOD_COLORS: Record<string, string> = {
  happy: '#FF9F43',
  joyful: '#FF9F43',
  content: '#FF9F43',
  sad: '#5B7FCC',
  melancholy: '#5B7FCC',
  lonely: '#5B7FCC',
  angry: '#E74C3C',
  conflict: '#E74C3C',
  frustrated: '#E74C3C',
  anxious: '#9B59B6',
  nervous: '#9B59B6',
  worried: '#9B59B6',
  calm: '#2ECC71',
  peaceful: '#2ECC71',
  serene: '#2ECC71',
  excited: '#F39C12',
  energetic: '#F39C12',
  contemplative: '#6C8EBF',
  neutral: '#8E8E93',
};

const DEFAULT_COLOR = '#8E8E93';

export function getMoodColor(mood: string): string {
  return (
    ownValue(MOOD_COLORS, mood.trim().toLowerCase()) ??
    ownValue(MOOD_COLORS, moodOf(mood) ?? '') ??
    DEFAULT_COLOR
  );
}
