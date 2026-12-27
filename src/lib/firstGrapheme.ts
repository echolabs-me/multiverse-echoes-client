/** A character a person does not see: a space, the blank braille
 *  pattern U+2800 (a common blank name), a control, a format character or a
 *  default-ignorable code point (zero-width space, joiners, marks of
 *  direction, variation selectors, tag characters, U+0001, U+007F, U+FFF9).
 *  A prepended concatenation mark such as U+0600 is a format character with
 *  a glyph of its own, so it is seen, and stays with the digit it marks. */
const UNSEEN_CHARACTER = String.raw`(?![\u0600-\u0605\u06DD\u070F\u0890\u0891\u08E2\u{110BD}\u{110CD}])[\s\u2800\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]`;

/** A grapheme with nothing in it that a person sees. */
const UNSEEN = new RegExp(`^(?:${UNSEEN_CHARACTER})+$`, 'u');
const EACH_UNSEEN = new RegExp(UNSEEN_CHARACTER, 'gu');

let segmenter: Intl.Segmenter | null | undefined;

/** One grapheme segmenter for every call, or `null` where the browser has
 *  none (Firefox before 125). */
function graphemes(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null;
  }
  return segmenter;
}

/** `text` as its grapheme clusters, or its code points where the browser has
 *  no `Intl.Segmenter`, which still never splits a surrogate pair. */
function units(text: string): string[] {
  const segments = graphemes()?.segment(text);
  return segments
    ? Array.from(segments, ({ segment }) => segment)
    : Array.from(text);
}

/**
 * The first character a person sees in `text`: its first grapheme cluster
 * that is not wholly unseen (spaces, U+2800, controls, format characters and
 * default-ignorable code points), or `undefined` when there is none. A
 * cluster comes back whole, so an emoji outside the Basic Multilingual
 * Plane, a flag (a subdivision flag's tag characters included), a ZWJ
 * sequence, a letter with combining marks or a prefix with the digit it
 * marks is never cut, where `text[0]` would cut it. Where the browser has no
 * `Intl.Segmenter` it is the first such code point, which still never
 * splits a surrogate pair.
 */
export function firstGrapheme(
  text: string | null | undefined,
): string | undefined {
  return units(text ?? '').find((unit) => !UNSEEN.test(unit));
}

/** `text` without its spaces and what a person does not see, to ask whether
 *  two names look alike. Empty when nothing of it is seen. */
export function asSeen(text: string): string {
  return text.replace(EACH_UNSEEN, '');
}

/** `text`'s first `max` characters, none cut inside: see `units`. */
export function firstGraphemes(text: string, max: number): string {
  // A text of at most `max` UTF-16 units has at most `max` characters.
  return text.length <= max ? text : units(text).slice(0, max).join('');
}

/** The most characters of `text`, none cut inside, that `max` UTF-16 units
 *  hold, for a text whose reader counts more than what a person sees. A first
 *  character longer than `max` is cut between its code points instead, so a
 *  text always gives a start of itself. */
export function startWithin(text: string, max: number): string {
  const fit = (parts: string[]): string => {
    let kept = '';
    for (const part of parts) {
      if (kept.length + part.length > max) break;
      kept += part;
    }
    return kept;
  };
  return fit(units(text)) || fit(Array.from(text));
}

/** Forget the segmenter, so a test can take `Intl.Segmenter` away. */
export function resetGraphemeSegmenterForTests(): void {
  segmenter = undefined;
}
